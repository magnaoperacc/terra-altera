import {
  ALTERA_PROJECTIONS,
  ALTERA_PROJECTION_IDS,
  buildImageProjection,
  projectionRawExtent,
  wrapLng
} from './projections.js';

// ---------------------------------------------------------------------------
// Automatic projection, central meridian, crop, and latitude-range detector.
//
// Given an uploaded global alternate-history map image (RGBA) and Terra
// Altera's Earth reference land mask, this module:
//   1. Downsamples the image and builds candidate land/ocean silhouettes
//      (handling both colored oceans in white/dark frames, full-bleed maps,
//      white-ocean maps, and maps embedded inside larger infographics).
//   2. Sweeps all 12 global projections × 24+ central meridians × latitude
//      crops using precomputed projection tables (<100ms).
//   3. Refines the top candidates via continuous coordinate descent on
//      (centralMeridian, crop.x, crop.y, crop.w, crop.h, minLat, maxLat).
// ---------------------------------------------------------------------------

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/** Downsample RGBA buffer with nearest-neighbor sampling to preserve crisp colors. */
function downsampleImage(rgba, width, height, maxDim = 260) {
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const w = Math.max(32, Math.round(width * scale));
  const h = Math.max(16, Math.round(height * scale));
  if (w === width && h === height) return { rgba, width, height };
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / w));
      const sOff = (sy * width + sx) * 4;
      const dOff = (y * w + x) * 4;
      out[dOff] = rgba[sOff];
      out[dOff + 1] = rgba[sOff + 1];
      out[dOff + 2] = rgba[sOff + 2];
      out[dOff + 3] = rgba[sOff + 3];
    }
  }
  return { rgba: out, width: w, height: h };
}

