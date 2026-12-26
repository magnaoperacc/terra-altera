import { buildWarpedProjection } from './warp.js';
import { wrapLng } from './projections.js';

// ---------------------------------------------------------------------------
// Automatic polity detection, text/border cleanup, auto-naming, and live
// raster-label editing operations for Terra Altera.
// ---------------------------------------------------------------------------

/** Convert sRGB [0..255] to CIE Lab (D65) for perceptual color clustering. */
export function rgbToLab(r, g, b) {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;
  sr = sr > 0.04045 ? ((sr + 0.055) / 1.055) ** 2.4 : sr / 12.92;
  sg = sg > 0.04045 ? ((sg + 0.055) / 1.055) ** 2.4 : sg / 12.92;
  sb = sb > 0.04045 ? ((sb + 0.055) / 1.055) ** 2.4 : sb / 12.92;

  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
  const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labDistSq(a, b) {
  const dL = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return dL * dL + da * da + db * db;
}

export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

export function hexToRgb(hex) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return [128, 128, 128];
  return [parseInt(m.slice(0, 2), 16), parseInt(m.slice(2, 4), 16), parseInt(m.slice(4, 6), 16)];
}

/**
 * Sample the aligned & warped uploaded image onto an Earth-masked
 * equirectangular RGBA grid matching `earthMask.width × earthMask.height`.
 */
function sampleEarthLandPixels(sourceRgba, srcW, srcH, alignment, earthMask) {
  const { width: W, height: H, land } = earthMask;
  const warped = buildWarpedProjection(alignment);
  const sampled = new Uint8ClampedArray(W * H * 4);
  const hasSample = new Uint8Array(W * H);
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let row = 0; row < H; row++) {
    const lat = 90 - ((row + 0.5) / H) * 180;
    const rowOff = row * W;
    for (let col = 0; col < W; col++) {
      const idx = rowOff + col;
      if (!land[idx]) continue;
      const lng = -180 + ((col + 0.5) / W) * 360;
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const fx = uv[0] * maxX;
      const fy = uv[1] * maxY;
      if (fx < 0 || fx > maxX || fy < 0 || fy > maxY) continue;
      const sx = Math.round(fx);
      const sy = Math.round(fy);
      const sOff = (sy * srcW + sx) * 4;
      if (sourceRgba[sOff + 3] < 96) continue;
      const dOff = idx * 4;
      sampled[dOff] = sourceRgba[sOff];
      sampled[dOff + 1] = sourceRgba[sOff + 1];
      sampled[dOff + 2] = sourceRgba[sOff + 2];
      sampled[dOff + 3] = 255;
      hasSample[idx] = 1;
    }
  }
  return { sampled, hasSample };
}

/**
 * Identify thin border strokes, text labels, coastline ocean bleed, and
 * anti-aliased edge pixels inside Earth's land mask.
 *
 * Importantly, solid black or white polities (e.g., a black nation or white
 * Antarctica) are PRESERVED because morphological erosion keeps massive
 * interiors intact while thin text strokes and 1–2px borders vanish completely.
 */
