import { buildImageProjection } from './projections.js';
import { buildWarpedProjection, regionBoxWeight } from './warp.js';
import { buildSilhouetteHypotheses } from './detectProjection.js';

// ---------------------------------------------------------------------------
// Automatic Coastline-to-Border TPS Distortion Engine.
//
// Automatically aligns ANY uploaded world map image to Earth's reference
// coastlines/borders under the user's selected projection & framing (globally)
// or strictly inside a selected Region Box (locally).
//
// Pipeline:
//   1. Extract a clean binary land/ocean silhouette of the uploaded map image
//      (using the detected ocean color or automatic silhouette detection).
//   2. Rasterize Earth's reference land mask and the current warped source
//      land mask into a shared normalized projection grid `(nx, ny)`.
//   3. Select high-information 2D coastline corner anchors via the local
//      structure tensor (eliminating ocean, deep inland, and straight-edge
//      aperture ambiguity).
//   4. Run two-pass coarse-to-fine local patch matching with parabolic
//      sub-pixel peak refinement and spatial-consensus outlier rejection.
//   5. Emit standard editable Thin-Plate Spline control pins (`alignment.pins`
//      or `regionWarp.pins`) and verify measurable fit improvement (MCC + IoU).
// ---------------------------------------------------------------------------

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Build a binary land mask (1 = land, 0 = ocean/background) of the uploaded
 * source image at working resolution (up to `maxDim` px wide/tall).
 * Also excludes outer poster/frame margins when the image border color differs
 * from the detected ocean color (e.g. white margins around a blue-ocean oval map).
 */
function buildSourceLandMask(image, oceanColor = null, maxDim = 720) {
  const { rgba, width: srcW, height: srcH } = image;
  let ocean = oceanColor;

  if (!ocean) {
    const hyps = buildSilhouetteHypotheses(rgba, srcW, srcH);
    if (hyps.length && hyps[0].oceanColor) {
      ocean = hyps[0].oceanColor;
    }
  }

  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));
  const total = w * h;
  const land = new Uint8Array(total);

  if (!ocean) return { land, w, h };

  // Downsample once so outer-frame flood-fill and land classification share pixels.
  const dR = new Uint8Array(total);
  const dG = new Uint8Array(total);
  const dB = new Uint8Array(total);
  const dA = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / h));
    const dstRow = y * w;
    const srcRow = sy * srcW;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / w));
      const off = (srcRow + sx) * 4;
      const idx = dstRow + x;
      dR[idx] = rgba[off];
      dG[idx] = rgba[off + 1];
      dB[idx] = rgba[off + 2];
      dA[idx] = rgba[off + 3];
    }
  }

  // Detect dominant image border color; if it differs from oceanColor, flood-fill
  // the outer margin so poster frames/oval borders are never mistaken for land.
  let bSumR = 0, bSumG = 0, bSumB = 0, bCount = 0;
  const addBorder = (idx) => {
    if (dA[idx] < 96) return;
    bSumR += dR[idx]; bSumG += dG[idx]; bSumB += dB[idx]; bCount++;
  };
  for (let x = 0; x < w; x++) { addBorder(x); addBorder((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { addBorder(y * w); addBorder(y * w + w - 1); }

  const [or, og, ob] = ocean;
  let outerBg = null;
  if (bCount > 0) {
    const br = Math.round(bSumR / bCount);
    const bg = Math.round(bSumG / bCount);
    const bb = Math.round(bSumB / bCount);
    if (colorDistSq(br, bg, bb, or, og, ob) > 40 * 40) {
      const mask = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0, tail = 0;
      const bTolSq = 30 * 30;
      const tryPush = (idx) => {
        if (mask[idx]) return;
        if (dA[idx] >= 96 && colorDistSq(dR[idx], dG[idx], dB[idx], br, bg, bb) > bTolSq) return;
        mask[idx] = 1;
        queue[tail++] = idx;
      };
      for (let x = 0; x < w; x++) { tryPush(x); tryPush((h - 1) * w + x); }
      for (let y = 1; y < h - 1; y++) { tryPush(y * w); tryPush(y * w + w - 1); }
      while (head < tail) {
        const cur = queue[head++];
        const x = cur % w;
        const y = (cur - x) / w;
        if (x > 0) tryPush(cur - 1);
        if (x + 1 < w) tryPush(cur + 1);
        if (y > 0) tryPush(cur - w);
        if (y + 1 < h) tryPush(cur + w);
      }
      if (tail > total * 0.02 && tail < total * 0.85) {
        outerBg = mask;
      }
    }
  }

  const tolSq = 34 * 34;
  for (let i = 0; i < total; i++) {
    if (dA[i] < 96) continue;
    if (outerBg && outerBg[i]) continue;
    if (colorDistSq(dR[i], dG[i], dB[i], or, og, ob) > tolSq) {
      land[i] = 1;
    }
  }
  return { land, w, h };
}

function sampleBinary(mask, w, h, u, v) {
  const ix = Math.floor(u * w);
  const iy = Math.floor(v * h);
  if (ix < 0 || ix >= w || iy < 0 || iy >= h) return 0;
  return mask[iy * w + ix];
}

function sampleEarthLand(earthMask, lng, lat) {
  const col = Math.max(0, Math.min(earthMask.width - 1, Math.floor(((lng + 180) / 360) * earthMask.width)));
  const row = Math.max(0, Math.min(earthMask.height - 1, Math.floor(((90 - lat) / 180) * earthMask.height)));
  return earthMask.land[row * earthMask.width + col] ? 1 : 0;
}

/**
 * Evaluate weighted Matthews Correlation Coefficient + Land IoU between
 * `earthLand` and `srcLand` over `valid` cells.
 */
function scoreLandAlignment(earthLand, srcLand, valid, weights) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) continue;
    const wt = weights ? weights[i] : 1;
    const e = earthLand[i];
    const s = srcLand[i];
    if (e) {
      if (s) tp += wt;
      else fn += wt;
    } else {
      if (s) fp += wt;
      else tn += wt;
    }
  }
  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = denom > 1e-6 ? (tp * tn - fp * fn) / denom : 0;
  const iou = (tp + fp + fn) > 1e-6 ? tp / (tp + fp + fn) : 0;
  return { score: 0.65 * mcc + 0.35 * iou, mcc, iou };
}