/** Find the dominant border color (exact mean RGB of the most frequent 4-bit bucket). */
function detectBorderColor(rgba, w, h) {
  const counts = new Map();
  const sums = new Map();
  const add = (x, y) => {
    const off = (y * w + x) * 4;
    if (rgba[off + 3] < 96) {
      counts.set(-1, (counts.get(-1) || 0) + 1);
      return;
    }
    const r = rgba[off], g = rgba[off + 1], b = rgba[off + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    counts.set(key, (counts.get(key) || 0) + 1);
    let s = sums.get(key);
    if (!s) { s = [0, 0, 0]; sums.set(key, s); }
    s[0] += r; s[1] += g; s[2] += b;
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { add(0, y); add(w - 1, y); }

  let bestKey = -1, bestCount = -1;
  for (const [k, c] of counts.entries()) {
    if (c > bestCount) { bestCount = c; bestKey = k; }
  }
  if (bestKey === -1) return { transparent: true, r: 255, g: 255, b: 255 };
  const s = sums.get(bestKey);
  return {
    transparent: false,
    r: Math.round(s[0] / bestCount),
    g: Math.round(s[1] / bestCount),
    b: Math.round(s[2] / bestCount)
  };
}

/** Flood-fill from image border pixels matching `borderColor`. */
function floodOuterBackground(rgba, w, h, borderColor, tol = 28) {
  const total = w * h;
  const mask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  const tolSq = tol * tol;

  const matches = (idx) => {
    const off = idx * 4;
    if (borderColor.transparent) return rgba[off + 3] < 96;
    if (rgba[off + 3] < 96) return true;
    return colorDistSq(rgba[off], rgba[off + 1], rgba[off + 2], borderColor.r, borderColor.g, borderColor.b) <= tolSq;
  };

  const push = (idx) => {
    if (mask[idx] || !matches(idx)) return;
    mask[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { push(y * w); push(y * w + (w - 1)); }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % w;
    const y = (cur - x) / w;
    if (x > 0) push(cur - 1);
    if (x + 1 < w) push(cur + 1);
    if (y > 0) push(cur - w);
    if (y + 1 < h) push(cur + w);
  }
  return { mask, count: tail };
}

/**
 * Find the largest connected component of pixels close to (r, g, b) inside
 * pixels not excluded by `excludeMask`.
 */
function largestColorComponent(rgba, w, h, r, g, b, excludeMask, tol = 30) {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const tolSq = tol * tol;

  const isMatch = (idx) => {
    if (excludeMask && excludeMask[idx]) return false;
    const off = idx * 4;
    if (rgba[off + 3] < 96) return false;
    return colorDistSq(rgba[off], rgba[off + 1], rgba[off + 2], r, g, b) <= tolSq;
  };

  let bestCount = 0;
  let bestBox = null;
  let bestMask = null;

  for (let start = 0; start < total; start++) {
    if (visited[start] || !isMatch(start)) continue;
    let head = 0, tail = 0;
    visited[start] = 1;
    queue[tail++] = start;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const tryPush = (n) => {
        if (!visited[n] && isMatch(n)) { visited[n] = 1; queue[tail++] = n; }
      };
      if (x > 0) tryPush(cur - 1);
      if (x + 1 < w) tryPush(cur + 1);
      if (y > 0) tryPush(cur - w);
      if (y + 1 < h) tryPush(cur + w);
    }
    if (tail > bestCount) {
      bestCount = tail;
      bestBox = { x0: minX, y0: minY, x1: maxX, y1: maxY };
      bestMask = new Uint8Array(total);
      for (let i = 0; i < tail; i++) bestMask[queue[i]] = 1;
    }
  }
  return { count: bestCount, box: bestBox, mask: bestMask };
}

/**
 * Inspect the horizontal width profile of a map silhouette inside its bounding
 * box to infer whether its frame is oval (curved flanks) or rectangular.
 */
function inferShapeFromSilhouette(insideMask, w, h, box) {
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  const spanAt = (frac) => {
    const y = Math.min(h - 1, Math.max(0, Math.round(box.y0 + frac * (bh - 1))));
    let left = -1, right = -1;
    for (let x = box.x0; x <= box.x1; x++) {
      if (insideMask[y * w + x]) {
        if (left < 0) left = x;
        right = x;
      }
    }
    return left < 0 ? 0 : (right - left + 1) / bw;
  };
  const mid = Math.max(spanAt(0.45), spanAt(0.5), spanAt(0.55));
  const polar = (spanAt(0.08) + spanAt(0.14) + spanAt(0.86) + spanAt(0.92)) / 4;
  if (mid > 0.7 && polar < mid * 0.86) return 'oval';
  return 'rectangular';
}

/** Compute tight bounding box of active pixels (ignoring sparse 1-row specks). */
function activeBoundingBox(mask, w, h) {
  const rowCounts = new Int32Array(h);
  const colCounts = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[off + x]) { rowCounts[y]++; colCounts[x]++; }
    }
  }
  let x0 = 0, x1 = w - 1, y0 = 0, y1 = h - 1;
  while (x0 < x1 && colCounts[x0] < 2) x0++;
  while (x1 > x0 && colCounts[x1] < 2) x1--;
  while (y0 < y1 && rowCounts[y0] < 2) y0++;
  while (y1 > y0 && rowCounts[y1] < 2) y1--;
  return { x0, y0, x1, y1 };
}

/**
 * Generate 1–3 silhouette hypotheses for the uploaded image:
 *  - Colored ocean component(s) (handles full-bleed blue/dark oceans, oval
 *    maps with white margins, and maps embedded inside larger infographics).
 *  - Border-background-as-ocean (handles white-ocean maps like Delenda Est
 *    and Man in the High Castle).
 */