function buildCleanMask(sampled, hasSample, earthMask, options) {
  const { width: W, height: H, land } = earthMask;
  const total = W * H;
  const clean = new Uint8Array(total);
  const candidateStroke = new Uint8Array(total);
  const oceanColor = options.oceanColor || null;
  const oceanTolSq = (options.oceanTolerance ?? 24) ** 2;
  const suppressTextAndBorders = options.cleanTextAndBorders !== false;

  for (let i = 0; i < total; i++) {
    if (!land[i] || !hasSample[i]) continue;
    const off = i * 4;
    const r = sampled[off], g = sampled[off + 1], b = sampled[off + 2];

    // Skip coastline ocean bleed (pixels matching the detected ocean color).
    if (oceanColor && options.excludeOceanColor !== false) {
      const dr = r - oceanColor[0];
      const dg = g - oceanColor[1];
      const db = b - oceanColor[2];
      if (dr * dr + dg * dg + db * db <= oceanTolSq) continue;
    }

    clean[i] = 1;

    if (suppressTextAndBorders) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      // Candidate thin dark or pure-white text/border stroke.
      if ((maxC < 48 && sat < 24) || (minC > 235 && sat < 18)) {
        candidateStroke[i] = 1;
      }
    }
  }

  if (suppressTextAndBorders) {
    // Erode candidateStroke by radius 2: anything surviving erosion is a REAL
    // large black/white polity interior, not thin text or a border line!
    const radius = W >= 900 ? 3 : 2;
    const solidInterior = new Uint8Array(total);
    for (let y = radius; y < H - radius; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        if (!candidateStroke[idx]) continue;
        let allStroke = true;
        for (let dy = -radius; dy <= radius && allStroke; dy++) {
          const nRow = (y + dy) * W;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = (x + dx + W) % W;
            if (!candidateStroke[nRow + nx]) { allStroke = false; break; }
          }
        }
        if (allStroke) solidInterior[idx] = 1;
      }
    }

    // Dilate solidInterior back out by radius + 1 so the edges of a real black
    // or white country stay intact, while thin strokes stay marked as noise.
    const keepReal = new Uint8Array(total);
    const dilR = radius + 1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!solidInterior[y * W + x]) continue;
        for (let dy = -dilR; dy <= dilR; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= H) continue;
          const nRow = ny * W;
          for (let dx = -dilR; dx <= dilR; dx++) {
            const nx = (x + dx + W) % W;
            if (candidateStroke[nRow + nx]) keepReal[nRow + nx] = 1;
          }
        }
      }
    }

    // Suppress thin border/text strokes AND high-gradient anti-aliased edge pixels.
    for (let y = 1; y < H - 1; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        if (!clean[idx]) continue;
        if (candidateStroke[idx] && !keepReal[idx]) {
          clean[idx] = 0;
          continue;
        }
        // Check sharp color transition (anti-aliased 1px border blend) against 4-neighbors.
        const off = idx * 4;
        const r = sampled[off], g = sampled[off + 1], b = sampled[off + 2];
        const xl = x === 0 ? W - 1 : x - 1;
        const xr = x === W - 1 ? 0 : x + 1;
        let sameCount = 0;
        const neighbors = [rowOff + xl, rowOff + xr, idx - W, idx + W];
        for (let k = 0; k < 4; k++) {
          const ni = neighbors[k];
          if (!land[ni] || !hasSample[ni]) continue;
          const nOff = ni * 4;
          const d = Math.abs(r - sampled[nOff]) + Math.abs(g - sampled[nOff + 1]) + Math.abs(b - sampled[nOff + 2]);
          if (d < 42) sameCount++;
        }
        if (sameCount < 2) clean[idx] = 0;
      }
    }
  }

  return clean;
}

/**
 * Multi-source BFS propagation inside `earthMask.land` so every unassigned
 * land pixel (erased text, thin borders, coastline bleed) inherits the nearest
 * valid polity ID.
 */