/**
 * Compute the minimum eigenvalue of the 2×2 gradient structure tensor of
 * `earthLand` in a window of radius `patchR` around `(cx, cy)`.
 * High values identify crisp 2D coastal corners/peninsulas/bays with zero
 * straight-edge aperture ambiguity.
 */
function coastalCornerStrength(earthLand, valid, W, H, cx, cy, patchR) {
  const x0 = cx - patchR;
  const x1 = cx + patchR;
  const y0 = cy - patchR;
  const y1 = cy + patchR;
  if (x0 < 1 || x1 >= W - 1 || y0 < 1 || y1 >= H - 1) return 0;

  let validCount = 0;
  let landCount = 0;
  let sxx = 0, syy = 0, sxy = 0;
  const total = (2 * patchR + 1) * (2 * patchR + 1);

  for (let y = y0; y <= y1; y++) {
    const row = y * W;
    for (let x = x0; x <= x1; x++) {
      const idx = row + x;
      if (!valid[idx]) continue;
      validCount++;
      const v = earthLand[idx];
      if (v) landCount++;
      const gx = earthLand[idx + 1] - earthLand[idx - 1];
      const gy = earthLand[idx + W] - earthLand[idx - W];
      sxx += gx * gx;
      syy += gy * gy;
      sxy += gx * gy;
    }
  }

  if (validCount < total * 0.72) return 0;
  const frac = landCount / validCount;
  if (frac < 0.10 || frac > 0.90) return 0;

  // Smaller eigenvalue of [[sxx, sxy], [sxy, syy]]
  const tr = sxx + syy;
  const diff = sxx - syy;
  const disc = Math.sqrt(diff * diff + 4 * sxy * sxy);
  const lambdaMin = 0.5 * (tr - disc);
  return lambdaMin / Math.max(1, validCount);
}

