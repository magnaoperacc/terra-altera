import polygonClipping from 'polygon-clipping';
import { rewindFeature } from '../geo.js';
import { buildEarthLandMask } from './landMask.js';

// ---------------------------------------------------------------------------
// Natural Earth 10m Exact-Coastline & Smooth-Border Topological Vectorizer.
//
// Converts an equirectangular polity label grid (`Int16Array` of W × H where
// 0 = ocean and 1..K = polity ID) into seamless, gap-free GeoJSON MultiPolygons
// compatible with Terra Cognita's 2D MapView, 3D GlobeView, and pick.js.
//
// When Terra Cognita's Natural Earth 10m `baseCountries` are provided:
//   1. Land-ocean coastlines are ALWAYS pulled 100% verbatim from Terra
//      Cognita's Natural Earth 10m vector geometry — zero choppy raster stairs.
//   2. Whole countries matching a single polity keep their exact verbatim
//      Natural Earth 10m boundaries (mountains, rivers, narrow corridors like
//      Afghanistan's Wakhan Corridor, archipelagos, and fjords).
//   3. Split countries (custom/historical borders cutting across modern states)
//      are partitioned by multi-pass Chaikin-smoothed shared vector arcs and
//      clipped exactly against Natural Earth 10m via `polygon-clipping`.
//   4. Adjacent countries belonging to the same polity are dissolved via
//      bbox-grouped `polygon-clipping.union` so multi-country empires have
//      clean unified silhouettes with zero internal modern-country seams.
// ---------------------------------------------------------------------------

/** Douglas-Peucker polyline simplification keeping start & end vertices pinned. */
function simplifyLine(pts, eps) {
  if (pts.length <= 2 || eps <= 0) return pts;
  const sqEps = eps * eps;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];

  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let dSq;
      if (lenSq < 1e-12) {
        dSq = (px - ax) * (px - ax) + (py - ay) * (py - ay);
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const projX = ax + t * dx;
        const projY = ay + t * dy;
        dSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }
    if (maxDistSq > sqEps && maxIdx > a) {
      keep[maxIdx] = 1;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }

  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

/** One pass of Chaikin corner-cutting smoothing, pinning open endpoints. */
function smoothChaikin(pts, closed) {
  if (pts.length < 3) return pts;
  const out = [];
  if (closed) {
    const n = pts.length - 1; // last === first
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    if (out.length) out.push(out[0]);
    return out;
  }
  out.push(pts[0]);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (i > 0) out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
    if (i < pts.length - 2) out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function signedRingArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
}

function pointInRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function geometryToMultiPolygon(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

function polygonBbox(poly) {
  const outer = poly[0];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < outer.length; i++) {
    const x = outer[i][0];
    const y = outer[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function bboxesOverlap(a, b, pad = 0.002) {
  return a[0] <= b[2] + pad && a[2] + pad >= b[0] && a[1] <= b[3] + pad && a[3] + pad >= b[1];
}

function roundMultiPolygon(mp, factor = 1e5) {
  return mp.map((poly) => poly.map((ring) => ring.map(([x, y]) => [
    Math.round(x * factor) / factor,
    Math.round(y * factor) / factor
  ])));
}

/**
 * Clean & filter polygons returned by polygon-clipping: discard degenerate
 * sliver rings (< 4 verts or area < 1e-7 sq deg) and clamp latitude safely.
 */
function sanitizeMultiPolygon(mp, minArea = 1e-7) {
  const clean = [];
  for (let p = 0; p < mp.length; p++) {
    const poly = mp[p];
    if (!poly || !poly.length || poly[0].length < 4) continue;
    const outerArea = Math.abs(signedRingArea(poly[0]));
    if (outerArea < minArea) continue;
    const rings = [poly[0]];
    for (let h = 1; h < poly.length; h++) {
      if (poly[h] && poly[h].length >= 4 && Math.abs(signedRingArea(poly[h])) >= minArea) {
        rings.push(poly[h]);
      }
    }
    clean.push(rings);
  }
  return clean;
}

/**
 * Expand `labels` outward into ocean cells (up to `maxSteps` grid cells) via
 * multi-source BFS so extended polity domains completely cover every Natural
 * Earth 10m coastline cape, fjord, delta, and coastal islet before clipping.
 */
function expandLabelsIntoOcean(labels, W, H, maxSteps = 22) {
  const total = W * H;
  const out = new Int16Array(labels);
  const dist = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  for (let y = 0; y < H; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const idx = rowOff + x;
      if (out[idx] <= 0) continue;
      // Only seed coastal land cells that touch at least one ocean cell.
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      if (
        out[rowOff + xl] === 0
        || out[rowOff + xr] === 0
        || (y > 0 && out[idx - W] === 0)
        || (y + 1 < H && out[idx + W] === 0)
      ) {
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const nd = dist[cur] + 1;
    if (nd > maxSteps) continue;
    const lbl = out[cur];
    const x = cur % W;
    const y = (cur - x) / W;
    const xl = x === 0 ? W - 1 : x - 1;
    const xr = x === W - 1 ? 0 : x + 1;

    const visit = (ni) => {
      if (out[ni] === 0) {
        out[ni] = lbl;
        dist[ni] = nd;
        queue[tail++] = ni;
      }
    };
    visit(y * W + xl);
    visit(y * W + xr);
    if (y > 0) visit(cur - W);
    if (y + 1 < H) visit(cur + W);
  }

  return out;
}

/**
 * Trace watertight shared-arc MultiPolygons from an equirectangular label grid
 * (or a padded local sub-window of a global grid) for a requested set of polity
 * IDs. Collapses orthogonal pixel staircases with Douglas-Peucker BEFORE running
 * multi-pass Chaikin smoothing once per shared arc so adjacent polities share
 * exact silky-smooth vector vertices with zero gaps or stair-steps.
 */
function traceLabelGridPolygons(
  labels,
  W,
  H,
  targetIds,
  smoothPasses,
  simplifyDeg,
  preSimplifyDeg = 0,
  windowSpec = null
) {
  const colOffset = windowSpec ? windowSpec.colOffset : 0;
  const rowOffset = windowSpec ? windowSpec.rowOffset : 0;
  const fullW = windowSpec ? windowSpec.fullW : W;
  const fullH = windowSpec ? windowSpec.fullH : H;

  const VW = W + 1;
  const vKey = (vx, vy) => vy * VW + vx;
  const vToLngLat = (vx, vy) => {
    const gx = colOffset + vx;
    const gy = rowOffset + vy;
    const lng = Math.max(-180, Math.min(180, -180 + (gx / fullW) * 360));
    const lat = Math.max(-89.9, Math.min(89.9, 90 - (gy / fullH) * 180));
    return [Math.round(lng * 100000) / 100000, Math.round(lat * 100000) / 100000];
  };

  const cellAt = (cx, cy) => {
    if (cx < 0 || cx >= W || cy < 0 || cy >= H) return 0;
    return labels[cy * W + cx];
  };

  const targetSet = targetIds ? new Set(targetIds) : null;
  const edgesByPolity = new Map();
  const vertexDegree = new Map();

  const addEdge = (pid, u, v, other) => {
    if (!targetSet || targetSet.has(pid)) {
      let map = edgesByPolity.get(pid);
      if (!map) { map = new Map(); edgesByPolity.set(pid, map); }
      let arr = map.get(u);
      if (!arr) { arr = []; map.set(u, arr); }
      arr.push({ to: v, other, used: false });
    }
    if (pid > other) {
      vertexDegree.set(u, (vertexDegree.get(u) || 0) + 1);
      vertexDegree.set(v, (vertexDegree.get(v) || 0) + 1);
    }
  };

  for (let cy = 0; cy < H; cy++) {
    const rowOff = cy * W;
    for (let cx = 0; cx < W; cx++) {
      const id = labels[rowOff + cx];
      if (id <= 0) continue;

      const s = cellAt(cx, cy + 1);
      if (s !== id) addEdge(id, vKey(cx, cy + 1), vKey(cx + 1, cy + 1), s);

      const e = cellAt(cx + 1, cy);
      if (e !== id) addEdge(id, vKey(cx + 1, cy + 1), vKey(cx + 1, cy), e);

      const n = cellAt(cx, cy - 1);
      if (n !== id) addEdge(id, vKey(cx + 1, cy), vKey(cx, cy), n);

      const w = cellAt(cx - 1, cy);
      if (w !== id) addEdge(id, vKey(cx, cy), vKey(cx, cy + 1), w);
    }
  }

  const isJunction = (vk) => {
    if ((vertexDegree.get(vk) || 0) !== 2) return true;
    const vx = vk % VW;
    const vy = (vk - vx) / VW;
    return vx === 0 || vx === W || vy === 0 || vy === H;
  };

  const arcCache = new Map();

  function simplifyClosedRing(pts, eps) {
    if (pts.length <= 5 || eps <= 0) return pts;
    // Split closed ring at two opposite anchor points so Douglas-Peucker never collapses it.
    const n = pts.length - 1;
    const mid = Math.floor(n / 2);
    const a = simplifyLine(pts.slice(0, mid + 1), eps);
    const b = simplifyLine(pts.slice(mid), eps);
    const merged = [...a, ...b.slice(1)];
    if (merged.length < 4) return pts;
    const first = merged[0];
    const last = merged[merged.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) merged.push(first);
    return merged;
  }

  function smoothSharedArc(vKeys, closed) {
    if (closed) {
      let pts = vKeys.map((vk) => vToLngLat(vk % VW, (vk - (vk % VW)) / VW));
      if (smoothPasses > 0) {
        if (preSimplifyDeg > 0) pts = simplifyClosedRing(pts, preSimplifyDeg);
        for (let p = 0; p < smoothPasses; p++) pts = smoothChaikin(pts, true);
        if (simplifyDeg > 0) pts = simplifyClosedRing(pts, simplifyDeg);
      }
      if (pts.length >= 3 && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) {
        pts.push(pts[0]);
      }
      return pts;
    }

    const fwdKey = `${vKeys[0]}:${vKeys[1]}:${vKeys[vKeys.length - 1]}:${vKeys.length}`;
    const revKey = `${vKeys[vKeys.length - 1]}:${vKeys[vKeys.length - 2]}:${vKeys[0]}:${vKeys.length}`;
    const reverse = revKey < fwdKey;
    const canonKey = reverse ? revKey : fwdKey;

    let cached = arcCache.get(canonKey);
    if (!cached) {
      const ordered = reverse ? [...vKeys].reverse() : vKeys;
      let pts = ordered.map((vk) => vToLngLat(vk % VW, (vk - (vk % VW)) / VW));
      const x0 = ordered[0] % VW, y0 = (ordered[0] - x0) / VW;
      const x1 = ordered[ordered.length - 1] % VW, y1 = (ordered[ordered.length - 1] - x1) / VW;
      // Only treat an arc as a straight outer-frame edge if EVERY vertex lies on
      // that frame boundary — interior borders that enter and exit the SAME side
      // (such as East Prussia dipping south into northern Poland) MUST be smoothed!
      const onFrame = (x0 === 0 && x1 === 0 && ordered.every((vk) => (vk % VW) === 0))
        || (x0 === W && x1 === W && ordered.every((vk) => (vk % VW) === W))
        || (y0 === 0 && y1 === 0 && ordered.every((vk) => ((vk - (vk % VW)) / VW) === 0))
        || (y0 === H && y1 === H && ordered.every((vk) => ((vk - (vk % VW)) / VW) === H));
      if (!onFrame) {
        if (smoothPasses > 0) {
          // Collapse 1-cell orthogonal raster staircases into diagonal chords BEFORE Chaikin.
          if (preSimplifyDeg > 0 && pts.length > 3) {
            pts = simplifyLine(pts, preSimplifyDeg);
          }
          for (let p = 0; p < smoothPasses; p++) pts = smoothChaikin(pts, false);
          if (simplifyDeg > 0) pts = simplifyLine(pts, simplifyDeg);
        }
      } else if (simplifyDeg > 0) {
        pts = simplifyLine(pts, simplifyDeg);
      }
      cached = pts;
      arcCache.set(canonKey, cached);
    }

    return reverse ? [...cached].reverse() : cached;
  }

  function tracePolityPolygons(pid) {
    const adj = edgesByPolity.get(pid);
    if (!adj) return [];

    const pickNext = (prev, cur, list) => {
      if (list.length === 1) return list[0].used ? null : list[0];
      const px = prev % VW, py = (prev - px) / VW;
      const cx = cur % VW, cy = (cur - cx) / VW;
      const inDx = cx - px, inDy = cy - py;
      const rank = (nx, ny) => {
        const dx = nx - cx, dy = ny - cy;
        if (dx === -inDy && dy === inDx) return 0;
        if (dx === inDx && dy === inDy) return 1;
        if (dx === inDy && dy === -inDx) return 2;
        return 3;
      };
      let best = null, bestRank = 99;
      for (const edge of list) {
        if (edge.used) continue;
        const nx = edge.to % VW, ny = (edge.to - nx) / VW;
        const r = rank(nx, ny);
        if (r < bestRank) { bestRank = r; best = edge; }
      }
      return best;
    };

    const rawRings = [];
    for (const [startV, list] of adj.entries()) {
      for (const firstEdge of list) {
        if (firstEdge.used) continue;
        firstEdge.used = true;
        const ringVerts = [startV, firstEdge.to];
        let prev = startV;
        let cur = firstEdge.to;
        let guard = 0;

        while (cur !== startV && guard++ < W * H * 4) {
          const nextList = adj.get(cur);
          if (!nextList) break;
          const nextEdge = pickNext(prev, cur, nextList);
          if (!nextEdge) break;
          nextEdge.used = true;
          ringVerts.push(nextEdge.to);
          prev = cur;
          cur = nextEdge.to;
        }
        if (cur === startV && ringVerts.length >= 4) {
          rawRings.push(ringVerts);
        }
      }
    }

    const smoothedRings = [];
    for (const rv of rawRings) {
      const n = rv.length - 1;
      const junctions = [];
      for (let i = 0; i < n; i++) {
        if (isJunction(rv[i])) junctions.push(i);
      }

      let coords;
      if (junctions.length === 0) {
        coords = smoothSharedArc(rv, true);
      } else {
        coords = [];
        const m = junctions.length;
        for (let j = 0; j < m; j++) {
          const i0 = junctions[j];
          const i1 = junctions[(j + 1) % m];
          const seg = [];
          let k = i0;
          seg.push(rv[k]);
          do {
            k = (k + 1) % n;
            seg.push(rv[k]);
          } while (k !== i1);
          const arcPts = smoothSharedArc(seg, false);
          for (let a = (j === 0 ? 0 : 1); a < arcPts.length; a++) {
            coords.push(arcPts[a]);
          }
        }
        if (coords.length >= 3) {
          const first = coords[0];
          const last = coords[coords.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) coords.push(first);
        }
      }

      if (coords && coords.length >= 4) smoothedRings.push(coords);
    }

    const outers = [];
    const holes = [];
    for (const ring of smoothedRings) {
      const area = signedRingArea(ring);
      if (Math.abs(area) < 1e-6) continue;
      if (area > 0) outers.push({ ring, area, holes: [] });
      else holes.push({ ring, area: Math.abs(area) });
    }
    if (!outers.length) return [];

    outers.sort((a, b) => a.area - b.area);
    for (const h of holes) {
      const [hx, hy] = h.ring[0];
      for (const o of outers) {
        if (o.area > h.area && pointInRing(o.ring, hx, hy)) {
          o.holes.push(h.ring);
          break;
        }
      }
    }

    outers.sort((a, b) => b.area - a.area);
    return outers.map((o) => [o.ring, ...o.holes]);
  }

  const result = new Map();
  for (const pid of edgesByPolity.keys()) {
    const polys = tracePolityPolygons(pid);
    if (polys.length) result.set(pid, polys);
  }
  return result;
}

/**
 * Check if any vertex of `polyA` lies within `pad` degrees of `bboxB` (fast
 * vertex-vs-bbox filter that rejects disconnected coastal islands sitting inside
 * another country's concave mainland bounding box!).
 */
function polyNearBbox(poly, bbox, pad = 0.03) {
  const outer = poly[0];
  const minX = bbox[0] - pad, minY = bbox[1] - pad;
  const maxX = bbox[2] + pad, maxY = bbox[3] + pad;
  // Step through vertices (stride up to 4 for huge 10m rings -> sub-millisecond!)
  const stride = outer.length > 400 ? 4 : 1;
  for (let i = 0; i < outer.length; i += stride) {
    const x = outer[i][0], y = outer[i][1];
    if (x >= minX && x <= maxX && y >= minY && y <= maxY) return true;
  }
  return false;
}

/**
 * Union a polity's list of exact Natural Earth 10m polygons, ONLY uniting
 * polygons from DIFFERENT source countries (or split pieces) whose vertices
 * actually touch — skipping hundreds of disjoint coastal/Arctic islands so
 * global empire dissolving runs 10× faster at full Natural Earth 10m fidelity!
 */
function dissolvePolityPolygons(items) {
  if (items.length <= 1) return items.map((it) => it.poly);

  const n = items.length;
  const bboxes = items.map((it) => polygonBbox(it.poly));
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i++) {
    const ci = items[i].countryIdx;
    const bi = bboxes[i];
    for (let j = i + 1; j < n; j++) {
      // Two polygons from the exact same whole Natural Earth country are already disjoint!
      if (ci >= 0 && ci === items[j].countryIdx) continue;
      const bj = bboxes[j];
      if (!bboxesOverlap(bi, bj, 0.002)) continue;
      if (polyNearBbox(items[i].poly, bj, 0.03) && polyNearBbox(items[j].poly, bi, 0.03)) {
        unite(i, j);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let g = groups.get(r);
    if (!g) { g = []; groups.set(r, g); }
    g.push(items[i].poly);
  }

  const merged = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    try {
      const u = polygonClipping.union(...group.map((p) => [p]));
      const clean = sanitizeMultiPolygon(u);
      for (const poly of clean) merged.push(poly);
    } catch {
      try {
        const u = polygonClipping.union(...group.map((p) => roundMultiPolygon([p])));
        const clean = sanitizeMultiPolygon(u);
        for (const poly of clean) merged.push(poly);
      } catch {
        for (const poly of group) merged.push(poly);
      }
    }
  }
  return merged;
}

/** Build a Terra Cognita region entry from a polity and its finalized MultiPolygon. */
function buildRegionFromPolygons(p, polygons) {
  if (!polygons || !polygons.length) return null;
  // Sort largest outer ring first (matching Terra Cognita's labelPoint & focusBounds conventions).
  const sorted = [...polygons].sort(
    (a, b) => Math.abs(signedRingArea(b[0])) - Math.abs(signedRingArea(a[0]))
  );
  const geometry = sorted.length === 1
    ? { type: 'Polygon', coordinates: sorted[0] }
    : { type: 'MultiPolygon', coordinates: sorted };

  const feature = rewindFeature({
    type: 'Feature',
    properties: {
      id: p.key,
      name: p.name,
      code: p.code,
      color: p.color,
      area_km2: p.areaKm2,
      notes: p.notes || ''
    },
    geometry
  });

  return {
    key: p.key,
    name: p.name,
    iso: p.code,
    admin: p.key,
    alteraId: p.id,
    alteraColor: p.color,
    areaKm2: p.areaKm2,
    notes: p.notes || '',
    feature
  };
}

function safeClipOp(op, mpA, mpB) {
  if (!mpA?.length || !mpB?.length) return null;
  try {
    return op(mpA, mpB);
  } catch {
    try {
      return op(roundMultiPolygon(mpA), roundMultiPolygon(mpB));
    } catch {
      return null;
    }
  }
}

/**
 * Sample which polity IDs from `cIdx` appear on an individual island/mainland
 * polygon (checking ring vertices + interior grid) so non-split coastal islands
 * of split countries skip polygon clipping completely.
 */
function samplePolitiesOnPolygon(poly, bbox, cIdx, labels, extLabels, countryIndex, W, H, allowedSet) {
  const found = new Set();
  const outer = poly[0];
  const stride = outer.length > 360 ? Math.max(1, Math.floor(outer.length / 240)) : 1;

  const sampleAt = (lng, lat, strictCountry) => {
    const col = Math.max(0, Math.min(W - 1, Math.floor(((lng + 180) / 360) * W)));
    const row = Math.max(0, Math.min(H - 1, Math.floor(((90 - lat) / 180) * H)));
    const idx = row * W + col;
    if (strictCountry && countryIndex[idx] !== cIdx) return;
    const pid = strictCountry ? labels[idx] : extLabels[idx];
    if (pid > 0 && allowedSet.has(pid)) found.add(pid);
  };

  for (let i = 0; i < outer.length; i += stride) {
    sampleAt(outer[i][0], outer[i][1], true);
  }

  // Sample an interior grid (8×8 for medium, 12×12 for huge countries) to catch interior splits & enclaves.
  const spanX = bbox[2] - bbox[0];
  const spanY = bbox[3] - bbox[1];
  if (spanX > 0.4 || spanY > 0.4) {
    const steps = (spanX > 8 || spanY > 8) ? 12 : 8;
    for (let gy = 1; gy < steps; gy++) {
      const lat = bbox[1] + (spanY * gy) / steps;
      for (let gx = 1; gx < steps; gx++) {
        const lng = bbox[0] + (spanX * gx) / steps;
        sampleAt(lng, lat, true);
      }
    }
  }

  // Fallback for tiny coastal islets smaller than 1 grid cell: sample extLabels.
  if (found.size === 0) {
    for (let i = 0; i < outer.length; i += stride) {
      sampleAt(outer[i][0], outer[i][1], false);
    }
  }
  return found;
}

/**
 * Build a 100%-complete local smooth vector partition for ONE split polygon of
 * country `cIdx`. Only polities inside `activeSet` populate this padded local
 * grid — neighboring whole countries (like UAE/Oman/Jordan next to a split
 * Saudi Arabia) are excluded so smoothed domains extend generously OUTSIDE
 * every Natural Earth coastline and neighbor border, eliminating ALL ocean
 * seepage slivers!
 */
function buildLocalSplitDomains(
  iBbox,
  cIdx,
  activeSet,
  labels,
  countryIndex,
  land,
  W,
  H,
  smoothPasses,
  preSimplifyDeg,
  simplifyDeg
) {
  const pad = 14;
  const c0 = Math.max(0, Math.floor(((iBbox[0] + 180) / 360) * W) - pad);
  const c1 = Math.min(W - 1, Math.ceil(((iBbox[2] + 180) / 360) * W) + pad);
  const r0 = Math.max(0, Math.floor(((90 - iBbox[3]) / 180) * H) - pad);
  const r1 = Math.min(H - 1, Math.ceil(((90 - iBbox[1]) / 180) * H) + pad);
  const lw = c1 - c0 + 1;
  const lh = r1 - r0 + 1;
  const lTotal = lw * lh;

  const local = new Int16Array(lTotal);
  const counts = new Map();
  const queue = new Int32Array(lTotal);
  const adjDist = new Uint8Array(lTotal);
  let head = 0, tail = 0;

  // 1. Seed strictly with `cIdx`'s own active polity pixels.
  for (let ly = 0; ly < lh; ly++) {
    const gRow = (r0 + ly) * W;
    const lRow = ly * lw;
    for (let lx = 0; lx < lw; lx++) {
      const gIdx = gRow + (c0 + lx);
      if (countryIndex[gIdx] !== cIdx) continue;
      const pid = labels[gIdx];
      if (pid > 0 && activeSet.has(pid)) {
        const lIdx = lRow + lx;
        local[lIdx] = pid;
        counts.set(pid, (counts.get(pid) || 0) + 1);
        queue[tail++] = lIdx;
      }
    }
  }
  if (tail === 0) return { domains: new Map(), counts };

  // 2. Continuity fringe (up to 5 land-connected cells into adjacent countries that
  //    share the exact same active polities) so custom borders crossing two split
  //    countries meet cleanly with zero kink while foreign countries stay empty (0).
  const fringeQueue = new Int32Array(lTotal);
  let fHead = 0, fTail = tail;
  for (let i = 0; i < tail; i++) fringeQueue[i] = queue[i];
  const maxFringe = 5;
  while (fHead < fTail) {
    const cur = fringeQueue[fHead++];
    const nd = adjDist[cur] + 1;
    if (nd > maxFringe) continue;
    const lx = cur % lw;
    const ly = (cur - lx) / lw;
    const tryFringe = (nx, ny) => {
      const ni = ny * lw + nx;
      if (local[ni] !== 0) return;
      const gIdx = (r0 + ny) * W + (c0 + nx);
      if (!land[gIdx]) return;
      const pid = labels[gIdx];
      if (pid > 0 && activeSet.has(pid)) {
        local[ni] = pid;
        adjDist[ni] = nd;
        fringeQueue[fTail++] = ni;
        queue[tail++] = ni;
      }
    };
    if (lx > 0) tryFringe(lx - 1, ly);
    if (lx + 1 < lw) tryFringe(lx + 1, ly);
    if (ly > 0) tryFringe(lx, ly - 1);
    if (ly + 1 < lh) tryFringe(lx, ly + 1);
  }

  // 3. Multi-source BFS fills 100% of the padded local box (ocean + foreign borders).
  while (head < tail) {
    const cur = queue[head++];
    const lbl = local[cur];
    const lx = cur % lw;
    const ly = (cur - lx) / lw;
    const spread = (ni) => {
      if (local[ni] === 0) {
        local[ni] = lbl;
        queue[tail++] = ni;
      }
    };
    if (lx > 0) spread(cur - 1);
    if (lx + 1 < lw) spread(cur + 1);
    if (ly > 0) spread(cur - lw);
    if (ly + 1 < lh) spread(cur + lw);
  }

  const domains = traceLabelGridPolygons(
    local, lw, lh, activeSet, smoothPasses, simplifyDeg, preSimplifyDeg,
    { colOffset: c0, rowOffset: r0, fullW: W, fullH: H }
  );
  return { domains, counts };
}

/**
 * Work out which of `doc.exactProvinces` still belong wholly to one polity.
 * Those are drawn from their real admin-1 outlines; the rest (repainted since)
 * fall back to grid tracing. Their cells are blanked from the returned country
 * index so the remainder of each country is partitioned without them.
 */
function resolveExactProvinces(doc, provinceRegions, mask) {
  const wanted = new Set(doc.exactProvinces || []);
  if (!wanted.size || !provinceRegions?.length) return null;
  const cells = buildEarthLandMask(provinceRegions, doc.width, doc.height).countryIndex;
  const entries = new Map();
  provinceRegions.forEach((region, id) => {
    if (wanted.has(region.key)) entries.set(id, { pid: 0, mixed: false, countries: new Map() });
  });
  for (let i = 0; i < cells.length; i++) {
    const entry = entries.get(cells[i]);
    if (!entry) continue;
    const pid = doc.labels[i];
    if (!entry.pid) entry.pid = pid;
    if (pid <= 0 || pid !== entry.pid) entry.mixed = true;
    const c = mask.countryIndex[i];
    if (c >= 0) entry.countries.set(c, (entry.countries.get(c) || 0) + 1);
  }

  const byCountry = new Map();
  for (const [id, entry] of entries) {
    if (entry.mixed || !entry.pid || !entry.countries.size) { entries.delete(id); continue; }
    const cIdx = [...entry.countries].sort((a, b) => b[1] - a[1])[0][0];
    if (!byCountry.has(cIdx)) byCountry.set(cIdx, []);
    byCountry.get(cIdx).push({ pid: entry.pid, polys: geometryToMultiPolygon(provinceRegions[id].feature.geometry) });
  }
  if (!entries.size) return null;
  const countryIndex = new Int16Array(mask.countryIndex);
  for (let i = 0; i < cells.length; i++) if (entries.has(cells[i])) countryIndex[i] = -1;
  return { byCountry, countryIndex };
}

/**
 * `countryMP` without `cutPolys`. Both layers share their vertices, so a whole
 * island on each side matches exactly and drops out without clipping.
 */
function subtractPolygons(countryMP, cutPolys) {
  const outline = (poly, bbox) => `${bbox.join()}:${poly.map((ring) => ring.length).join()}`;
  const cuts = new Map();
  for (const poly of cutPolys) {
    const bbox = polygonBbox(poly);
    cuts.set(outline(poly, bbox), { poly, bbox });
  }
  const rest = countryMP
    .map((poly) => ({ poly, bbox: polygonBbox(poly) }))
    .filter(({ poly, bbox }) => !cuts.delete(outline(poly, bbox)));
  const out = [];
  for (const { poly, bbox } of rest) {
    const near = [...cuts.values()].filter((c) => bboxesOverlap(bbox, c.bbox)).map((c) => c.poly);
    if (!near.length) { out.push(poly); continue; }
    const left = safeClipOp(polygonClipping.difference, [poly], near);
    if (left) out.push(...sanitizeMultiPolygon(left));
  }
  return out;
}

/**
 * Vectorize a `PolityDocument` against Terra Cognita's Natural Earth 10m
 * `baseCountries` so EVERY land-ocean coastline and matching natural border
 * comes verbatim from Natural Earth 10m, while custom/split inland borders are
 * silky-smooth shared vector curves partitioned watertightly with zero ocean gaps.
 */
function vectorizeWithNaturalEarth(doc, baseCountries, earthMask, options) {
  const { width: W, height: H, labels, polities } = doc;
  const mask = (earthMask && earthMask.width === W && earthMask.height === H)
    ? earthMask
    : buildEarthLandMask(baseCountries, W, H);

  const nCountries = baseCountries.length;
  const countryPolities = Array.from({ length: nCountries }, () => new Map());
  const countryLandCells = new Int32Array(nCountries);
  const countryUnassigned = new Int32Array(nCountries);
  const exact = resolveExactProvinces(doc, options.provinceRegions, mask);
  const { land } = mask;
  const countryIndex = exact ? exact.countryIndex : mask.countryIndex;
  const total = W * H;

  for (let i = 0; i < total; i++) {
    const c = countryIndex[i];
    if (c < 0 || c >= nCountries) continue;
    countryLandCells[c]++;
    const pid = labels[i];
    if (pid <= 0) {
      countryUnassigned[c]++;
      continue;
    }
    const cmap = countryPolities[c];
    cmap.set(pid, (cmap.get(pid) || 0) + 1);
  }

  // Expand labels into ocean so tiny micro-islands (< 1 grid cell, e.g. Vatican,
  // Monaco, Tuvalu, Nauru) inherit their nearby polity cleanly.
  const expandSteps = Math.max(14, Math.min(28, Math.round(W / 110)));
  const extLabels = expandLabelsIntoOcean(labels, W, H, expandSteps);

  // Each bucket stores `{ poly, countryIdx }` so disjoint islands from the same
  // Natural Earth country never waste time checking union against each other.
  const polityPieces = new Map(polities.map((p) => [p.id, []]));
  const splitCountries = [];

  for (let cIdx = 0; cIdx < nCountries; cIdx++) {
    let cMP = geometryToMultiPolygon(baseCountries[cIdx].feature?.geometry);
    if (!cMP.length) continue;
    const cmap = countryPolities[cIdx];

    const moved = exact?.byCountry.get(cIdx);
    if (moved) {
      for (const { pid, polys } of moved) {
        for (const poly of polys) polityPieces.get(pid)?.push({ poly, countryIdx: -1 });
      }
      cMP = subtractPolygons(cMP, moved.flatMap((m) => m.polys));
      if (!countryLandCells[cIdx]) {
        // Every cell moved: what is left are provinces too small for the grid,
        // which follow whichever polity surrounds them.
        for (const poly of cMP) {
          const [lng, lat] = poly[0][0];
          const col = Math.max(0, Math.min(W - 1, Math.floor(((lng + 180) / 360) * W)));
          const row = Math.max(0, Math.min(H - 1, Math.floor(((90 - lat) / 180) * H)));
          polityPieces.get(extLabels[row * W + col])?.push({ poly, countryIdx: cIdx });
        }
        continue;
      }
      if (!cMP.length) continue;
    }

    if (cmap.size === 0) {
      // If this country HAS real land cells on the grid and ALL of them were
      // intentionally left unassigned (e.g. cut-off polar Antarctica/Arctic),
      // respect that and leave it unassigned rather than bleeding a neighbor in!
      if (countryLandCells[cIdx] > 0) continue;
      // Micro-island country smaller than 1 grid cell: sample expanded label grid.
      const pt = cMP[0]?.[0]?.[0];
      if (!pt) continue;
      const col = Math.max(0, Math.min(W - 1, Math.floor(((pt[0] + 180) / 360) * W)));
      const row = Math.max(0, Math.min(H - 1, Math.floor(((90 - pt[1]) / 180) * H)));
      const pid = extLabels[row * W + col];
      const bucket = polityPieces.get(pid);
      if (bucket) {
        for (const poly of cMP) bucket.push({ poly, countryIdx: cIdx });
      }
      continue;
    }

    if (cmap.size === 1 && countryUnassigned[cIdx] === 0) {
      // Whole Natural Earth 10m country — pull verbatim with ZERO rasterization!
      const [pid] = cmap.keys();
      const bucket = polityPieces.get(pid);
      if (bucket) {
        for (const poly of cMP) bucket.push({ poly, countryIdx: cIdx });
      }
      continue;
    }

    // If a country has only 1 assigned polity plus some unassigned polar cells:
    // if >96% assigned, keep whole cleanly; otherwise clip off only unassigned polar cutoff.
    if (cmap.size === 1 && countryUnassigned[cIdx] > 0) {
      const [pid] = cmap.keys();
      if (countryUnassigned[cIdx] < countryLandCells[cIdx] * 0.04) {
        const bucket = polityPieces.get(pid);
        if (bucket) {
          for (const poly of cMP) bucket.push({ poly, countryIdx: cIdx });
        }
        continue;
      }
      // Partially cut-off country: keep only the assigned portion using sentinel -1 for unassigned.
      splitCountries.push({
        cIdx, cMP, pids: [pid], pidSet: new Set([pid]), hasUnassigned: true
      });
      continue;
    }

    // Split country: partition with silky-smooth local domains & watertight difference.
    splitCountries.push({
      cIdx, cMP, pids: [...cmap.keys()], pidSet: new Set(cmap.keys()), hasUnassigned: countryUnassigned[cIdx] > countryLandCells[cIdx] * 0.04
    });
  }

  if (splitCountries.length > 0) {
    const { smoothPasses, preSimplifyDeg, simplifyDeg } = resolveSmoothingParams(options, H);

    for (const { cIdx, cMP, pids, pidSet, hasUnassigned } of splitCountries) {
      for (let pIdx = 0; pIdx < cMP.length; pIdx++) {
        const islandPoly = cMP[pIdx];
        const iBbox = polygonBbox(islandPoly);

        const hitPids = samplePolitiesOnPolygon(
          islandPoly, iBbox, cIdx, labels, extLabels, countryIndex, W, H, pidSet
        );
        if (hitPids.size === 0) continue;
        if (hitPids.size === 1 && !hasUnassigned) {
          const [onlyPid] = hitPids;
          const bucket = polityPieces.get(onlyPid);
          if (bucket) bucket.push({ poly: islandPoly, countryIdx: cIdx });
          continue;
        }

        const activePids = hitPids.size > 1 ? [...hitPids] : (hasUnassigned ? [...hitPids] : pids);
        const activeSet = new Set(activePids);

        // If this country is partially cut off at the poles (has unassigned land),
        // represent unassigned land with a temporary sentinel ID so cut-off caps stay empty!
        const UNASSIGNED_SENTINEL = 32000;
        let workingLabels = labels;
        if (hasUnassigned) {
          activeSet.add(UNASSIGNED_SENTINEL);
          // Build a tiny view only if needed inside buildLocalSplitDomains via a local pass:
          workingLabels = new Int16Array(labels);
          for (let i = 0; i < total; i++) {
            if (countryIndex[i] === cIdx && workingLabels[i] === 0) {
              workingLabels[i] = UNASSIGNED_SENTINEL;
            }
          }
        }

        const { domains, counts } = buildLocalSplitDomains(
          iBbox, cIdx, activeSet, workingLabels, countryIndex, land, W, H,
          smoothPasses, preSimplifyDeg, simplifyDeg
        );

        const presentPids = [...activeSet].filter((pid) => domains.has(pid));
        if (presentPids.length === 0) continue;
        if (presentPids.length === 1) {
          const onlyPid = presentPids[0];
          if (onlyPid !== UNASSIGNED_SENTINEL) {
            const bucket = polityPieces.get(onlyPid);
            if (bucket) bucket.push({ poly: islandPoly, countryIdx: cIdx });
          }
          continue;
        }

        // Order ascending by cell count in `cIdx` so the dominant polity gets
        // the exact remaining remainder -> mathematically ZERO ocean gaps!
        presentPids.sort((a, b) => (counts.get(a) || 0) - (counts.get(b) || 0));

        let remaining = [islandPoly];
        for (let i = 0; i < presentPids.length - 1; i++) {
          if (!remaining.length) break;
          const pid = presentPids[i];
          const extMP = domains.get(pid);
          const clipped = safeClipOp(polygonClipping.intersection, remaining, extMP);
          const clean = clipped && clipped.length ? sanitizeMultiPolygon(clipped) : [];
          if (clean.length) {
            if (pid !== UNASSIGNED_SENTINEL) {
              const bucket = polityPieces.get(pid);
              if (bucket) {
                for (const poly of clean) bucket.push({ poly, countryIdx: -1 });
              }
            }
            const nextRem = safeClipOp(polygonClipping.difference, remaining, clean);
            remaining = nextRem && nextRem.length ? sanitizeMultiPolygon(nextRem) : [];
          }
        }

        // Final polity receives 100% of `remaining` -> exact watertight partition!
        const lastPid = presentPids[presentPids.length - 1];
        if (remaining.length && lastPid !== UNASSIGNED_SENTINEL) {
          const bucket = polityPieces.get(lastPid);
          if (bucket) {
            for (const poly of remaining) bucket.push({ poly, countryIdx: -1 });
          }
        }
      }
    }
  }

  // Dissolve touching countries inside each polity and assemble Terra Cognita regions.
  const regions = [];
  for (const p of polities) {
    const rawItems = polityPieces.get(p.id);
    if (!rawItems || !rawItems.length) continue;
    const dissolved = dissolvePolityPolygons(rawItems);
    const region = buildRegionFromPolygons(p, dissolved);
    if (region) regions.push(region);
  }
  return regions;
}

/**
 * Resolve smoothing parameters from `options.borderSmoothing` ('off' | 'gentle' |
 * 'medium' | 'strong') or legacy `options.smoothBorders === false`.
 * Defaults to `'gentle'`, which removes pixel stairs without straightening real
 * 20-50 km geographic curves (e.g. Alpine or Central European borders).
 */
export function resolveSmoothingParams(options = {}, H = 1440) {
  const cellDeg = 180 / Math.max(1, H);
  let mode = options.borderSmoothing;
  if (options.smoothBorders === false || mode === 'off' || mode === false) {
    mode = 'off';
  } else if (!mode || mode === true) {
    mode = 'gentle';
  }

  let defaults;
  if (mode === 'off') {
    defaults = { smoothPasses: 0, preSimplifyDeg: 0, simplifyDeg: 0 };
  } else if (mode === 'strong') {
    defaults = {
      smoothPasses: 3,
      preSimplifyDeg: Math.max(0.15, cellDeg * 1.45),
      simplifyDeg: Math.max(0.02, cellDeg * 0.16)
    };
  } else if (mode === 'medium') {
    defaults = {
      smoothPasses: 3,
      preSimplifyDeg: Math.max(0.10, cellDeg * 1.05),
      simplifyDeg: Math.max(0.015, cellDeg * 0.13)
    };
  } else {
    // 'gentle' (default): keeps crisp detail on small/medium European borders
    // while cleanly rounding 1-cell pixel staircases into natural curves.
    defaults = {
      smoothPasses: 2,
      preSimplifyDeg: Math.max(0.06, cellDeg * 0.72),
      simplifyDeg: Math.max(0.01, cellDeg * 0.10)
    };
  }

  return {
    smoothPasses: options.smoothPasses ?? defaults.smoothPasses,
    preSimplifyDeg: options.preSimplifyDeg ?? defaults.preSimplifyDeg,
    simplifyDeg: options.simplifyDeg ?? defaults.simplifyDeg
  };
}

/**
 * Vectorize a `PolityDocument` into Terra Cognita-compatible `regions`:
 *   [{ key, name, iso, admin, alteraId, alteraColor, areaKm2, notes, feature }]
 *
 * Pass `options.provinceRegions` too when the doc lists `exactProvinces`.
 *
 * Pass `options.baseCountries` (and optional `options.earthMask`) to anchor all
 * coastlines and matching natural borders verbatim to Natural Earth 10m!
 */
export function vectorizePolityDocument(doc, options = {}) {
  if (Array.isArray(options.baseCountries) && options.baseCountries.length > 0) {
    return vectorizeWithNaturalEarth(doc, options.baseCountries, options.earthMask || null, options);
  }

  // Fallback (when called without Natural Earth polygons): smooth shared-arc tracing.
  const { width: W, height: H, labels, polities } = doc;
  const { smoothPasses, preSimplifyDeg, simplifyDeg } = resolveSmoothingParams(options, H);
  const traced = traceLabelGridPolygons(labels, W, H, null, smoothPasses, simplifyDeg, preSimplifyDeg);

  const regions = [];
  for (const p of polities) {
    const polys = traced.get(p.id);
    const region = buildRegionFromPolygons(p, polys);
    if (region) regions.push(region);
  }
  return regions;
}

/** Serialize an imported Terra Altera world to a downloadable GeoJSON FeatureCollection. */
export function regionsToGeoJSON(regions, meta = {}) {
  return {
    type: 'FeatureCollection',
    name: meta.title || 'Terra Altera World',
    metadata: {
      generator: 'Terra Altera',
      ...meta
    },
    features: regions.map((r) => ({
      type: 'Feature',
      properties: {
        key: r.key,
        name: r.name,
        code: r.iso,
        color: r.alteraColor || r.feature?.properties?.color || null,
        area_km2: r.areaKm2 ?? r.feature?.properties?.area_km2 ?? null,
        notes: r.notes || ''
      },
      geometry: r.feature.geometry
    }))
  };
}