export function buildSilhouetteHypotheses(rgba, width, height) {
  const ds = downsampleImage(rgba, width, height, 260);
  const { rgba: dRgba, width: w, height: h } = ds;
  const total = w * h;
  const borderColor = detectBorderColor(dRgba, w, h);
  const outer = floodOuterBackground(dRgba, w, h, borderColor, 28);

  const hypotheses = [];

  // Build 4-bit quantized histogram of all pixels (excluding outerBg if outerBg is substantial).
  const useOuterExclude = outer.count > total * 0.03 && outer.count < total * 0.88;
  const hist = new Int32Array(4096);
  const sumR = new Float64Array(4096);
  const sumG = new Float64Array(4096);
  const sumB = new Float64Array(4096);

  for (let i = 0; i < total; i++) {
    if (useOuterExclude && outer.mask[i]) continue;
    const off = i * 4;
    if (dRgba[off + 3] < 96) continue;
    const r = dRgba[off], g = dRgba[off + 1], b = dRgba[off + 2];
    const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    hist[bin]++;
    sumR[bin] += r;
    sumG[bin] += g;
    sumB[bin] += b;
  }

  // Pick top 3 distinct frequent interior colors as ocean candidates.
  const topBins = [];
  for (let b = 0; b < 4096; b++) {
    if (hist[b] < total * 0.03) continue;
    topBins.push({
      bin: b,
      count: hist[b],
      r: Math.round(sumR[b] / hist[b]),
      g: Math.round(sumG[b] / hist[b]),
      b: Math.round(sumB[b] / hist[b])
    });
  }
  topBins.sort((a, b) => b.count - a.count);

  const oceanCandidates = [];
  for (const cand of topBins) {
    if (oceanCandidates.some((c) => colorDistSq(c.r, c.g, c.b, cand.r, cand.g, cand.b) < 40 * 40)) continue;
    oceanCandidates.push(cand);
    if (oceanCandidates.length >= 2) break;
  }

  // Hypothesis group 1: colored interior ocean component.
  for (const cand of oceanCandidates) {
    const comp = largestColorComponent(
      dRgba, w, h, cand.r, cand.g, cand.b,
      useOuterExclude ? outer.mask : null,
      34
    );
    if (!comp.box || comp.count < total * 0.05) continue;
    const box = comp.box;
    const bw = box.x1 - box.x0 + 1;
    const bh = box.y1 - box.y0 + 1;
    if (bw < w * 0.18 || bh < h * 0.18) continue;

    // Build land mask inside the ocean component's bounding box.
    const land = new Uint8Array(total);
    const inside = new Uint8Array(total);
    const tolSq = 34 * 34;
    let landCount = 0;
    for (let y = box.y0; y <= box.y1; y++) {
      const rowOff = y * w;
      for (let x = box.x0; x <= box.x1; x++) {
        const idx = rowOff + x;
        if (useOuterExclude && outer.mask[idx]) continue;
        const off = idx * 4;
        if (dRgba[off + 3] < 96) continue;
        inside[idx] = 1;
        if (colorDistSq(dRgba[off], dRgba[off + 1], dRgba[off + 2], cand.r, cand.g, cand.b) > tolSq) {
          land[idx] = 1;
          landCount++;
        }
      }
    }
    const boxArea = bw * bh;
    if (landCount < boxArea * 0.05 || landCount > boxArea * 0.82) continue;

    const shape = inferShapeFromSilhouette(inside, w, h, box);
    hypotheses.push({
      kind: 'interior-ocean',
      w,
      h,
      land,
      outerBg: useOuterExclude ? outer.mask : new Uint8Array(total),
      hasOuterFrame: useOuterExclude,
      oceanColor: [cand.r, cand.g, cand.b],
      oceanIsOuterBg: false,
      shapeHint: shape,
      cropHint: {
        x: box.x0 / w,
        y: box.y0 / h,
        w: bw / w,
        h: bh / h
      }
    });
  }

  // Hypothesis group 2: outer border background IS the ocean (white/transparent ocean maps).
  if (outer.count > total * 0.25 && outer.count < total * 0.94) {
    const land = new Uint8Array(total);
    let landCount = 0;
    for (let i = 0; i < total; i++) {
      if (!outer.mask[i]) { land[i] = 1; landCount++; }
    }
    if (landCount > total * 0.06) {
      const box = activeBoundingBox(land, w, h);
      hypotheses.push({
        kind: 'border-ocean',
        w,
        h,
        land,
        outerBg: new Uint8Array(total),
        hasOuterFrame: false,
        oceanColor: [borderColor.r, borderColor.g, borderColor.b],
        oceanIsOuterBg: true,
        shapeHint: 'rectangular',
        cropHint: {
          x: Math.max(0, box.x0 / w - 0.01),
          y: Math.max(0, box.y0 / h - 0.01),
          w: Math.min(1, (box.x1 - box.x0 + 1) / w + 0.02),
          h: Math.min(1, (box.y1 - box.y0 + 1) / h + 0.02)
        }
      });
    }
  }

  // Fallback if no clean hypothesis was found: treat full frame with border color as ocean.
  if (!hypotheses.length) {
    const land = new Uint8Array(total);
    const tolSq = 30 * 30;
    for (let i = 0; i < total; i++) {
      const off = i * 4;
      if (dRgba[off + 3] < 96) continue;
      if (colorDistSq(dRgba[off], dRgba[off + 1], dRgba[off + 2], borderColor.r, borderColor.g, borderColor.b) > tolSq) {
        land[i] = 1;
      }
    }
    hypotheses.push({
      kind: 'fallback',
      w,
      h,
      land,
      outerBg: new Uint8Array(total),
      hasOuterFrame: false,
      oceanColor: [borderColor.r, borderColor.g, borderColor.b],
      oceanIsOuterBg: true,
      shapeHint: 'rectangular',
      cropHint: { x: 0, y: 0, w: 1, h: 1 }
    });
  }

  return hypotheses;
}