export function propagateUnassignedLand(labels, earthMask) {
  const { width: W, height: H, land } = earthMask;
  const total = W * H;
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  for (let i = 0; i < total; i++) {
    if (land[i] && labels[i] > 0) queue[tail++] = i;
  }
  if (tail === 0) return;

  while (head < tail) {
    const cur = queue[head++];
    const lbl = labels[cur];
    const x = cur % W;
    const y = (cur - x) / W;
    const xl = x === 0 ? W - 1 : x - 1;
    const xr = x === W - 1 ? 0 : x + 1;

    const visit = (ni) => {
      if (land[ni] && labels[ni] === 0) {
        labels[ni] = lbl;
        queue[tail++] = ni;
      }
    };
    visit(y * W + xl);
    visit(y * W + xr);
    if (y > 0) visit(cur - W);
    if (y + 1 < H) visit(cur + W);
  }

  // Pass 2: if any disconnected island or continent still has unassigned land
  // (e.g., an island whose polity was deleted/absorbed, or an island fully
  // obscured by a text label), propagate from the nearest labeled pixel across water.
  let remaining = 0;
  for (let i = 0; i < total; i++) {
    if (land[i] && labels[i] === 0) { remaining++; break; }
  }
  if (!remaining) return;

  const nearest = new Int16Array(labels);
  head = 0;
  tail = 0;
  for (let i = 0; i < total; i++) {
    if (nearest[i] > 0) queue[tail++] = i;
  }
  while (head < tail) {
    const cur = queue[head++];
    const lbl = nearest[cur];
    const x = cur % W;
    const y = (cur - x) / W;
    const xl = x === 0 ? W - 1 : x - 1;
    const xr = x === W - 1 ? 0 : x + 1;
    const visitAny = (ni) => {
      if (nearest[ni] === 0) {
        nearest[ni] = lbl;
        queue[tail++] = ni;
      }
    };
    visitAny(y * W + xl);
    visitAny(y * W + xr);
    if (y > 0) visitAny(cur - W);
    if (y + 1 < H) visitAny(cur + W);
  }
  for (let i = 0; i < total; i++) {
    if (land[i] && labels[i] === 0) labels[i] = nearest[i];
  }
}

/** 3×3 majority mode filter inside Earth's land mask to smooth jagged noise speckles. */
function despeckleLabels(labels, earthMask, passes = 1) {
  const { width: W, height: H, land } = earthMask;
  const total = W * H;
  const tmp = new Int16Array(total);

  for (let pass = 0; pass < passes; pass++) {
    tmp.set(labels);
    for (let y = 1; y < H - 1; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        if (!land[idx]) continue;
        const cur = labels[idx];
        const xl = x === 0 ? W - 1 : x - 1;
        const xr = x === W - 1 ? 0 : x + 1;
        const n0 = labels[rowOff + xl];
        const n1 = labels[rowOff + xr];
        const n2 = labels[idx - W];
        const n3 = labels[idx + W];
        let same = 0;
        if (n0 === cur) same++;
        if (n1 === cur) same++;
        if (n2 === cur) same++;
        if (n3 === cur) same++;
        if (same >= 2) continue;

        // Replace isolated 1px island with the most common non-zero 4-neighbor.
        const counts = new Map();
        for (const nv of [n0, n1, n2, n3]) {
          if (nv > 0) counts.set(nv, (counts.get(nv) || 0) + 1);
        }
        let bestId = cur, bestC = 0;
        for (const [id, c] of counts.entries()) {
          if (c > bestC) { bestC = c; bestId = id; }
        }
        if (bestC >= 2) tmp[idx] = bestId;
      }
    }
    labels.set(tmp);
  }
}

/**
 * Compute per-polity pixel counts, spherical area (km²), mean centroid, and
 * smart auto-names based on the largest overlapping real-world countries.
 */
