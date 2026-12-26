import { buildWarpedProjection } from './warp.js';
import { wrapLng } from './projections.js';

// ---------------------------------------------------------------------------
// High-precision Source-Space Border-Aware Polity Segmentation & Editor Engine.
//
// Why we segment in full source-image space BEFORE projecting onto Earth:
//   1. Drawn 1px borders (e.g. black lines dividing white/uncolored countries)
//      remain 100% unbroken at native image resolution.
//   2. Ocean pixels AND anti-aliased ocean-to-coastline transition pixels are
//      flood-filled directly from Earth's deep-ocean coordinates, completely
//      eliminating ocean-color bleed (such as teal ocean ringing into dark-teal
//      polities along Antarctica or Hudson Bay).
//   3. Thin text labels and border strokes are cleaned via morphological
//      opening (preserving solid black/white polities), while small chromatic
//      states (Japan, Korea, Netherlands, Belgium, Portugal, Philippines) are
//      kept intact with zero downsampling loss.
//   4. Chromatic empires (red, blue, green, orange, etc.) can group colonies
//      by perceptual CIE Lab color while neutral/white bordered countries
//      (Brazil, Argentina, China, Poland, Canada, etc.) stay cleanly separated!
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

function rgbDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Sample Earth's deep open-ocean coordinates through `warped` to determine the
 * exact unquantized ocean RGB in the source image (avoiding 4-bit quantization
 * drift and working even inside multi-panel infographics).
 */
function sampleExactOceanColor(rgba, srcW, srcH, warped, earthMask, fallbackOcean) {
  const { width: EW, height: EH, land } = earthMask;
  const hist = new Map();
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  // Check if an Earth cell is well inside open ocean (at least 3° from land).
  const pad = Math.max(2, Math.round(EW / 120));
  const stepX = Math.max(1, Math.floor(EW / 90));
  const stepY = Math.max(1, Math.floor(EH / 45));

  for (let ey = pad; ey < EH - pad; ey += stepY) {
    const lat = 90 - ((ey + 0.5) / EH) * 180;
    for (let ex = 0; ex < EW; ex += stepX) {
      if (land[ey * EW + ex]) continue;
      // Ensure 4 neighbors at distance `pad` are also ocean.
      if (land[(ey - pad) * EW + ex] || land[(ey + pad) * EW + ex]) continue;
      if (land[ey * EW + ((ex - pad + EW) % EW)] || land[ey * EW + ((ex + pad) % EW)]) continue;

      const lng = -180 + ((ex + 0.5) / EW) * 360;
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const sx = Math.round(uv[0] * maxX);
      const sy = Math.round(uv[1] * maxY);
      if (sx < 0 || sx > maxX || sy < 0 || sy > maxY) continue;
      const off = (sy * srcW + sx) * 4;
      if (rgba[off + 3] < 96) continue;
      const r = rgba[off], g = rgba[off + 1], b = rgba[off + 2];
      // 5-bit bin (~8 units wide) to absorb JPEG noise cleanly.
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let entry = hist.get(key);
      if (!entry) { entry = { count: 0, r: 0, g: 0, b: 0 }; hist.set(key, entry); }
      entry.count++;
      entry.r += r;
      entry.g += g;
      entry.b += b;
    }
  }

  let best = null;
  for (const e of hist.values()) {
    if (!best || e.count > best.count) best = e;
  }
  if (best && best.count >= 12) {
    return [
      Math.round(best.r / best.count),
      Math.round(best.g / best.count),
      Math.round(best.b / best.count)
    ];
  }
  return fallbackOcean || null;
}

/**
 * Build an exact source-space ocean mask seeded from Earth's ocean points, plus
 * a 1–2px coastline anti-aliasing guard that swallows blended ocean↔border
 * pixels (e.g. JPEG dark-teal halos along shorelines) without touching real
 * interior land polities.
 */
