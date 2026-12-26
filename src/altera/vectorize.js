import { rewindFeature } from '../geo.js';

// ---------------------------------------------------------------------------
// Watertight Shared-Arc Topological Vectorizer.
//
// Converts an equirectangular polity label grid (`Int16Array` of W × H where
// 0 = ocean and 1..K = polity ID) into seamless, gap-free GeoJSON MultiPolygons
// compatible with Terra Cognita's 2D MapView, 3D GlobeView, and pick.js.
//
// Key invariant (matching Terra Cognita's shared-edge subdivision rule):
//   Every shared border arc between two polities (A, B) is extracted ONCE,
//   smoothed and simplified ONCE with pinned junction endpoints, and reused in
//   forward orientation by A and reverse orientation by B — guaranteeing zero
//   sliver gaps and zero overlaps on both the 2D projection and the 3D sphere.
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

/**
 * Vectorize a `PolityDocument` into Terra Cognita-compatible `regions`:
 *   [{ key, name, iso, admin, alteraId, alteraColor, areaKm2, notes, feature }]
 */
export function vectorizePolityDocument(doc, options = {}) {
  const { width: W, height: H, labels, polities } = doc;
  const smoothPasses = options.smoothPasses ?? 1;
  const simplifyDeg = options.simplifyDeg ?? Math.max(0.08, (180 / H) * 0.35);
  const VW = W + 1;

  const vKey = (vx, vy) => vy * VW + vx;
  const vToLngLat = (vx, vy) => {
    const lng = Math.max(-180, Math.min(180, -180 + (vx / W) * 360));
    const lat = Math.max(-89.9, Math.min(89.9, 90 - (vy / H) * 180));
    return [Math.round(lng * 10000) / 10000, Math.round(lat * 10000) / 10000];
  };

  // Helper to read polity ID at grid cell (cx, cy); outside bounds is 0 (ocean/seam).
  const cellAt = (cx, cy) => {
    if (cx < 0 || cx >= W || cy < 0 || cy >= H) return 0;
    return labels[cy * W + cx];
  };

  // Build directed boundary half-edges per polity.
  // For each polity `id`, outgoing edges keep `id` on the LEFT (CCW in lng/lat
  // where +y is north = decreasing row vy).
  // Wait: in grid coords (vx right, vy down), a cell (cx, cy) has corners:
  //   TL=(cx, cy), TR=(cx+1, cy), BR=(cx+1, cy+1), BL=(cx, cy+1).
  // In lng/lat (lng increases with vx, lat DECREASES with vy), CCW around the cell is:
  //   BL -> BR -> TR -> TL -> BL
  //   Bottom: (cx, cy+1) -> (cx+1, cy+1)   (south neighbor cy+1)
  //   Right:  (cx+1, cy+1) -> (cx+1, cy)   (east neighbor cx+1)
  //   Top:    (cx+1, cy) -> (cx, cy)       (north neighbor cy-1)
  //   Left:   (cx, cy) -> (cx, cy+1)       (west neighbor cx-1)
  const edgesByPolity = new Map();
  const vertexDegree = new Map(); // total undirected boundary edges touching a vertex

  const addEdge = (pid, u, v, other) => {
    let map = edgesByPolity.get(pid);
    if (!map) { map = new Map(); edgesByPolity.set(pid, map); }
    let arr = map.get(u);
    if (!arr) { arr = []; map.set(u, arr); }
    arr.push({ to: v, other, used: false });
    // Count undirected boundary degree once (only when pid > other).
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

  // Determine topological junction vertices: any boundary vertex with undirected
  // degree !== 2, OR lying on the ±180° antimeridian or ±90° pole seam.
  const isJunction = (vk) => {
    if ((vertexDegree.get(vk) || 0) !== 2) return true;
    const vx = vk % VW;
    const vy = (vk - vx) / VW;
    return vx === 0 || vx === W || vy === 0 || vy === H;
  };

  // Cache smoothed & simplified shared arcs by canonical endpoint + first-step key
  // so both sides of a shared border receive IDENTICAL vertices!
  const arcCache = new Map();

  function smoothSharedArc(vKeys, closed) {
    if (closed) {
      let pts = vKeys.map((vk) => vToLngLat(vk % VW, (vk - (vk % VW)) / VW));
      for (let p = 0; p < smoothPasses; p++) pts = smoothChaikin(pts, true);
      pts = simplifyLine(pts, simplifyDeg);
      if (pts.length >= 3 && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) {
        pts.push(pts[0]);
      }
      return pts;
    }

    // Canonicalize direction between first and last (with second vertex tie-break
    // for two-junction closed loops!) so A->B and B->A hit the exact same cache key.
    const fwdKey = `${vKeys[0]}:${vKeys[1]}:${vKeys[vKeys.length - 1]}:${vKeys.length}`;
    const revKey = `${vKeys[vKeys.length - 1]}:${vKeys[vKeys.length - 2]}:${vKeys[0]}:${vKeys.length}`;
    const reverse = revKey < fwdKey;
    const canonKey = reverse ? revKey : fwdKey;

    let cached = arcCache.get(canonKey);
    if (!cached) {
      const ordered = reverse ? [...vKeys].reverse() : vKeys;
      let pts = ordered.map((vk) => vToLngLat(vk % VW, (vk - (vk % VW)) / VW));
      // Do not smooth straight antimeridian seam segments.
      const onSeam = (vKeys[0] % VW === 0 && vKeys[vKeys.length - 1] % VW === 0)
        || (vKeys[0] % VW === W && vKeys[vKeys.length - 1] % VW === W);
      if (!onSeam) {
        for (let p = 0; p < smoothPasses; p++) pts = smoothChaikin(pts, false);
        pts = simplifyLine(pts, simplifyDeg);
      } else {
        pts = simplifyLine(pts, simplifyDeg);
      }
      cached = pts;
      arcCache.set(canonKey, cached);
    }

    return reverse ? [...cached].reverse() : cached;
  }

  /**
   * Trace all closed rings for a single polity using minimal-right-turn /
   * deterministic edge chaining, splitting each ring at junction vertices so
   * every shared border segment goes through `smoothSharedArc`.
   */
  function tracePolityRings(pid) {
    const adj = edgesByPolity.get(pid);
    if (!adj) return [];

    // Helper: pick the next unused outgoing edge at vertex `cur` coming from `prev`.
    // When multiple edges leave a saddle vertex (degree 4 checkerboard), turning
    // right-most keeps rings non-self-intersecting.
    const pickNext = (prev, cur, list) => {
      let best = null;
      if (list.length === 1) return list[0].used ? null : list[0];
      const px = prev % VW, py = (prev - px) / VW;
      const cx = cur % VW, cy = (cur - cx) / VW;
      const inDx = cx - px, inDy = cy - py;
      // Right turn priority in grid coords (vx right, vy down):
      // right-turn = (-inDy, inDx), straight = (inDx, inDy), left = (inDy, -inDx)
      const rank = (nx, ny) => {
        const dx = nx - cx, dy = ny - cy;
        if (dx === -inDy && dy === inDx) return 0;
        if (dx === inDx && dy === inDy) return 1;
        if (dx === inDy && dy === -inDx) return 2;
        return 3;
      };
      let bestRank = 99;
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

    // Smooth each ring while sharing arcs between junction vertices.
    const smoothedRings = [];
    for (const rv of rawRings) {
      // Find all junction indices in [0 .. rv.length - 2].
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

      if (coords && coords.length >= 4) {
        smoothedRings.push(coords);
      }
    }
    return smoothedRings;
  }

  // Assemble polygons (outer rings + nested holes) for every polity.
  const regions = [];
  for (const p of polities) {
    const rings = tracePolityRings(p.id);
    if (!rings.length) continue;

    const outers = [];
    const holes = [];
    for (const ring of rings) {
      const area = signedRingArea(ring);
      if (Math.abs(area) < 1e-6) continue;
      if (area > 0) outers.push({ ring, area, holes: [] });
      else holes.push({ ring, area: Math.abs(area) });
    }
    if (!outers.length) continue;

    // Sort smallest outer first so a hole attaches to its innermost enclosing outer ring.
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

    // Sort largest outer first (matching Terra Cognita's labelPoint & focusBounds conventions).
    outers.sort((a, b) => b.area - a.area);
    const polygons = outers.map((o) => [o.ring, ...o.holes]);
    const geometry = polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons };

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

    regions.push({
      key: p.key,
      name: p.name,
      iso: p.code,
      admin: p.key,
      alteraId: p.id,
      alteraColor: p.color,
      areaKm2: p.areaKm2,
      notes: p.notes || '',
      feature
    });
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