export function computePolityStats(labels, polities, earthMask) {
  const { width: W, height: H, countryIndex, names } = earthMask;
  const EARTH_R = 6371.0088;
  const dLngRad = (2 * Math.PI) / W;
  const dLatRad = Math.PI / H;

  const byId = new Map(polities.map((p) => [p.id, {
    pixels: 0,
    areaKm2: 0,
    countryCounts: new Map(),
    sumCos: 0,
    sumSin: 0,
    sumLat: 0
  }]));

  for (let y = 0; y < H; y++) {
    const lat = 90 - ((y + 0.5) / H) * 180;
    const cellArea = EARTH_R * EARTH_R * Math.cos((lat * Math.PI) / 180) * dLngRad * dLatRad;
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const idx = rowOff + x;
      const id = labels[idx];
      if (id <= 0) continue;
      const st = byId.get(id);
      if (!st) continue;
      st.pixels++;
      st.areaKm2 += cellArea;
      const lngRad = ((-180 + ((x + 0.5) / W) * 360) * Math.PI) / 180;
      st.sumCos += Math.cos(lngRad);
      st.sumSin += Math.sin(lngRad);
      st.sumLat += lat;
      const cIdx = countryIndex[idx];
      if (cIdx >= 0) {
        st.countryCounts.set(cIdx, (st.countryCounts.get(cIdx) || 0) + cellArea);
      }
    }
  }

  // Track used auto-names to disambiguate splits (e.g., "United States (West)").
  const nameCounts = new Map();
  const baseAutoNames = new Map();
  for (const p of polities) {
    const st = byId.get(p.id);
    if (!st || !st.pixels) continue;
    const topCountries = [...st.countryCounts.entries()].sort((a, b) => b[1] - a[1]);
    let autoName = `Polity ${p.id}`;
    if (topCountries.length >= 1) {
      const primary = names[topCountries[0][0]];
      const primaryShare = topCountries[0][1] / Math.max(1, st.areaKm2);
      if (topCountries.length >= 2 && primaryShare < 0.55) {
        const secondary = names[topCountries[1][0]];
        autoName = `${primary} – ${secondary}`;
      } else {
        autoName = primary;
      }
    }
    baseAutoNames.set(p.id, autoName);
    nameCounts.set(autoName, (nameCounts.get(autoName) || 0) + 1);
  }

  const seenDisambig = new Map();
  return polities
    .map((p) => {
      const st = byId.get(p.id);
      const pixels = st?.pixels || 0;
      const areaKm2 = Math.round(st?.areaKm2 || 0);
      const meanLng = pixels ? (Math.atan2(st.sumSin, st.sumCos) * 180) / Math.PI : 0;
      const meanLat = pixels ? st.sumLat / pixels : 0;

      let name = p.name;
      if (!name || p.autoNamed) {
        const base = baseAutoNames.get(p.id) || `Polity ${p.id}`;
        if ((nameCounts.get(base) || 0) > 1) {
          const n = (seenDisambig.get(base) || 0) + 1;
          seenDisambig.set(base, n);
          name = `${base} (${n})`;
        } else {
          name = base;
        }
      }

      return {
        ...p,
        name,
        pixels,
        areaKm2,
        centroid: [Math.round(meanLng * 10) / 10, Math.round(meanLat * 10) / 10]
      };
    })
    .filter((p) => p.pixels > 0)
    .sort((a, b) => b.areaKm2 - a.areaKm2);
}

/**
 * Automatically detect alternate-history polities from an aligned & warped
 * map image using Earth's real land mask, text/border cleanup, and CIE Lab
 * perceptual color clustering.
 */