// --- Precomputed fast projection lookup tables for coarse search ------------

const GRID_COLS = 96; // 3.75° longitude step
const GRID_ROWS = 48; // 3.75° latitude step
const projTableCache = new Map();

/**
 * Precompute normalized projected (nx, ny) ∈ [0, 1]² for every cell in the
 * (dLng, lat) grid for a given (projectionId, minLat, maxLat).
 */
function getProjectionTable(projectionId, minLat, maxLat) {
  const key = `${projectionId}|${minLat}|${maxLat}`;
  if (projTableCache.has(key)) return projTableCache.get(key);

  const spec = ALTERA_PROJECTIONS[projectionId];
  const ext = projectionRawExtent(projectionId, minLat, maxLat);
  const raw = spec.make().scale(1).translate([0, 0]).rotate([0, 0]);
  const nx = new Float32Array(GRID_COLS * GRID_ROWS);
  const ny = new Float32Array(GRID_COLS * GRID_ROWS);
  const valid = new Uint8Array(GRID_COLS * GRID_ROWS);

  for (let r = 0; r < GRID_ROWS; r++) {
    const lat = 90 - ((r + 0.5) / GRID_ROWS) * 180;
    if (lat < ext.minLat || lat > ext.maxLat) continue;
    for (let c = 0; c < GRID_COLS; c++) {
      const dLng = -180 + ((c + 0.5) / GRID_COLS) * 360;
      const pt = raw([dLng, lat]);
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      const idx = r * GRID_COLS + c;
      nx[idx] = (pt[0] - ext.minX) / ext.width;
      ny[idx] = (pt[1] - ext.minY) / ext.height;
      valid[idx] = 1;
    }
  }

  const table = { nx, ny, valid, aspect: ext.width / ext.height, family: spec.family };
  projTableCache.set(key, table);
  return table;
}

/** Downsample Earth land mask onto the coarse (GRID_COLS × GRID_ROWS) grid. */
function sampleEarthCoarse(earthMask) {
  const land = new Uint8Array(GRID_COLS * GRID_ROWS);
  const weight = new Float32Array(GRID_COLS * GRID_ROWS);
  for (let r = 0; r < GRID_ROWS; r++) {
    const lat = 90 - ((r + 0.5) / GRID_ROWS) * 180;
    const ey = Math.min(earthMask.height - 1, Math.floor(((90 - lat) / 180) * earthMask.height));
    // Weight by cos(lat) so polar distortions don't dominate, and reduce Antarctica
    // weight slightly since many alternate history maps leave Antarctica white/uncolored.
    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const latWeight = lat < -60 ? cosLat * 0.3 : cosLat;
    for (let c = 0; c < GRID_COLS; c++) {
      const lng = -180 + ((c + 0.5) / GRID_COLS) * 360;
      const ex = Math.min(earthMask.width - 1, Math.floor(((lng + 180) / 360) * earthMask.width));
      const idx = r * GRID_COLS + c;
      land[idx] = earthMask.land[ey * earthMask.width + ex];
      weight[idx] = latWeight;
    }
  }
  return { land, weight };
}

/**
 * Evaluate weighted Matthews Correlation Coefficient (MCC) + Land Dice score
 * for a coarse hypothesis using the precomputed lookup table.
 */