/**
 * Score a shifted patch match between `earthLand` centered at `(ax, ay)` and
 * `srcLand` centered at `(ax + dx, ay + dy)`. Uses balanced Dice + MCC so
 * neither all-land nor all-ocean shifts can game the score.
 */
function scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, dx, dy, patchR, step = 1) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (let oy = -patchR; oy <= patchR; oy += step) {
    const ey = ay + oy;
    const sy = ey + dy;
    if (ey < 0 || ey >= H || sy < 0 || sy >= H) continue;
    const eRow = ey * W;
    const sRow = sy * W;
    for (let ox = -patchR; ox <= patchR; ox += step) {
      const ex = ax + ox;
      const sx = ex + dx;
      if (ex < 0 || ex >= W || sx < 0 || sx >= W) continue;
      if (!valid[eRow + ex]) continue;
      const e = earthLand[eRow + ex];
      const s = srcLand[sRow + sx];
      if (e) {
        if (s) tp++;
        else fn++;
      } else {
        if (s) fp++;
        else tn++;
      }
    }
  }

  const total = tp + fp + fn + tn;
  if (total < 16) return -1;
  const srcFrac = (tp + fp) / total;
  if (srcFrac < 0.04 || srcFrac > 0.96) return -1;

  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = denom > 1e-6 ? (tp * tn - fp * fn) / denom : 0;
  const dice = (2 * tp + fp + fn) > 0 ? (2 * tp) / (2 * tp + fp + fn) : 0;
  return 0.65 * mcc + 0.35 * dice;
}

/**
 * Find the best sub-pixel shift `(dx, dy)` in `[-maxShift, +maxShift]` for
 * anchor `(ax, ay)` via coarse-to-fine block matching + parabolic refinement.
 */
function findBestPatchShift(earthLand, srcLand, valid, W, H, ax, ay, patchR, maxShift) {
  const coarseStep = maxShift >= 10 ? 2 : 1;
  const patchStep = patchR >= 10 ? 2 : 1;
  let bestDx = 0;
  let bestDy = 0;
  let bestScore = -2;

  for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
    for (let dx = -maxShift; dx <= maxShift; dx += coarseStep) {
      const sc = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, dx, dy, patchR, patchStep);
      // Slight tie-break preference for smaller displacement when scores are equal.
      const pen = sc - 0.0004 * Math.hypot(dx, dy);
      if (pen > bestScore) {
        bestScore = pen;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Fine integer refinement at full patch resolution around coarse peak.
  let fineDx = bestDx;
  let fineDy = bestDy;
  let fineScore = -2;
  const fineRad = coarseStep > 1 ? 2 : 1;
  for (let dy = Math.max(-maxShift, bestDy - fineRad); dy <= Math.min(maxShift, bestDy + fineRad); dy++) {
    for (let dx = Math.max(-maxShift, bestDx - fineRad); dx <= Math.min(maxShift, bestDx + fineRad); dx++) {
      const sc = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, dx, dy, patchR, 1);
      const pen = sc - 0.0003 * Math.hypot(dx, dy);
      if (pen > fineScore) {
        fineScore = pen;
        fineDx = dx;
        fineDy = dy;
      }
    }
  }

  const centerScore = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, fineDx, fineDy, patchR, 1);
  if (centerScore < 0) return null;

  // Parabolic 1D sub-pixel refinement in X and Y.
  let subDx = fineDx;
  let subDy = fineDy;
  if (fineDx > -maxShift && fineDx < maxShift) {
    const sl = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, fineDx - 1, fineDy, patchR, 1);
    const sr = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, fineDx + 1, fineDy, patchR, 1);
    const denom = 2 * (sl - 2 * centerScore + sr);
    if (denom < -1e-6) {
      subDx += Math.max(-0.5, Math.min(0.5, (sl - sr) / denom));
    }
  }
  if (fineDy > -maxShift && fineDy < maxShift) {
    const su = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, fineDx, fineDy - 1, patchR, 1);
    const sd = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, fineDx, fineDy + 1, patchR, 1);
    const denom = 2 * (su - 2 * centerScore + sd);
    if (denom < -1e-6) {
      subDy += Math.max(-0.5, Math.min(0.5, (su - sd) / denom));
    }
  }

  const zeroScore = scorePatchShift(earthLand, srcLand, valid, W, H, ax, ay, 0, 0, patchR, 1);
  return { dx: subDx, dy: subDy, score: centerScore, zeroScore };
}