export function extractPolitiesFromMap(image, alignment, earthMask, options = {}) {
  const { width: W, height: H, land } = earthMask;
  const total = W * H;
  const colorTolerance = Math.max(6, Math.min(55, Number(options.colorTolerance) || 20));
  const minAreaPct = Math.max(0.01, Math.min(5, Number(options.minAreaPct) || 0.08));
  const maxPolities = Math.max(2, Math.min(120, Number(options.maxPolities) || 48));
  const splitDisconnected = !!options.splitDisconnected;

  const { sampled, hasSample } = sampleEarthLandPixels(
    image.rgba, image.width, image.height, alignment, earthMask
  );

  const clean = buildCleanMask(sampled, hasSample, earthMask, options);

  // Build 5-bit quantized RGB histogram of clean interior land pixels.
  const histCount = new Int32Array(32768);
  const histR = new Float64Array(32768);
  const histG = new Float64Array(32768);
  const histB = new Float64Array(32768);
  let totalClean = 0;

  for (let i = 0; i < total; i++) {
    if (!clean[i]) continue;
    const off = i * 4;
    const r = sampled[off], g = sampled[off + 1], b = sampled[off + 2];
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    histCount[bin]++;
    histR[bin] += r;
    histG[bin] += g;
    histB[bin] += b;
    totalClean++;
  }

  // Fallback if aggressive cleaning removed almost everything (e.g. heavily shaded map).
  if (totalClean < 50) {
    for (let i = 0; i < total; i++) {
      if (!land[i] || !hasSample[i]) continue;
      clean[i] = 1;
      const off = i * 4;
      const r = sampled[off], g = sampled[off + 1], b = sampled[off + 2];
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      histCount[bin]++;
      histR[bin] += r;
      histG[bin] += g;
      histB[bin] += b;
      totalClean++;
    }
  }

  // Sort populated bins by descending frequency and cluster in CIE Lab space.
  const bins = [];
  for (let b = 0; b < 32768; b++) {
    if (histCount[b] === 0) continue;
    const c = histCount[b];
    const r = histR[b] / c;
    const g = histG[b] / c;
    const bl = histB[b] / c;
    bins.push({ count: c, r, g, b: bl, lab: rgbToLab(r, g, bl) });
  }
  bins.sort((a, b) => b.count - a.count);

  const tolSq = colorTolerance * colorTolerance;
  const clusters = [];

  for (const bin of bins) {
    let bestCluster = null;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const d = labDistSq(bin.lab, clusters[i].lab);
      if (d < bestDist) { bestDist = d; bestCluster = clusters[i]; }
    }
    if (bestCluster && bestDist <= tolSq) {
      const nextCount = bestCluster.count + bin.count;
      bestCluster.r = (bestCluster.r * bestCluster.count + bin.r * bin.count) / nextCount;
      bestCluster.g = (bestCluster.g * bestCluster.count + bin.g * bin.count) / nextCount;
      bestCluster.b = (bestCluster.b * bestCluster.count + bin.b * bin.count) / nextCount;
      bestCluster.count = nextCount;
      bestCluster.lab = rgbToLab(bestCluster.r, bestCluster.g, bestCluster.b);
    } else {
      clusters.push({
        count: bin.count,
        r: bin.r,
        g: bin.g,
        b: bin.b,
        lab: bin.lab
      });
    }
  }

  // Keep clusters meeting the minimum territory size threshold (always keep at least 1).
  const minPixels = Math.max(8, Math.round((totalClean * minAreaPct) / 100));
  clusters.sort((a, b) => b.count - a.count);
  let kept = clusters.filter((c) => c.count >= minPixels).slice(0, maxPolities);
  if (!kept.length && clusters.length) kept = [clusters[0]];

  // Assign clean pixels to their nearest kept cluster (within 1.8× tolerance).
  const labels = new Int16Array(total);
  const assignTolSq = (colorTolerance * 1.85) ** 2;
  const binToCluster = new Int16Array(32768);
  binToCluster.fill(-1);

  for (let i = 0; i < total; i++) {
    if (!clean[i]) continue;
    const off = i * 4;
    const r = sampled[off], g = sampled[off + 1], b = sampled[off + 2];
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let assigned = binToCluster[bin];
    if (assigned === -1) {
      const lab = rgbToLab(r, g, b);
      let bestId = 0, bestD = Infinity;
      for (let k = 0; k < kept.length; k++) {
        const d = labDistSq(lab, kept[k].lab);
        if (d < bestD) { bestD = d; bestId = k + 1; }
      }
      assigned = bestD <= assignTolSq ? bestId : 0;
      binToCluster[bin] = assigned;
    }
    labels[i] = assigned;
  }

  // Fill thin erased borders, text labels, and coastline bleed from nearest valid polity.
  propagateUnassignedLand(labels, earthMask);
  despeckleLabels(labels, earthMask, 1);

  let polities = kept.map((c, idx) => ({
    id: idx + 1,
    key: `polity_${idx + 1}`,
    code: `P${String(idx + 1).padStart(2, '0')}`,
    name: '',
    autoNamed: true,
    color: rgbToHex(c.r, c.g, c.b),
    notes: ''
  }));

  let doc = {
    width: W,
    height: H,
    labels,
    polities,
    nextId: polities.length + 1
  };

  if (splitDisconnected) {
    doc = splitAllDisconnectedPolities(doc, earthMask, Math.max(12, Math.round(minPixels * 0.6)));
  }

  doc.polities = computePolityStats(doc.labels, doc.polities, earthMask);
  return doc;
}