function scoreCoarse(hyp, earthCoarse, table, colShift, crop) {
  const { w, h, land: imgLand, hasOuterFrame, shapeHint } = hyp;
  const { land: eLand, weight: eWeight } = earthCoarse;
  const { nx, ny, valid, family } = table;
  const cx = crop.x, cy = crop.y, cw = crop.w, ch = crop.h;

  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (let r = 0; r < GRID_ROWS; r++) {
    const rowOff = r * GRID_COLS;
    for (let c = 0; c < GRID_COLS; c++) {
      const tCol = (c - colShift + GRID_COLS * 4) % GRID_COLS;
      const tIdx = rowOff + tCol;
      if (!valid[tIdx]) continue;

      const u = cx + nx[tIdx] * cw;
      const v = cy + ny[tIdx] * ch;
      const ix = Math.floor(u * w);
      const iy = Math.floor(v * h);
      const imgVal = (ix >= 0 && ix < w && iy >= 0 && iy < h) ? imgLand[iy * w + ix] : 0;

      const eIdx = rowOff + c;
      const wt = eWeight[eIdx];
      if (eLand[eIdx]) {
        if (imgVal) tp += wt;
        else fn += wt;
      } else {
        if (imgVal) fp += wt;
        else tn += wt;
      }
    }
  }

  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = denom > 1e-6 ? (tp * tn - fp * fn) / denom : 0;
  const iou = (tp + fp + fn) > 1e-6 ? tp / (tp + fp + fn) : 0;
  let score = 0.65 * mcc + 0.35 * iou;

  // Gentle structural prior from detected outer silhouette frame (oval vs rectangular).
  if (hasOuterFrame) {
    if (shapeHint === 'oval' && family === 'oval') score += 0.025;
    else if (shapeHint === 'rectangular' && family === 'rectangular') score += 0.02;
    else if (shapeHint === 'oval' && family === 'rectangular') score -= 0.04;
  }
  return score;
}

/** Exact evaluation at finer resolution (144 × 72) for continuous refinement. */
function scoreFine(hyp, earthMask, config) {
  const proj = buildImageProjection(config);
  const { w, h, land: imgLand, outerBg, hasOuterFrame, shapeHint } = hyp;
  const COLS = 144;
  const ROWS = 72;

  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (let r = 0; r < ROWS; r++) {
    const lat = 90 - ((r + 0.5) / ROWS) * 180;
    if (lat < proj.minLat || lat > proj.maxLat) continue;
    const ey = Math.min(earthMask.height - 1, Math.floor(((90 - lat) / 180) * earthMask.height));
    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const wt = lat < -60 ? cosLat * 0.25 : cosLat;

    for (let c = 0; c < COLS; c++) {
      const lng = -180 + ((c + 0.5) / COLS) * 360;
      const uv = proj.lngLatToImageUV(lng, lat);
      if (!uv) continue;
      const ix = Math.floor(uv[0] * w);
      const iy = Math.floor(uv[1] * h);
      const inBounds = ix >= 0 && ix < w && iy >= 0 && iy < h;
      const imgVal = inBounds ? imgLand[iy * w + ix] : 0;

      const ex = Math.min(earthMask.width - 1, Math.floor(((lng + 180) / 360) * earthMask.width));
      const isLand = earthMask.land[ey * earthMask.width + ex];
      if (isLand) {
        if (imgVal) tp += wt;
        else fn += wt;
      } else {
        if (imgVal) fp += wt;
        else tn += wt;
      }
    }
  }

  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = denom > 1e-6 ? (tp * tn - fp * fn) / denom : 0;
  const iou = (tp + fp + fn) > 1e-6 ? tp / (tp + fp + fn) : 0;
  let score = 0.65 * mcc + 0.35 * iou;

  // Frame silhouette agreement check for oval maps with outer whitespace/margins.
  if (hasOuterFrame && proj.spec.family === 'oval') {
    const corners = [
      [config.crop.x + config.crop.w * 0.04, config.crop.y + config.crop.h * 0.04],
      [config.crop.x + config.crop.w * 0.96, config.crop.y + config.crop.h * 0.04],
      [config.crop.x + config.crop.w * 0.04, config.crop.y + config.crop.h * 0.96],
      [config.crop.x + config.crop.w * 0.96, config.crop.y + config.crop.h * 0.96]
    ];
    let cornerBg = 0;
    for (const [cu, cv] of corners) {
      const ix = Math.min(w - 1, Math.max(0, Math.floor(cu * w)));
      const iy = Math.min(h - 1, Math.max(0, Math.floor(cv * h)));
      if (outerBg[iy * w + ix]) cornerBg++;
    }
    if (cornerBg >= 3) score += 0.025;
  } else if (hasOuterFrame && shapeHint === 'oval' && proj.spec.family === 'rectangular') {
    score -= 0.035;
  }

  return { score, mcc, iou };
}