/**
 * Select well-distributed coastal corner anchors across `(W × H)` (optionally
 * restricted to an interior rectangle `[x0..x1, y0..y1]`).
 */
function selectCoastalAnchors(earthLand, valid, W, H, cols, rows, patchR, roi = null) {
  const rx0 = roi ? Math.max(patchR + 1, roi.x0) : patchR + 1;
  const rx1 = roi ? Math.min(W - patchR - 2, roi.x1) : W - patchR - 2;
  const ry0 = roi ? Math.max(patchR + 1, roi.y0) : patchR + 1;
  const ry1 = roi ? Math.min(H - patchR - 2, roi.y1) : H - patchR - 2;
  if (rx1 <= rx0 || ry1 <= ry0) return [];

  const cellW = (rx1 - rx0) / cols;
  const cellH = (ry1 - ry0) / rows;
  const anchors = [];
  const stride = Math.max(2, Math.round(Math.min(cellW, cellH) / 6));

  for (let r = 0; r < rows; r++) {
    const cy0 = Math.round(ry0 + r * cellH);
    const cy1 = Math.round(ry0 + (r + 1) * cellH);
    for (let c = 0; c < cols; c++) {
      const cx0 = Math.round(rx0 + c * cellW);
      const cx1 = Math.round(rx0 + (c + 1) * cellW);
      let bestX = -1, bestY = -1, bestStrength = 0.018;
      for (let y = cy0; y <= cy1; y += stride) {
        for (let x = cx0; x <= cx1; x += stride) {
          if (!valid[y * W + x]) continue;
          const st = coastalCornerStrength(earthLand, valid, W, H, x, y, patchR);
          if (st > bestStrength) {
            bestStrength = st;
            bestX = x;
            bestY = y;
          }
        }
      }
      if (bestX >= 0) {
        anchors.push({ x: bestX, y: bestY, strength: bestStrength });
      }
    }
  }
  return anchors;
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Spatial consensus outlier filter: drop anchors whose displacement vector
 * strongly disagrees with their nearby coastal neighbors.
 */
function filterOutlierMatches(matches, neighborRadiusPx, maxDevPx) {
  if (matches.length <= 3) return matches;
  const r2 = neighborRadiusPx * neighborRadiusPx;
  const kept = [];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const ndx = [];
    const ndy = [];
    for (let j = 0; j < matches.length; j++) {
      if (i === j) continue;
      const o = matches[j];
      const d2 = (m.x - o.x) * (m.x - o.x) + (m.y - o.y) * (m.y - o.y);
      if (d2 <= r2) {
        ndx.push(o.dx);
        ndy.push(o.dy);
      }
    }
    if (ndx.length < 2) {
      // Isolated continent/island (e.g. Australia or New Zealand): accept if confident.
      if (m.score >= 0.58) kept.push(m);
      continue;
    }
    const mdx = median(ndx);
    const mdy = median(ndy);
    if (Math.hypot(m.dx - mdx, m.dy - mdy) <= maxDevPx) {
      kept.push(m);
    }
  }
  return kept;
}

/**
 * Thin out matches so TPS control pins remain well-spaced and editable.
 */
function thinMatchesByDistance(matches, minDistPx, maxCount) {
  const sorted = [...matches].sort((a, b) => (b.score * b.strength) - (a.score * a.strength));
  const selected = [];
  const minDistSq = minDistPx * minDistPx;
  for (const m of sorted) {
    if (selected.length >= maxCount) break;
    let tooClose = false;
    for (const s of selected) {
      const dx = m.x - s.x;
      const dy = m.y - s.y;
      if (dx * dx + dy * dy < minDistSq) { tooClose = true; break; }
    }
    if (!tooClose) selected.push(m);
  }
  return selected;
}