function buildSourceOceanMask(rgba, srcW, srcH, warped, earthMask, oceanColor, excludeOceanColor) {
  const total = srcW * srcH;
  const ocean = new Uint8Array(total);
  if (!oceanColor || !excludeOceanColor) return ocean;

  const [or, og, ob] = oceanColor;
  const tolSq = 30 * 30;
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  const matchesOcean = (idx) => {
    const off = idx * 4;
    if (rgba[off + 3] < 96) return true;
    return rgbDistSq(rgba[off], rgba[off + 1], rgba[off + 2], or, og, ob) <= tolSq;
  };

  // Seed flood-fill from Earth's ocean cells (covers open oceans AND enclosed seas
  // like the Mediterranean, Black Sea, Caspian, Red Sea, Hudson Bay, Great Lakes).
  const { width: EW, height: EH, land } = earthMask;
  const maxX = srcW - 1;
  const maxY = srcH - 1;
  const stepX = Math.max(1, Math.floor(EW / 180));
  const stepY = Math.max(1, Math.floor(EH / 90));

  for (let ey = 0; ey < EH; ey += stepY) {
    const lat = 90 - ((ey + 0.5) / EH) * 180;
    const rowOff = ey * EW;
    for (let ex = 0; ex < EW; ex += stepX) {
      if (land[rowOff + ex]) continue;
      const lng = -180 + ((ex + 0.5) / EW) * 360;
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const sx = Math.round(uv[0] * maxX);
      const sy = Math.round(uv[1] * maxY);
      if (sx < 0 || sx > maxX || sy < 0 || sy > maxY) continue;
      const idx = sy * srcW + sx;
      if (!ocean[idx] && matchesOcean(idx)) {
        ocean[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  // Also seed transparent pixels anywhere in the image.
  for (let i = 0; i < total; i++) {
    if (!ocean[i] && rgba[i * 4 + 3] < 96) {
      ocean[i] = 1;
      queue[tail++] = i;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % srcW;
    const y = (cur - x) / srcW;
    const tryPush = (ni) => {
      if (!ocean[ni] && matchesOcean(ni)) {
        ocean[ni] = 1;
        queue[tail++] = ni;
      }
    };
    if (x > 0) tryPush(cur - 1);
    if (x + 1 < srcW) tryPush(cur + 1);
    if (y > 0) tryPush(cur - srcW);
    if (y + 1 < srcH) tryPush(cur + srcW);
  }

  // Coastline anti-aliasing / JPEG-ringing guard (2 passes):
  // Any pixel directly touching `ocean` whose color lies on the blend segment
  // between `oceanColor` and black OR between `oceanColor` and white is a
  // shoreline anti-alias/JPEG ringing pixel, NOT a real country!
  const oceanNormSq = Math.max(1, or * or + og * og + ob * ob);
  const wdr = 255 - or, wdg = 255 - og, wdb = 255 - ob;
  const oceanToWhiteSq = Math.max(1, wdr * wdr + wdg * wdg + wdb * wdb);
  const oceanIsBrightWhite = or > 230 && og > 230 && ob > 230;

  if (!oceanIsBrightWhite) {
    const extra = new Uint8Array(total);
    for (let pass = 0; pass < 2; pass++) {
      extra.fill(0);
      for (let y = 1; y < srcH - 1; y++) {
        const rowOff = y * srcW;
        for (let x = 1; x < srcW - 1; x++) {
          const idx = rowOff + x;
          if (ocean[idx]) continue;
          if (!ocean[idx - 1] && !ocean[idx + 1] && !ocean[idx - srcW] && !ocean[idx + srcW]) continue;
          const off = idx * 4;
          const r = rgba[off], g = rgba[off + 1], b = rgba[off + 2];
          // Segment [0, oceanColor] (darkened ocean coastline blend)
          const tDark = Math.max(0, Math.min(1.15, (r * or + g * og + b * ob) / oceanNormSq));
          const distDarkSq = rgbDistSq(r, g, b, tDark * or, tDark * og, tDark * ob);
          // Segment [oceanColor, white] (lightened ocean↔white coastline blend, t ∈ [0..0.55])
          const tLight = Math.max(0, Math.min(0.55, ((r - or) * wdr + (g - og) * wdg + (b - ob) * wdb) / oceanToWhiteSq));
          const distLightSq = rgbDistSq(r, g, b, or + tLight * wdr, og + tLight * wdg, ob + tLight * wdb);
          const distToOceanSq = rgbDistSq(r, g, b, or, og, ob);
          if (
            distToOceanSq <= 54 * 54
            || (tDark >= 0.12 && distDarkSq <= 26 * 26)
            || (tLight > 0 && tLight <= 0.52 && distLightSq <= 24 * 24)
          ) {
            extra[idx] = 1;
          }
        }
      }
      for (let i = 0; i < total; i++) if (extra[i]) ocean[i] = 1;
    }
  }

  return ocean;
}

/**
 * Fast separable box-min (erosion) and box-max (dilation) on a binary mask
 * to distinguish thin 1–4px border lines / text letters from massive solid
 * black or white polities in O(W*H) time regardless of radius!
 */
function erodeBinary(mask, w, h, radius) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  // Horizontal pass: count consecutive 1s using sliding sum.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let zeros = 0;
    for (let x = 0; x <= Math.min(w - 1, radius); x++) if (!mask[row + x]) zeros++;
    for (let x = 0; x < w; x++) {
      if (zeros === 0 && x >= radius && x + radius < w) tmp[row + x] = 1;
      const outX = x - radius;
      const inX = x + radius + 1;
      if (outX >= 0 && !mask[row + outX]) zeros--;
      if (inX < w && !mask[row + inX]) zeros++;
    }
  }
  // Vertical pass
  for (let x = 0; x < w; x++) {
    let zeros = 0;
    for (let y = 0; y <= Math.min(h - 1, radius); y++) if (!tmp[y * w + x]) zeros++;
    for (let y = 0; y < h; y++) {
      if (zeros === 0 && y >= radius && y + radius < h) out[y * w + x] = 1;
      const outY = y - radius;
      const inY = y + radius + 1;
      if (outY >= 0 && !tmp[outY * w + x]) zeros--;
      if (inY < h && !tmp[inY * w + x]) zeros++;
    }
  }
  return out;
}

function dilateBinary(mask, w, h, radius) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let ones = 0;
    for (let x = 0; x <= Math.min(w - 1, radius); x++) if (mask[row + x]) ones++;
    for (let x = 0; x < w; x++) {
      if (ones > 0) tmp[row + x] = 1;
      const outX = x - radius;
      const inX = x + radius + 1;
      if (outX >= 0 && mask[row + outX]) ones--;
      if (inX < w && mask[row + inX]) ones++;
    }
  }
  for (let x = 0; x < w; x++) {
    let ones = 0;
    for (let y = 0; y <= Math.min(h - 1, radius); y++) if (tmp[y * w + x]) ones++;
    for (let y = 0; y < h; y++) {
      if (ones > 0) out[y * w + x] = 1;
      const outY = y - radius;
      const inY = y + radius + 1;
      if (outY >= 0 && tmp[outY * w + x]) ones--;
      if (inY < h && tmp[inY * w + x]) ones++;
    }
  }
  return out;
}

/**
 * Detect thin dark border lines, thin text strokes, and thin white internal
 * borders in full source-image resolution while preserving solid black polities
 * AND preserving small white countries/islands.
 */
function buildSourceBarrierMask(rgba, srcW, srcH, srcOcean, cleanTextAndBorders) {
  const total = srcW * srcH;
  const barrier = new Uint8Array(total);
  if (!cleanTextAndBorders) return barrier;

  const darkCand = new Uint8Array(total);
  const whiteCand = new Uint8Array(total);
  let darkCount = 0;
  let whiteCount = 0;

  for (let i = 0; i < total; i++) {
    if (srcOcean[i]) continue;
    const off = i * 4;
    const r = rgba[off], g = rgba[off + 1], b = rgba[off + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Dark border lines or dark text (catches JPEG-compressed dark grey #3a3a3a too).
    if (lum < 92 && sat < 44) {
      darkCand[i] = 1;
      darkCount++;
    } else if (minC > 228 && sat < 22) {
      whiteCand[i] = 1;
      whiteCount++;
    }
  }

  // Dark lines: preserve any massive solid-black polity interior via morphological opening.
  if (darkCount > 0) {
    const erodeR = Math.max(4, Math.min(8, Math.round(srcW / 280)));
    const solidDarkCore = erodeBinary(darkCand, srcW, srcH, erodeR);
    const keepDark = dilateBinary(solidDarkCore, srcW, srcH, erodeR + 2);
    for (let i = 0; i < total; i++) {
      if (darkCand[i] && !keepDark[i]) barrier[i] = 1;
    }
  }

  // Thin white internal borders (e.g. Man in the High Castle / Bring the Jubilee):
  // ONLY mark white pixels that vanish under radius-2 erosion AND are flanked on
  // opposite sides by non-ocean, non-white chromatic land (never touches white countries!).
  if (whiteCount > 0) {
    const solidWhiteCore = erodeBinary(whiteCand, srcW, srcH, 2);
    const keepWhite = dilateBinary(solidWhiteCore, srcW, srcH, 3);
    const isChromaticLand = (idx) => {
      if (srcOcean[idx] || whiteCand[idx] || darkCand[idx]) return false;
      const off = idx * 4;
      return Math.max(rgba[off], rgba[off + 1], rgba[off + 2]) - Math.min(rgba[off], rgba[off + 1], rgba[off + 2]) > 22;
    };
    for (let y = 2; y < srcH - 2; y++) {
      const row = y * srcW;
      for (let x = 2; x < srcW - 2; x++) {
        const idx = row + x;
        if (!whiteCand[idx] || keepWhite[idx]) continue;
        const horiz = (isChromaticLand(idx - 1) || isChromaticLand(idx - 2))
          && (isChromaticLand(idx + 1) || isChromaticLand(idx + 2));
        const vert = (isChromaticLand(idx - srcW) || isChromaticLand(idx - srcW * 2))
          && (isChromaticLand(idx + srcW) || isChromaticLand(idx + srcW * 2));
        if (horiz || vert) barrier[idx] = 1;
      }
    }
  }

  return barrier;
}

/**
 * Segment the source image into border-respecting atomic territory regions in
 * native pixel resolution, then propagate thin border/text pixels cleanly from
 * their touching atomic neighbors without crossing drawn borders or oceans.
 */
function segmentSourceRegions(rgba, srcW, srcH, srcOcean, srcBarrier, colorTolerance) {
  const total = srcW * srcH;
  const regionMap = new Int32Array(total);
  const queue = new Int32Array(total);
  const regions = []; // 1-indexed via regionId = regions.length

  // Per-pixel tolerance for region growing inside a single flat/JPEG territory.
  // Tight enough to separate adjacent borderless polities, forgiving enough for JPEG artifacts.
  const meanTolSq = Math.max(14, Math.min(34, colorTolerance * 1.15)) ** 2;
  const stepTolSq = 28 * 28; // RGB Euclidean step between adjacent pixels

  for (let start = 0; start < total; start++) {
    if (srcOcean[start] || srcBarrier[start] || regionMap[start] !== 0) continue;

    const rId = regions.length + 1;
    let head = 0, tail = 0;
    regionMap[start] = rId;
    queue[tail++] = start;

    const sOff = start * 4;
    let sumR = rgba[sOff], sumG = rgba[sOff + 1], sumB = rgba[sOff + 2];
    let count = 1;
    let meanLab = rgbToLab(sumR, sumG, sumB);

    while (head < tail) {
      const cur = queue[head++];
      const cOff = cur * 4;
      const cr = rgba[cOff], cg = rgba[cOff + 1], cb = rgba[cOff + 2];
      const x = cur % srcW;
      const y = (cur - x) / srcW;

      const tryNeighbor = (ni) => {
        if (srcOcean[ni] || srcBarrier[ni] || regionMap[ni] !== 0) return;
        const nOff = ni * 4;
        const nr = rgba[nOff], ng = rgba[nOff + 1], nb = rgba[nOff + 2];
        // Fast RGB step check first (avoids expensive Lab conversion on obvious matches/mismatches).
        const stepSq = rgbDistSq(cr, cg, cb, nr, ng, nb);
        if (stepSq > stepTolSq) {
          const nLab = rgbToLab(nr, ng, nb);
          if (labDistSq(nLab, meanLab) > meanTolSq) return;
        } else {
          // Verify against running region mean so smooth gradients don't drift across borders.
          const mR = sumR / count, mG = sumG / count, mB = sumB / count;
          if (rgbDistSq(nr, ng, nb, mR, mG, mB) > 36 * 36) {
            const nLab = rgbToLab(nr, ng, nb);
            if (labDistSq(nLab, meanLab) > meanTolSq) return;
          }
        }
        regionMap[ni] = rId;
        queue[tail++] = ni;
        sumR += nr; sumG += ng; sumB += nb;
        count++;
        if ((count & 31) === 0) meanLab = rgbToLab(sumR / count, sumG / count, sumB / count);
      };

      if (x > 0) tryNeighbor(cur - 1);
      if (x + 1 < srcW) tryNeighbor(cur + 1);
      if (y > 0) tryNeighbor(cur - srcW);
      if (y + 1 < srcH) tryNeighbor(cur + srcW);
    }

    const r = sumR / count;
    const g = sumG / count;
    const b = sumB / count;
    const lab = rgbToLab(r, g, b);
    const chroma = Math.hypot(lab[1], lab[2]);
    regions.push({
      id: rId,
      count,
      r,
      g,
      b,
      lab,
      chroma,
      lightness: lab[0],
      // Neutral white / very light uncolored bordered country (e.g. Brazil, China, Poland in difmap1922)
      isNeutralWhite: chroma < 11 && lab[0] > 84
    });
  }

  // Measure interior pixel fraction (pixels whose all 4 neighbors belong to the
  // SAME atomic region). Genuine small countries (Belgium, Netherlands, Portugal,
  // Japan, Taiwan, Cyprus) have real 2D interiors (interiorFraction >= 0.14);
  // 1px JPEG border-transition halos (#58090a, #c7773b, #04124c) are paper-thin
  // ribbons with almost zero interior pixels and get absorbed into their neighbors!
  const interiorCounts = new Int32Array(regions.length + 1);
  for (let y = 1; y < srcH - 1; y++) {
    const rowOff = y * srcW;
    for (let x = 1; x < srcW - 1; x++) {
      const idx = rowOff + x;
      const id = regionMap[idx];
      if (id <= 0) continue;
      if (
        regionMap[idx - 1] === id
        && regionMap[idx + 1] === id
        && regionMap[idx - srcW] === id
        && regionMap[idx + srcW] === id
      ) {
        interiorCounts[id]++;
      }
    }
  }

  const minAtomic = Math.max(6, Math.round((srcW * srcH) / 220000));
  const validRegion = new Uint8Array(regions.length + 1);
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const interiorFrac = interiorCounts[r.id] / Math.max(1, r.count);
    // Keep if large enough AND not a 1px-thin JPEG border ribbon.
    if (r.count >= minAtomic && (interiorFrac >= 0.14 || (r.count >= 80 && interiorFrac >= 0.08))) {
      validRegion[r.id] = 1;
    }
  }

  let head = 0, tail = 0;
  for (let i = 0; i < total; i++) {
    const id = regionMap[i];
    if (id > 0 && validRegion[id]) {
      queue[tail++] = i;
    } else if (!srcOcean[i]) {
      regionMap[i] = 0;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const lbl = regionMap[cur];
    const x = cur % srcW;
    const y = (cur - x) / srcW;
    const spread = (ni) => {
      if (!srcOcean[ni] && regionMap[ni] === 0) {
        regionMap[ni] = lbl;
        queue[tail++] = ni;
      }
    };
    if (x > 0) spread(cur - 1);
    if (x + 1 < srcW) spread(cur + 1);
    if (y > 0) spread(cur - srcW);
    if (y + 1 < srcH) spread(cur + srcW);
  }

  return { regionMap, regions, validRegion };
}

/**
 * Multi-source BFS propagation inside `earthMask.land` so every unassigned
 * land pixel inherits the nearest valid polity ID, with a cross-water fallback
 * for isolated islands whose source pixels were covered by labels or borders.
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

/** Light 1px isolated-speckle removal inside Earth's land mask. */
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
        if (same >= 1) continue;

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
      if (topCountries.length >= 2 && primaryShare < 0.58) {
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
 * map image via source-space border-aware segmentation + high-res Earth
 * projection.
 */
export function extractPolitiesFromMap(image, alignment, earthMask, options = {}) {
  const { width: EW, height: EH, land } = earthMask;
  const { rgba, width: srcW, height: srcH } = image;
  const colorTolerance = Math.max(6, Math.min(48, Number(options.colorTolerance ?? 18) || 18));
  const minAreaPct = Math.max(0.005, Math.min(3, Number(options.minAreaPct ?? 0.02) || 0.02));
  const maxPolities = Math.max(2, Math.min(240, Number(options.maxPolities ?? 140) || 140));
  const splitDisconnected = !!options.splitDisconnected;
  const keepWhiteSeparate = options.keepWhiteSeparate !== false;
  const cleanTextAndBorders = options.cleanTextAndBorders !== false;
  const excludeOceanColor = options.excludeOceanColor !== false;

  const warped = buildWarpedProjection(alignment);

  // 1. Exact ocean color from Earth's deep-ocean coordinates + anti-bleed mask.
  const exactOcean = sampleExactOceanColor(rgba, srcW, srcH, warped, earthMask, options.oceanColor || null);
  const srcOcean = buildSourceOceanMask(rgba, srcW, srcH, warped, earthMask, exactOcean, excludeOceanColor);

  // 2. Source-space border/text barrier detection (preserves 1px borders + solid black/white states).
  const srcBarrier = buildSourceBarrierMask(rgba, srcW, srcH, srcOcean, cleanTextAndBorders);

  // 3. Border-respecting atomic territory segmentation in native image resolution.
  const { regionMap, regions, validRegion } = segmentSourceRegions(
    rgba, srcW, srcH, srcOcean, srcBarrier, colorTolerance
  );

  // 4. Project atomic region IDs onto Earth's high-res land mask so we measure
  //    true spherical Earth area and discard any off-Earth legend/infographic regions!
  const earthTotal = EW * EH;
  const earthAtomic = new Int32Array(earthTotal);
  const atomicEarthCells = new Int32Array(regions.length + 1);
  const maxX = srcW - 1;
  const maxY = srcH - 1;
  let totalLandCells = 0;

  for (let row = 0; row < EH; row++) {
    const lat = 90 - ((row + 0.5) / EH) * 180;
    const rowOff = row * EW;
    for (let col = 0; col < EW; col++) {
      const idx = rowOff + col;
      if (!land[idx]) continue;
      totalLandCells++;
      const lng = -180 + ((col + 0.5) / EW) * 360;
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const sx = Math.round(uv[0] * maxX);
      const sy = Math.round(uv[1] * maxY);
      if (sx < 0 || sx > maxX || sy < 0 || sy > maxY) continue;
      const sIdx = sy * srcW + sx;
      if (srcOcean[sIdx]) continue;
      const rId = regionMap[sIdx];
      if (rId > 0 && validRegion[rId]) {
        earthAtomic[idx] = rId;
        atomicEarthCells[rId]++;
      }
    }
  }

  // Collect atomic regions that actually land on Earth, excluding any stray
  // enclosed bay/lake pockets matching the detected ocean color.
  const oceanLab = exactOcean && excludeOceanColor ? rgbToLab(exactOcean[0], exactOcean[1], exactOcean[2]) : null;
  const oceanIsWhite = exactOcean && exactOcean[0] > 230 && exactOcean[1] > 230 && exactOcean[2] > 230;
  const earthRegions = [];
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const eCells = atomicEarthCells[r.id];
    if (eCells <= 0) continue;
    if (oceanLab && !oceanIsWhite && labDistSq(r.lab, oceanLab) <= 18 * 18) continue;
    earthRegions.push({ ...r, earthCells: eCells });
  }
  earthRegions.sort((a, b) => b.earthCells - a.earthCells);

  // 5. Smart Polity Grouping:
  //    - Chromatic atomic regions group by perceptual Lab color (unless splitDisconnected).
  //    - Neutral white bordered countries stay SEPARATE by default (when multiple distinct
  //      neutral white countries exist), so Brazil/Argentina/Poland/China/Canada never merge!
  const neutralEarthRegions = earthRegions.filter((r) => r.isNeutralWhite && r.earthCells >= Math.max(6, Math.round(totalLandCells * 0.00025)));
  const shouldKeepWhiteSeparate = keepWhiteSeparate && neutralEarthRegions.length >= 2;

  const tolSq = colorTolerance * colorTolerance;
  const minEarthCells = Math.max(4, Math.round((totalLandCells * minAreaPct) / 100));
  const minWhiteCells = Math.max(minEarthCells * 2, Math.round((totalLandCells * Math.max(minAreaPct, 0.05)) / 100));

  const clusters = []; // { id, r, g, b, lab, earthCells, isNeutralWhite, members: [atomicId] }
  const atomicToPolity = new Int16Array(regions.length + 1);

  for (const reg of earthRegions) {
    // Separate neutral white bordered countries individually (skipping tiny white Arctic islets
    // below minWhiteCells so they absorb naturally into Canada/Antarctica/etc.).
    if (splitDisconnected || (shouldKeepWhiteSeparate && reg.isNeutralWhite)) {
      const thresh = reg.isNeutralWhite && !splitDisconnected ? minWhiteCells : minEarthCells;
      if (reg.earthCells < thresh) continue;
      clusters.push({
        r: reg.r,
        g: reg.g,
        b: reg.b,
        lab: reg.lab,
        earthCells: reg.earthCells,
        isNeutralWhite: reg.isNeutralWhite,
        members: [reg.id]
      });
      continue;
    }

    // Group chromatic empires/states by CIE Lab color distance.
    let bestCluster = null;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (shouldKeepWhiteSeparate && c.isNeutralWhite) continue;
      const d = labDistSq(reg.lab, c.lab);
      if (d < bestDist) { bestDist = d; bestCluster = c; }
    }
    if (bestCluster && bestDist <= tolSq) {
      const nextCells = bestCluster.earthCells + reg.earthCells;
      bestCluster.r = (bestCluster.r * bestCluster.earthCells + reg.r * reg.earthCells) / nextCells;
      bestCluster.g = (bestCluster.g * bestCluster.earthCells + reg.g * reg.earthCells) / nextCells;
      bestCluster.b = (bestCluster.b * bestCluster.earthCells + reg.b * reg.earthCells) / nextCells;
      bestCluster.earthCells = nextCells;
      bestCluster.lab = rgbToLab(bestCluster.r, bestCluster.g, bestCluster.b);
      bestCluster.members.push(reg.id);
    } else {
      clusters.push({
        r: reg.r,
        g: reg.g,
        b: reg.b,
        lab: reg.lab,
        earthCells: reg.earthCells,
        isNeutralWhite: reg.isNeutralWhite,
        members: [reg.id]
      });
    }
  }

  clusters.sort((a, b) => b.earthCells - a.earthCells);
  let kept = clusters.filter((c) => c.earthCells >= minEarthCells).slice(0, maxPolities);
  if (!kept.length && clusters.length) kept = [clusters[0]];

  for (let k = 0; k < kept.length; k++) {
    const pid = k + 1;
    for (const atomicId of kept[k].members) atomicToPolity[atomicId] = pid;
  }

  // Fallback if any small chromatic atomic region belongs to a kept chromatic cluster
  // (e.g. a small island colony like Hong Kong, Gibraltar, or Okinawa).
  if (!splitDisconnected) {
    const assignTolSq = (colorTolerance * 1.35) ** 2;
    for (const reg of earthRegions) {
      if (atomicToPolity[reg.id] !== 0) continue;
      if (shouldKeepWhiteSeparate && reg.isNeutralWhite) continue;
      let bestPid = 0, bestD = Infinity;
      for (let k = 0; k < kept.length; k++) {
        if (shouldKeepWhiteSeparate && kept[k].isNeutralWhite) continue;
        const d = labDistSq(reg.lab, kept[k].lab);
        if (d < bestD) { bestD = d; bestPid = k + 1; }
      }
      if (bestPid > 0 && bestD <= assignTolSq) atomicToPolity[reg.id] = bestPid;
    }
  }

  // 6. Write final Earth label grid and cleanly fill shoreline gaps & tiny specks.
  const labels = new Int16Array(earthTotal);
  for (let i = 0; i < earthTotal; i++) {
    const aId = earthAtomic[i];
    if (aId > 0) labels[i] = atomicToPolity[aId];
  }

  propagateUnassignedLand(labels, earthMask);
  despeckleLabels(labels, earthMask, 1);

  const polities = kept.map((c, idx) => ({
    id: idx + 1,
    key: `polity_${idx + 1}`,
    code: `P${String(idx + 1).padStart(2, '0')}`,
    name: '',
    autoNamed: true,
    color: rgbToHex(c.r, c.g, c.b),
    notes: ''
  }));

  const doc = {
    width: EW,
    height: EH,
    labels,
    polities,
    nextId: polities.length + 1
  };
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
  const rLat = Math.max(0.3, radiusDeg);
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