// --- Live editing operations on an imported PolityDocument ------------------

export function clonePolityDoc(doc) {
  return {
    width: doc.width,
    height: doc.height,
    labels: new Int16Array(doc.labels),
    polities: doc.polities.map((p) => ({ ...p })),
    nextId: doc.nextId
  };
}

/** Paint a circular geographic brush (radius in degrees) inside Earth's land mask. */
export function paintPolityBrush(doc, earthMask, lng, lat, radiusDeg, targetId) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const rLat = Math.max(0.4, radiusDeg);
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const rLng = rLat / cosLat;

  const row0 = Math.max(0, Math.floor(((90 - (lat + rLat)) / 180) * H));
  const row1 = Math.min(H - 1, Math.ceil(((90 - (lat - rLat)) / 180) * H));
  const dCols = Math.min(Math.floor(W / 2), Math.ceil((rLng / 360) * W));
  const centerCol = Math.floor(((wrapLng(lng) + 180) / 360) * W);
  const rSq = rLat * rLat;
  let changed = 0;

  for (let row = row0; row <= row1; row++) {
    const cLat = 90 - ((row + 0.5) / H) * 180;
    const dLat = cLat - lat;
    const rowOff = row * W;
    for (let dc = -dCols; dc <= dCols; dc++) {
      const col = (centerCol + dc + W * 2) % W;
      const idx = rowOff + col;
      if (!land[idx]) continue;
      const cLng = -180 + ((col + 0.5) / W) * 360;
      const dLng = wrapLng(cLng - lng) * cosLat;
      if (dLat * dLat + dLng * dLng <= rSq && labels[idx] !== targetId) {
        labels[idx] = targetId;
        changed++;
      }
    }
  }
  return changed;
}

/** Flood-fill a contiguous territory patch at (lng, lat) to `targetId`. */
export function floodFillPolity(doc, earthMask, lng, lat, targetId) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const col0 = Math.max(0, Math.min(W - 1, Math.floor(((wrapLng(lng) + 180) / 360) * W)));
  const row0 = Math.max(0, Math.min(H - 1, Math.floor(((90 - lat) / 180) * H)));
  const start = row0 * W + col0;
  if (!land[start]) return 0;
  const sourceId = labels[start];
  if (sourceId === targetId || sourceId <= 0) return 0;

  const queue = new Int32Array(W * H);
  let head = 0, tail = 0;
  labels[start] = targetId;
  queue[tail++] = start;

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % W;
    const y = (cur - x) / W;
    const xl = x === 0 ? W - 1 : x - 1;
    const xr = x === W - 1 ? 0 : x + 1;
    const push = (ni) => {
      if (land[ni] && labels[ni] === sourceId) {
        labels[ni] = targetId;
        queue[tail++] = ni;
      }
    };
    push(y * W + xl);
    push(y * W + xr);
    if (y > 0) push(cur - W);
    if (y + 1 < H) push(cur + W);
  }
  return tail;
}

/** Merge `sourceIds` into `targetId`, returning a fresh PolityDocument. */
export function mergePolities(doc, earthMask, sourceIds, targetId) {
  const next = clonePolityDoc(doc);
  const srcSet = new Set(sourceIds.filter((id) => id !== targetId));
  if (!srcSet.size) return next;
  const { labels } = next;
  for (let i = 0; i < labels.length; i++) {
    if (srcSet.has(labels[i])) labels[i] = targetId;
  }
  next.polities = computePolityStats(
    labels,
    next.polities.filter((p) => !srcSet.has(p.id)),
    earthMask
  );
  return next;
}