/**
 * Automatically compute global Thin-Plate Spline control pins that warp the
 * uploaded map image onto Earth's reference coastlines/borders under the
 * currently selected projection & framing.
 *
 * Returns:
 *   {
 *     pins,          // Ready to assign to alignment.pins
 *     beforeScore,   // 0..1 weighted alignment score before auto-distort
 *     afterScore,    // 0..1 weighted alignment score after auto-distort
 *     beforeIou,
 *     afterIou,
 *     improved,      // boolean
 *     pinCount,
 *     elapsedMs
 *   }
 */
export function autoDistortToBorders(image, alignment, earthMask, options = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const base = buildImageProjection(alignment);
  const srcMask = buildSourceLandMask(image, options.oceanColor || null, 720);

  const aspect = Math.max(1.0, Math.min(2.6, base.extent.width / Math.max(1e-6, base.extent.height)));
  const W = options.gridWidth || 440;
  const H = Math.max(170, Math.min(300, Math.round(W / aspect)));
  const total = W * H;

  const valid = new Uint8Array(total);
  const earthLand = new Uint8Array(total);
  const gridLng = new Float32Array(total);
  const gridLat = new Float32Array(total);
  const weights = new Float32Array(total);

  for (let py = 0; py < H; py++) {
    const ny = (py + 0.5) / H;
    const v = base.crop.y + ny * base.crop.h;
    const rowOff = py * W;
    for (let px = 0; px < W; px++) {
      const nx = (px + 0.5) / W;
      const u = base.crop.x + nx * base.crop.w;
      const ll = base.imageUVToLngLat(u, v);
      if (!ll) continue;
      const [lng, lat] = ll;
      if (lat < Math.max(base.minLat, -62) || lat > Math.min(base.maxLat, 82)) continue;
      const idx = rowOff + px;
      valid[idx] = 1;
      gridLng[idx] = lng;
      gridLat[idx] = lat;
      earthLand[idx] = sampleEarthLand(earthMask, lng, lat);
      const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      weights[idx] = cosLat;
    }
  }

  const renderSrcGrid = (curAlign) => {
    const warped = buildWarpedProjection(curAlign);
    const out = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (!valid[i]) continue;
      const uv = warped.lngLatToSourceUV(gridLng[i], gridLat[i]);
      if (!uv) continue;
      out[i] = sampleBinary(srcMask.land, srcMask.w, srcMask.h, uv[0], uv[1]);
    }
    return { srcLand: out, warped };
  };

  // Evaluate initial alignment (including any existing pins/regionWarps).
  const initialState = renderSrcGrid(alignment);
  const beforeEval = scoreLandAlignment(earthLand, initialState.srcLand, valid, weights);

  // Start Pass 1 from the clean base projection (ignoring stale global pins)
  // so repeated clicks converge cleanly rather than accumulating drift.
  const baseAlign = { ...alignment, pins: [] };
  const baseState = (alignment.pins?.length) ? renderSrcGrid(baseAlign) : initialState;
  const baseEval = (alignment.pins?.length)
    ? scoreLandAlignment(earthLand, baseState.srcLand, valid, weights)
    : beforeEval;

  let bestAlign = beforeEval.score >= baseEval.score ? alignment : baseAlign;
  let bestEval = beforeEval.score >= baseEval.score ? beforeEval : baseEval;
  let bestPins = alignment.pins || [];

  const runPass = (curAlign, curState, cfg) => {
    const anchors = selectCoastalAnchors(earthLand, valid, W, H, cfg.cols, cfg.rows, cfg.patchR);
    const rawMatches = [];
    for (const a of anchors) {
      const m = findBestPatchShift(
        earthLand, curState.srcLand, valid, W, H, a.x, a.y, cfg.patchR, cfg.maxShift
      );
      if (!m || m.score < cfg.minScore) continue;
      rawMatches.push({ ...a, dx: m.dx, dy: m.dy, score: m.score, zeroScore: m.zeroScore });
    }

    const filtered = filterOutlierMatches(rawMatches, cfg.neighborRadius, cfg.maxDev);
    const selected = thinMatchesByDistance(filtered, cfg.minPinDist, cfg.maxPins);
    if (selected.length < 3) return null;

    const pins = [];
    for (let i = 0; i < selected.length; i++) {
      const m = selected[i];
      const idx = m.y * W + m.x;
      const lng = gridLng[idx];
      const lat = gridLat[idx];
      const curUV = curState.warped.lngLatToSourceUV(lng, lat);
      if (!curUV) continue;
      const du = (m.dx / W) * base.crop.w;
      const dv = (m.dy / H) * base.crop.h;
      pins.push({
        id: `auto-${cfg.passTag}-${i}`,
        label: `${Math.round(lat)}°, ${Math.round(lng)}°`,
        targetLngLat: [lng, lat],
        sourceUV: [curUV[0] + du, curUV[1] + dv],
        fromAuto: true
      });
    }
    if (pins.length < 3) return null;

    const nextAlign = {
      ...curAlign,
      pins,
      warpStiffness: cfg.stiffness ?? (alignment.warpStiffness ?? 0.0005)
    };
    const nextState = renderSrcGrid(nextAlign);
    const nextEval = scoreLandAlignment(earthLand, nextState.srcLand, valid, weights);
    return { align: nextAlign, state: nextState, eval: nextEval, pins };
  };

  // Pass 1: Coarse global alignment (absorbs projection mismatches & big shifts).
  const pass1 = runPass(baseAlign, baseState, {
    passTag: 'p1',
    cols: 10,
    rows: 6,
    patchR: Math.max(9, Math.round(W * 0.032)),
    maxShift: Math.max(12, Math.round(W * 0.068)),
    minScore: 0.44,
    neighborRadius: W * 0.28,
    maxDev: Math.max(6, Math.round(W * 0.035)),
    minPinDist: W * 0.085,
    maxPins: 26,
    stiffness: Math.max(0.0012, alignment.warpStiffness ?? 0.0005)
  });

  let pass2InputAlign = baseAlign;
  let pass2InputState = baseState;
  if (pass1 && pass1.eval.score > bestEval.score + 0.002) {
    bestAlign = pass1.align;
    bestEval = pass1.eval;
    bestPins = pass1.pins;
    pass2InputAlign = pass1.align;
    pass2InputState = pass1.state;
  }

  // Pass 2: Fine coastline refinement on top of Pass 1.
  const pass2 = runPass(pass2InputAlign, pass2InputState, {
    passTag: 'p2',
    cols: 12,
    rows: 7,
    patchR: Math.max(7, Math.round(W * 0.022)),
    maxShift: Math.max(6, Math.round(W * 0.026)),
    minScore: 0.50,
    neighborRadius: W * 0.24,
    maxDev: Math.max(4, Math.round(W * 0.018)),
    minPinDist: W * 0.075,
    maxPins: 30,
    stiffness: alignment.warpStiffness ?? 0.0005
  });

  if (pass2 && pass2.eval.score > bestEval.score + 0.001) {
    bestAlign = pass2.align;
    bestEval = pass2.eval;
    bestPins = pass2.pins;
  }

  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  return {
    pins: bestPins,
    warpStiffness: bestAlign.warpStiffness ?? alignment.warpStiffness ?? 0.0005,
    beforeScore: beforeEval.score,
    afterScore: bestEval.score,
    beforeIou: beforeEval.iou,
    afterIou: bestEval.iou,
    improved: bestEval.score > beforeEval.score + 0.0005,
    pinCount: bestPins.length,
    elapsedMs
  };
}