/** Coordinate descent refinement of meridian, crop box, and latitude limits. */
function refineCandidate(hyp, earthMask, initial) {
  let best = {
    projection: initial.projection,
    centralMeridian: initial.centralMeridian,
    minLat: initial.minLat,
    maxLat: initial.maxLat,
    crop: { ...initial.crop },
    rotationDeg: 0
  };
  let bestEval = scoreFine(hyp, earthMask, best);
  const spec = ALTERA_PROJECTIONS[best.projection];

  const tryConfig = (next) => {
    const clamped = {
      ...next,
      centralMeridian: wrapLng(next.centralMeridian),
      minLat: Math.max(spec.minLatLimit, Math.min(-35, next.minLat)),
      maxLat: Math.min(spec.maxLatLimit, Math.max(55, next.maxLat)),
      crop: {
        x: Math.max(-0.25, Math.min(0.85, next.crop.x)),
        y: Math.max(-0.25, Math.min(0.85, next.crop.y)),
        w: Math.max(0.15, Math.min(1.5, next.crop.w)),
        h: Math.max(0.15, Math.min(1.5, next.crop.h))
      }
    };
    const ev = scoreFine(hyp, earthMask, clamped);
    if (ev.score > bestEval.score + 1e-4) {
      best = clamped;
      bestEval = ev;
      return true;
    }
    return false;
  };

  const schedules = [
    { dMer: 8, dCrop: 0.06, dLat: 10 },
    { dMer: 4, dCrop: 0.03, dLat: 5 },
    { dMer: 2, dCrop: 0.015, dLat: 2.5 },
    { dMer: 1, dCrop: 0.007, dLat: 1.5 }
  ];

  for (const step of schedules) {
    for (let pass = 0; pass < 2; pass++) {
      let improved = false;
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, centralMeridian: best.centralMeridian + s * step.dMer }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, crop: { ...best.crop, x: best.crop.x + s * step.dCrop } }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, crop: { ...best.crop, y: best.crop.y + s * step.dCrop } }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, crop: { ...best.crop, w: best.crop.w + s * step.dCrop } }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, crop: { ...best.crop, h: best.crop.h + s * step.dCrop } }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, minLat: best.minLat + s * step.dLat }) || improved;
      }
      for (const s of [-1, 1]) {
        improved = tryConfig({ ...best, maxLat: best.maxLat + s * step.dLat }) || improved;
      }
      if (!improved) break;
    }
  }

  // Round cleanly while preserving sub-pixel crop & quarter-degree meridian accuracy.
  best.centralMeridian = Math.round(best.centralMeridian * 4) / 4;
  if (Math.abs(best.centralMeridian) <= 0.5) best.centralMeridian = 0;
  best.minLat = Math.round(best.minLat * 2) / 2;
  best.maxLat = Math.round(best.maxLat * 2) / 2;
  best.crop = {
    x: Math.round(best.crop.x * 2000) / 2000,
    y: Math.round(best.crop.y * 2000) / 2000,
    w: Math.round(best.crop.w * 2000) / 2000,
    h: Math.round(best.crop.h * 2000) / 2000
  };

  return { ...best, ...bestEval };
}

/**
 * Build a 600px-wide binary land mask for Stage 3 sub-pixel coastline refinement
 * using the winning hypothesis's ocean color and border structure.
 */
function buildHiResLandMask(rgba, width, height, hyp) {
  const ds = downsampleImage(rgba, width, height, 600);
  const { rgba: dRgba, width: w, height: h } = ds;
  const total = w * h;
  const land = new Uint8Array(total);
  const [or, og, ob] = hyp.oceanColor;
  const tolSq = 34 * 34;

  if (hyp.hasOuterFrame) {
    const borderColor = detectBorderColor(dRgba, w, h);
    const outer = floodOuterBackground(dRgba, w, h, borderColor, 28);
    for (let i = 0; i < total; i++) {
      if (outer.mask[i]) continue;
      const off = i * 4;
      if (dRgba[off + 3] < 96) continue;
      if (colorDistSq(dRgba[off], dRgba[off + 1], dRgba[off + 2], or, og, ob) > tolSq) land[i] = 1;
    }
    return { ...hyp, w, h, land, outerBg: outer.mask };
  }

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (dRgba[off + 3] < 96) continue;
    if (colorDistSq(dRgba[off], dRgba[off + 1], dRgba[off + 2], or, og, ob) > tolSq) land[i] = 1;
  }
  return { ...hyp, w, h, land, outerBg: new Uint8Array(total) };
}