/** Delete `polityId` and absorb its land into surrounding neighboring polities. */
export function absorbPolity(doc, earthMask, polityId) {
  if (doc.polities.length <= 1) return doc;
  const next = clonePolityDoc(doc);
  const { labels } = next;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === polityId) labels[i] = 0;
  }
  propagateUnassignedLand(labels, earthMask);
  next.polities = computePolityStats(
    labels,
    next.polities.filter((p) => p.id !== polityId),
    earthMask
  );
  return next;
}

/** Shift a hex color slightly so split pieces remain visually distinguishable. */
function nudgeColor(hex, step) {
  const [r, g, b] = hexToRgb(hex);
  const shift = ((step * 37) % 70) - 35;
  const shift2 = (((step + 2) * 29) % 56) - 28;
  return rgbToHex(r + shift, g + shift2, b - shift * 0.6);
}

/** Split disconnected components of ONE polity into separate polities. */
export function splitPolityPieces(doc, earthMask, polityId, minPiecePixels = 16) {
  const next = clonePolityDoc(doc);
  const { width: W, height: H, land } = earthMask;
  const { labels } = next;
  const basePolity = next.polities.find((p) => p.id === polityId);
  if (!basePolity) return next;

  const visited = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  const components = [];

  for (let i = 0; i < labels.length; i++) {
    if (visited[i] || labels[i] !== polityId) continue;
    let head = 0, tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % W;
      const y = (cur - x) / W;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const push = (ni) => {
        if (!visited[ni] && land[ni] && labels[ni] === polityId) {
          visited[ni] = 1;
          queue[tail++] = ni;
        }
      };
      push(y * W + xl);
      push(y * W + xr);
      if (y > 0) push(cur - W);
      if (y + 1 < H) push(cur + W);
    }
    components.push(queue.slice(0, tail));
  }

  components.sort((a, b) => b.length - a.length);
  const big = components.filter((c) => c.length >= minPiecePixels);
  if (big.length <= 1) return next;

  // Keep the largest component under `polityId`, create new polities for each other big piece.
  for (let idx = 1; idx < big.length; idx++) {
    const newId = next.nextId++;
    const comp = big[idx];
    for (let k = 0; k < comp.length; k++) labels[comp[k]] = newId;
    next.polities.push({
      id: newId,
      key: `polity_${newId}`,
      code: `P${String(newId).padStart(2, '0')}`,
      name: '',
      autoNamed: true,
      color: nudgeColor(basePolity.color, idx),
      notes: basePolity.notes || ''
    });
  }

  next.polities = computePolityStats(labels, next.polities, earthMask);
  return next;
}

/** Split every polity's major disconnected components into distinct polities. */
function splitAllDisconnectedPolities(doc, earthMask, minPiecePixels = 20) {
  let cur = doc;
  const ids = cur.polities.map((p) => p.id);
  for (const id of ids) {
    cur = splitPolityPieces(cur, earthMask, id, minPiecePixels);
  }
  return cur;
}

/** Add a brand-new empty polity to the palette so the user can paint or fill onto it. */
export function createEmptyPolity(doc, { name, color } = {}) {
  const next = clonePolityDoc(doc);
  const id = next.nextId++;
  const polity = {
    id,
    key: `polity_${id}`,
    code: `P${String(id).padStart(2, '0')}`,
    name: name || `New Polity ${id}`,
    autoNamed: false,
    color: color || '#d95f02',
    notes: '',
    pixels: 0,
    areaKm2: 0,
    centroid: [0, 0]
  };
  next.polities = [polity, ...next.polities];
  return { doc: next, polity };
}