/**
 * Automatically distort ONLY inside a selected Region Box (`regionWarp`),
 * aligning coastlines inside that box to Earth's reference borders while
 * leaving the rest of the world strictly untouched.
 */
export function autoDistortRegionBox(image, alignment, earthMask, regionId, options = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const region = (alignment.regionWarps || []).find((r) => r.id === regionId);
  if (!region?.bounds) {
    return { pins: [], beforeScore: 0, afterScore: 0, improved: false, pinCount: 0, elapsedMs: 0 };
  }

  const base = buildImageProjection(alignment);
  const srcMask = buildSourceLandMask(image, options.oceanColor || null, 960);
  const { nx0, ny0, nx1, ny1 } = region.bounds;
  const bw = Math.max(0.01, nx1 - nx0);
  const bh = Math.max(0.01, ny1 - ny0);

  // Add a 22% search margin around the box so shifted coastlines near edges match cleanly.
  const padFrac = 0.22;
  const gx0 = nx0 - bw * padFrac;
  const gy0 = ny0 - bh * padFrac;
  const gw = bw * (1 + 2 * padFrac);
  const gh = bh * (1 + 2 * padFrac);

  const boxAspect = Math.max(0.5, Math.min(2.2, (bw * base.extent.width) / Math.max(1e-6, bh * base.extent.height)));
  const W = boxAspect >= 1 ? 220 : Math.max(130, Math.round(220 * boxAspect));
  const H = boxAspect >= 1 ? Math.max(130, Math.round(220 / boxAspect)) : 220;
  const total = W * H;

  const valid = new Uint8Array(total);
  const insideBox = new Uint8Array(total);
  const earthLand = new Uint8Array(total);
  const gridLng = new Float32Array(total);
  const gridLat = new Float32Array(total);
  const gridNx = new Float32Array(total);
  const gridNy = new Float32Array(total);

  for (let py = 0; py < H; py++) {
    const ny = gy0 + ((py + 0.5) / H) * gh;
    const v = base.crop.y + ny * base.crop.h;
    const rowOff = py * W;
    for (let px = 0; px < W; px++) {
      const nx = gx0 + ((px + 0.5) / W) * gw;
      const u = base.crop.x + nx * base.crop.w;
      const ll = base.imageUVToLngLat(u, v);
      if (!ll) continue;
      const [lng, lat] = ll;
      if (lat < base.minLat || lat > base.maxLat) continue;
      const idx = rowOff + px;
      valid[idx] = 1;
      gridLng[idx] = lng;
      gridLat[idx] = lat;
      gridNx[idx] = nx;
      gridNy[idx] = ny;
      earthLand[idx] = sampleEarthLand(earthMask, lng, lat);
      if (nx >= nx0 && nx <= nx1 && ny >= ny0 && ny <= ny1) {
        insideBox[idx] = 1;
      }
    }
  }

  const renderLocalSrc = (curAlign) => {
    const warped = buildWarpedProjection(curAlign);
    const out = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (!valid[i]) continue;
      const uv = warped.lngLatToSourceUV(gridLng[i], gridLat[i]);
      if (!uv) continue;
      out[i] = sampleBinary(srcMask.land, srcMask.w, srcMask.h, uv[0], uv[1]);
    }
    return { srcLand: out, warped };
  };

  const withRegionPins = (pins) => ({
    ...alignment,
    regionWarps: (alignment.regionWarps || []).map((r) => (r.id === regionId ? { ...r, pins } : r))
  });

  const beforeState = renderLocalSrc(alignment);
  const beforeEval = scoreLandAlignment(earthLand, beforeState.srcLand, insideBox, null);

  // Start fresh inside this region box (preserving global pins and other region boxes).
  const zeroAlign = withRegionPins([]);
  const zeroState = renderLocalSrc(zeroAlign);
  const zeroEval = scoreLandAlignment(earthLand, zeroState.srcLand, insideBox, null);

  let bestPins = region.pins || [];
  let bestEval = beforeEval.score >= zeroEval.score ? beforeEval : zeroEval;

  // Interior ROI where regionBoxWeight is near 1.0 (16%..84% of box).
  const roi = {
    x0: Math.round(((nx0 + bw * 0.16 - gx0) / gw) * W),
    x1: Math.round(((nx1 - bw * 0.16 - gx0) / gw) * W),
    y0: Math.round(((ny0 + bh * 0.16 - gy0) / gh) * H),
    y1: Math.round(((ny1 - bh * 0.16 - gy0) / gh) * H)
  };

  const runLocalPass = (curState, cfg) => {
    const anchors = selectCoastalAnchors(earthLand, valid, W, H, cfg.cols, cfg.rows, cfg.patchR, roi);
    const rawMatches = [];
    for (const a of anchors) {
      const m = findBestPatchShift(
        earthLand, curState.srcLand, valid, W, H, a.x, a.y, cfg.patchR, cfg.maxShift
      );
      if (!m || m.score < cfg.minScore) continue;
      rawMatches.push({ ...a, dx: m.dx, dy: m.dy, score: m.score });
    }
    const filtered = filterOutlierMatches(rawMatches, cfg.neighborRadius, cfg.maxDev);
    const selected = thinMatchesByDistance(filtered, cfg.minPinDist, cfg.maxPins);
    if (selected.length < 1) return null;

    const pins = [];
    for (let i = 0; i < selected.length; i++) {
      const m = selected[i];
      const idx = m.y * W + m.x;
      const lng = gridLng[idx];
      const lat = gridLat[idx];
      const nx = gridNx[idx];
      const ny = gridNy[idx];
      const w = Math.max(0.35, regionBoxWeight(nx, ny, region.bounds));
      const baseUV = zeroState.warped.lngLatToSourceUV(lng, lat);
      const curUV = curState.warped.lngLatToSourceUV(lng, lat);
      if (!baseUV || !curUV) continue;
      const stepDu = (m.dx / W) * gw * base.crop.w;
      const stepDv = (m.dy / H) * gh * base.crop.h;
      const totalDu = (curUV[0] - baseUV[0]) + stepDu;
      const totalDv = (curUV[1] - baseUV[1]) + stepDv;
      pins.push({
        id: `rpin-auto-${cfg.passTag}-${i}`,
        targetLngLat: [lng, lat],
        du: totalDu / w,
        dv: totalDv / w
      });
    }
    if (!pins.length) return null;

    const nextAlign = withRegionPins(pins);
    const nextState = renderLocalSrc(nextAlign);
    const nextEval = scoreLandAlignment(earthLand, nextState.srcLand, insideBox, null);
    return { align: nextAlign, state: nextState, eval: nextEval, pins };
  };

  const pass1 = runLocalPass(zeroState, {
    passTag: 'p1',
    cols: 4,
    rows: 4,
    patchR: Math.max(8, Math.round(Math.min(W, H) * 0.08)),
    maxShift: Math.max(10, Math.round(Math.min(W, H) * 0.14)),
    minScore: 0.42,
    neighborRadius: Math.min(W, H) * 0.42,
    maxDev: Math.max(6, Math.round(Math.min(W, H) * 0.08)),
    minPinDist: Math.min(W, H) * 0.12,
    maxPins: 14
  });

  let pass2Input = zeroState;
  if (pass1 && pass1.eval.score > bestEval.score + 0.002) {
    bestPins = pass1.pins;
    bestEval = pass1.eval;
    pass2Input = pass1.state;
  }

  const pass2 = runLocalPass(pass2Input, {
    passTag: 'p2',
    cols: 5,
    rows: 5,
    patchR: Math.max(6, Math.round(Math.min(W, H) * 0.06)),
    maxShift: Math.max(5, Math.round(Math.min(W, H) * 0.06)),
    minScore: 0.48,
    neighborRadius: Math.min(W, H) * 0.35,
    maxDev: Math.max(4, Math.round(Math.min(W, H) * 0.045)),
    minPinDist: Math.min(W, H) * 0.10,
    maxPins: 16
  });

  if (pass2 && pass2.eval.score > bestEval.score + 0.001) {
    bestPins = pass2.pins;
    bestEval = pass2.eval;
  }

  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  return {
    pins: bestPins,
    beforeScore: beforeEval.score,
    afterScore: bestEval.score,
    beforeIou: beforeEval.iou,
    afterIou: bestEval.iou,
    improved: bestEval.score > beforeEval.score + 0.002,
    pinCount: bestPins.length,
    elapsedMs
  };
}