/** High-resolution (220 × 110) score evaluation for sub-pixel Stage 3 polish. */
function scoreSubPixel(hiHyp, earthMask, config) {
  const proj = buildImageProjection(config);
  const { w, h, land: imgLand } = hiHyp;
  const COLS = 220;
  const ROWS = 110;
  let tp = 0, fp = 0, fn = 0, tn = 0;

  for (let r = 0; r < ROWS; r++) {
    const lat = 90 - ((r + 0.5) / ROWS) * 180;
    if (lat < proj.minLat || lat > proj.maxLat) continue;
    const ey = Math.min(earthMask.height - 1, Math.floor(((90 - lat) / 180) * earthMask.height));
    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const wt = lat < -60 ? cosLat * 0.3 : cosLat;
    for (let c = 0; c < COLS; c++) {
      const lng = -180 + ((c + 0.5) / COLS) * 360;
      const uv = proj.lngLatToImageUV(lng, lat);
      if (!uv) continue;
      const ix = Math.floor(uv[0] * w);
      const iy = Math.floor(uv[1] * h);
      const imgVal = (ix >= 0 && ix < w && iy >= 0 && iy < h) ? imgLand[iy * w + ix] : 0;
      const ex = Math.min(earthMask.width - 1, Math.floor(((lng + 180) / 360) * earthMask.width));
      const isLand = earthMask.land[ey * earthMask.width + ex];
      if (isLand) { if (imgVal) tp += wt; else fn += wt; }
      else { if (imgVal) fp += wt; else tn += wt; }
    }
  }
  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = denom > 1e-6 ? (tp * tn - fp * fn) / denom : 0;
  const iou = (tp + fp + fn) > 1e-6 ? tp / (tp + fp + fn) : 0;
  return { score: 0.65 * mcc + 0.35 * iou, mcc, iou };
}

/** Stage 3 sub-pixel coordinate descent on a 600px image mask (~1–2px accuracy). */
function refineSubPixel(hiHyp, earthMask, initial) {
  let best = {
    projection: initial.projection,
    centralMeridian: initial.centralMeridian,
    minLat: initial.minLat,
    maxLat: initial.maxLat,
    crop: { ...initial.crop },
    rotationDeg: 0
  };
  let bestEval = scoreSubPixel(hiHyp, earthMask, best);
  const spec = ALTERA_PROJECTIONS[best.projection];

  const tryConfig = (next) => {
    const clamped = {
      ...next,
      centralMeridian: wrapLng(next.centralMeridian),
      minLat: Math.max(spec.minLatLimit, Math.min(-35, next.minLat)),
      maxLat: Math.min(spec.maxLatLimit, Math.max(55, next.maxLat)),
      crop: {
        x: Math.max(-0.25, Math.min(0.85, next.crop.x)),
        y: Math.max(-0.25, Math.min(0.85, next.crop.y)),
        w: Math.max(0.15, Math.min(1.5, next.crop.w)),
        h: Math.max(0.15, Math.min(1.5, next.crop.h))
      }
    };
    const ev = scoreSubPixel(hiHyp, earthMask, clamped);
    if (ev.score > bestEval.score + 5e-5) {
      best = clamped;
      bestEval = ev;
      return true;
    }
    return false;
  };

  const schedules = [
    { dMer: 1.0, dCrop: 0.006, dLat: 1.5 },
    { dMer: 0.5, dCrop: 0.0025, dLat: 0.5 },
    { dMer: 0.25, dCrop: 0.001, dLat: 0.25 }
  ];

  for (const step of schedules) {
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, centralMeridian: best.centralMeridian + s * step.dMer }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, crop: { ...best.crop, x: best.crop.x + s * step.dCrop } }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, crop: { ...best.crop, y: best.crop.y + s * step.dCrop } }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, crop: { ...best.crop, w: best.crop.w + s * step.dCrop } }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, crop: { ...best.crop, h: best.crop.h + s * step.dCrop } }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, minLat: best.minLat + s * step.dLat }) || improved;
      for (const s of [-1, 1]) improved = tryConfig({ ...best, maxLat: best.maxLat + s * step.dLat }) || improved;
      if (!improved) break;
    }
  }

  best.centralMeridian = Math.round(best.centralMeridian * 4) / 4;
  if (Math.abs(best.centralMeridian) <= 0.35) best.centralMeridian = 0;
  best.minLat = Math.round(best.minLat * 2) / 2;
  best.maxLat = Math.round(best.maxLat * 2) / 2;
  best.crop = {
    x: Math.round(best.crop.x * 2000) / 2000,
    y: Math.round(best.crop.y * 2000) / 2000,
    w: Math.round(best.crop.w * 2000) / 2000,
    h: Math.round(best.crop.h * 2000) / 2000
  };

  return { ...best, ...bestEval };
}

/**
 * Automatically detect the projection, central meridian, crop frame, and
 * latitude span of an uploaded alternate-history world map.
 *
 * @param {{ rgba: Uint8ClampedArray|Uint8Array, width: number, height: number }} image
 * @param {ReturnType<import('./landMask.js').buildEarthLandMask>} earthMask
 */
export function detectMapProjection(image, earthMask) {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const hypotheses = buildSilhouetteHypotheses(image.rgba, image.width, image.height);
  const earthCoarse = sampleEarthCoarse(earthMask);

  const latPresets = [
    [-90, 90],
    [-60, 84],
    [-58, 78]
  ];
  // 24 meridians every 15° (step = 4 columns on 96-col grid), plus 0° and 180°.
  const colShifts = [];
  for (let shift = 0; shift < GRID_COLS; shift += 4) colShifts.push(shift);

  const coarseTop = [];

  for (let hIdx = 0; hIdx < hypotheses.length; hIdx++) {
    const hyp = hypotheses[hIdx];
    const cropsToTry = [hyp.cropHint];
    if (hyp.cropHint.w < 0.96 || hyp.cropHint.h < 0.96) {
      cropsToTry.push({ x: 0, y: 0, w: 1, h: 1 });
    }

    for (const projId of ALTERA_PROJECTION_IDS) {
      const spec = ALTERA_PROJECTIONS[projId];
      let bestForProj = null;

      for (const [rawMin, rawMax] of latPresets) {
        const minLat = Math.max(spec.minLatLimit, rawMin);
        const maxLat = Math.min(spec.maxLatLimit, rawMax);
        const table = getProjectionTable(projId, minLat, maxLat);

        for (const crop of cropsToTry) {
          for (const shift of colShifts) {
            const score = scoreCoarse(hyp, earthCoarse, table, shift, crop);
            if (!bestForProj || score > bestForProj.score) {
              const centralMeridian = wrapLng((shift / GRID_COLS) * 360);
              bestForProj = {
                hIdx,
                projection: projId,
                centralMeridian,
                minLat,
                maxLat,
                crop,
                score
              };
            }
          }
        }
      }
      if (bestForProj) coarseTop.push(bestForProj);
    }
  }

  coarseTop.sort((a, b) => b.score - a.score);

  // Deduplicate by projection so we refine the best distinct projection families.
  const toRefine = [];
  const seenProj = new Set();
  for (const cand of coarseTop) {
    if (seenProj.has(cand.projection)) continue;
    seenProj.add(cand.projection);
    toRefine.push(cand);
    if (toRefine.length >= 6) break;
  }

  const refined = toRefine.map((cand) => {
    const hyp = hypotheses[cand.hIdx];
    const fit = refineCandidate(hyp, earthMask, cand);
    return {
      ...fit,
      hIdx: cand.hIdx,
      label: ALTERA_PROJECTIONS[fit.projection].label,
      family: ALTERA_PROJECTIONS[fit.projection].family,
      oceanColor: hyp.oceanColor,
      oceanIsOuterBg: hyp.oceanIsOuterBg,
      detectedShape: hyp.shapeHint,
      confidence: Math.max(0, Math.min(1, (fit.mcc + 0.1) / 0.95))
    };
  });

  refined.sort((a, b) => b.score - a.score);

  // Stage 3: sub-pixel refinement on a 600px mask for the top 2 candidates so
  // coastlines snap within ~1–2 pixels on high-resolution maps.
  if (image.width >= 400 && refined.length > 0) {
    const hiCache = new Map();
    const topCount = Math.min(2, refined.length);
    for (let i = 0; i < topCount; i++) {
      const cand = refined[i];
      let hiHyp = hiCache.get(cand.hIdx);
      if (!hiHyp) {
        hiHyp = buildHiResLandMask(image.rgba, image.width, image.height, hypotheses[cand.hIdx]);
        hiCache.set(cand.hIdx, hiHyp);
      }
      const polished = refineSubPixel(hiHyp, earthMask, cand);
      refined[i] = {
        ...cand,
        ...polished,
        confidence: Math.max(0, Math.min(1, (polished.mcc + 0.08) / 0.98))
      };
    }
    refined.sort((a, b) => b.score - a.score);
  }

  const best = refined[0];
  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);

  return {
    best,
    candidates: refined,
    elapsedMs
  };
}
