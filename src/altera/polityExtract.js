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
function buildSourceBarrierMask(rgba, srcW, srcH, srcOcean, cleanTextAndBorders, options = {}) {
  const total = srcW * srcH;
  const barrier = new Uint8Array(total);
  if (!cleanTextAndBorders) return barrier;

  const darkBorderLum = Math.max(15, Math.min(130, Number(options.darkBorderLum ?? 62) || 62));
  const darkBorderSat = Math.max(16, Math.min(48, Math.round(darkBorderLum * 0.45)));
  const maxWidthOpt = Number(options.borderMaxWidth);
  const erodeR = Number.isFinite(maxWidthOpt) && maxWidthOpt > 0
    ? Math.max(1, Math.min(8, Math.round(maxWidthOpt)))
    : Math.max(2, Math.min(4, Math.round(srcW / 550)));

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
    // True dark/black drawn border lines or dark text (catches JPEG-compressed
    // charcoal #3a3a3a while preserving dark/muted polities like feldgrau Germany,
    // dark teal Alaska, forest-green Siberia, or dark maroon Argentina).
    if (lum < darkBorderLum && sat < darkBorderSat) {
      darkCand[i] = 1;
      darkCount++;
    } else if (minC > 228 && sat < 22) {
      whiteCand[i] = 1;
      whiteCount++;
    }
  }

  // Dark lines: preserve solid dark polities via morphological opening while
  // stripping 1–4px drawn border strokes and text letters.
  if (darkCount > 0) {
    const solidDarkCore = erodeBinary(darkCand, srcW, srcH, erodeR);
    const keepDark = dilateBinary(solidDarkCore, srcW, srcH, erodeR + 1);
    for (let i = 0; i < total; i++) {
      if (darkCand[i] && !keepDark[i]) barrier[i] = 1;
    }
  }

  // Thin white internal borders (e.g. Man in the High Castle / Bring the Jubilee):
  // ONLY mark 1px white lines that sit DIRECTLY between two chromatic land pixels
  // with NO dark border pixels adjacent (never erases thin white countries or
  // corridors like Afghanistan's Wakhan Corridor!).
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
        // If touching a dark drawn border line, this white pixel is inside a dark-bordered
        // thin strip/corridor (e.g. Wakhan Corridor), NOT a white border line!
        if (darkCand[idx - 1] || darkCand[idx + 1] || darkCand[idx - srcW] || darkCand[idx + srcW]) continue;
        const horiz = isChromaticLand(idx - 1) && isChromaticLand(idx + 1);
        const vert = isChromaticLand(idx - srcW) && isChromaticLand(idx + srcW);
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
function segmentSourceRegions(rgba, srcW, srcH, srcOcean, srcBarrier, colorTolerance, borderBarrierRatio = 0.45) {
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

  // Measure interior pixel fraction AND accumulate pure interior RGB (zero
  // border-darkening contamination!). Narrow islands/peninsulas like Philippines,
  // Japan, Portugal, Belgium, Belize, Jamaica, and Netherlands report exact fill RGB.
  const nReg = regions.length + 1;
  const interiorCounts = new Int32Array(nReg);
  const intSumR = new Float64Array(nReg);
  const intSumG = new Float64Array(nReg);
  const intSumB = new Float64Array(nReg);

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
        const off = idx * 4;
        intSumR[id] += rgba[off];
        intSumG[id] += rgba[off + 1];
        intSumB[id] += rgba[off + 2];
      }
    }
  }

  const minAtomic = Math.max(5, Math.round((srcW * srcH) / 380000));
  const validRegion = new Uint8Array(nReg);
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const intC = interiorCounts[r.id];
    const interiorFrac = intC / Math.max(1, r.count);
    r.interiorFrac = interiorFrac;
    // Preserve thin pure-white land corridors (1-2px wide strips like Afghanistan's
    // Wakhan Corridor or narrow white panhandles) while strictly rejecting 1px dark
    // border/coastline anti-aliasing halos (interiorFrac === 0).
    const isThinWhiteStrip = r.count >= 5 && r.isNeutralWhite && r.lightness > 87;
    if (
      (r.count >= minAtomic && (interiorFrac >= 0.14 || (r.count >= 80 && interiorFrac >= 0.08)))
      || isThinWhiteStrip
    ) {
      validRegion[r.id] = 1;
      // Upgrade region's color to its uncorrupted pure interior mean!
      if (intC >= 2) {
        r.r = intSumR[r.id] / intC;
        r.g = intSumG[r.id] / intC;
        r.b = intSumB[r.id] / intC;
        r.lab = rgbToLab(r.r, r.g, r.b);
        r.chroma = Math.hypot(r.lab[1], r.lab[2]);
        r.lightness = r.lab[0];
        r.isNeutralWhite = r.chroma < 11 && r.lab[0] > 84;
      }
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

  // Spread atomic regions into thin border/text barriers without crossing ocean.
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

  // Record pairs of atomic regions that share a TRUE drawn national border
  // (backed by strong barrier pixels, NOT faint/lighter/tinted 1px internal
  // province borders or pinched narrow-strait coastlines). Scaling `nearOceanR`
  // and `minBorderPx` with image resolution keeps real black-bordered countries
  // (e.g. Sweden vs Norway, Nejd vs Hejaz) distinct while unifying provinces
  // inside a country AND unifying ocean-separated archipelagos!
  const nearOceanR = Math.max(2, Math.min(7, Math.round(srcW / 360)));
  const nearOcean = dilateBinary(srcOcean, srcW, srcH, nearOceanR);
  const landBorderCounts = new Map();
  const strongBarrierCounts = new Map();
  const hasBarrierAt = (i, j) => (
    srcBarrier[i] || srcBarrier[j]
    || (i >= srcW && srcBarrier[i - srcW]) || (i + srcW < total && srcBarrier[i + srcW])
    || (i > 0 && srcBarrier[i - 1]) || (i + 1 < total && srcBarrier[i + 1])
  );
  for (let y = 0; y < srcH - 1; y++) {
    const rowOff = y * srcW;
    for (let x = 0; x < srcW - 1; x++) {
      const idx = rowOff + x;
      if (nearOcean[idx]) continue;
      const a = regionMap[idx];
      if (a <= 0) continue;
      const right = regionMap[idx + 1];
      if (right > 0 && right !== a && !nearOcean[idx + 1]) {
        const k = a < right ? `${a}:${right}` : `${right}:${a}`;
        landBorderCounts.set(k, (landBorderCounts.get(k) || 0) + 1);
        if (hasBarrierAt(idx, idx + 1)) {
          strongBarrierCounts.set(k, (strongBarrierCounts.get(k) || 0) + 1);
        }
      }
      const down = regionMap[idx + srcW];
      if (down > 0 && down !== a && !nearOcean[idx + srcW]) {
        const k = a < down ? `${a}:${down}` : `${down}:${a}`;
        landBorderCounts.set(k, (landBorderCounts.get(k) || 0) + 1);
        if (hasBarrierAt(idx, idx + srcW)) {
          strongBarrierCounts.set(k, (strongBarrierCounts.get(k) || 0) + 1);
        }
      }
    }
  }
  const minBorderPx = Math.max(3, Math.round(srcW / 180));
  const minBarrierFrac = Math.max(0, Math.min(0.95, Number(borderBarrierRatio ?? 0.45)));
  const landBorderPairs = new Set();
  for (const [k, cnt] of landBorderCounts.entries()) {
    if (cnt < minBorderPx) continue;
    if (minBarrierFrac <= 0) {
      landBorderPairs.add(k);
      continue;
    }
    const strong = strongBarrierCounts.get(k) || 0;
    // Require a genuine drawn barrier (black/white national border) along at
    // least `minBarrierFrac` of the shared edge so faint/tinted 1px province
    // lines never trigger false same-color country separation.
    if (strong >= minBorderPx && strong >= cnt * minBarrierFrac) {
      landBorderPairs.add(k);
    }
  }

  return { regionMap, regions, validRegion, landBorderPairs };
}

// Cached connected landmass component IDs per earthMask instance so ocean-separated
// archipelagos (Baffin + Canada, Svalbard + Norway, South + North NZ) can unify
// cleanly while inland bordered states on the same continent (e.g. Jabal Shammar
// and Asir inside modern Saudi Arabia) never falsely merge.
const maskLandCompCache = new WeakMap();

function getLandComponents(earthMask) {
  const cached = maskLandCompCache.get(earthMask);
  if (cached) return cached;

  const { width: W, height: H, land } = earthMask;
  const total = W * H;
  const comp = new Int32Array(total);
  const queue = new Int32Array(total);
  let nextComp = 1;

  for (let start = 0; start < total; start++) {
    if (!land[start] || comp[start] !== 0) continue;
    const cid = nextComp++;
    let head = 0, tail = 0;
    comp[start] = cid;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % W;
      const y = (cur - x) / W;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const visit = (ni) => {
        if (land[ni] && comp[ni] === 0) {
          comp[ni] = cid;
          queue[tail++] = ni;
        }
      };
      visit(y * W + xl);
      visit(y * W + xr);
      if (y > 0) visit(cur - W);
      if (y + 1 < H) visit(cur + W);
    }
  }

  maskLandCompCache.set(earthMask, comp);
  return comp;
}

/**
 * Multi-source BFS propagation inside `earthMask.land` so unassigned land
 * pixels inherit the nearest valid polity ID.
 * - First propagates within the SAME Natural Earth country (so partially cut-off
 *   countries like northern Greenland, Arctic Canada, or Arctic Russia inherit
 *   100% from their own colored territory before cross-border/water fallback).
 * - Optional `options.minRow` / `options.maxRow` restrict propagation to a
 *   latitude band (used when `fillCutoffPoles` is false to leave cut-off poles
 *   visibly unassigned).
 */
export function propagateUnassignedLand(labels, earthMask, options = {}) {
  const { width: W, height: H, land, countryIndex } = earthMask;
  const total = W * H;
  const minRow = Math.max(0, options.minRow ?? 0);
  const maxRow = Math.min(H - 1, options.maxRow ?? (H - 1));
  const rowAllowed = (y) => y >= minRow && y <= maxRow;
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  // Pass 1: Same-country propagation (even across coastal straits within the same
  // Natural Earth country, e.g. mainland Canada -> Arctic islands, southern -> northern Greenland).
  if (countryIndex && options.sameCountryFirst !== false) {
    const nCountries = earthMask.names?.length || 0;
    const countryDom = new Int16Array(nCountries);
    if (nCountries > 0) {
      const votes = Array.from({ length: nCountries }, () => new Map());
      for (let i = 0; i < total; i++) {
        const c = countryIndex[i];
        const pid = labels[i];
        if (c >= 0 && c < nCountries && pid > 0) {
          const m = votes[c];
          m.set(pid, (m.get(pid) || 0) + 1);
        }
      }
      for (let c = 0; c < nCountries; c++) {
        let bestPid = 0, bestCnt = 0;
        for (const [pid, cnt] of votes[c].entries()) {
          if (cnt > bestCnt) { bestCnt = cnt; bestPid = pid; }
        }
        countryDom[c] = bestPid;
      }
    }

    // First grow contiguously inside each country.
    for (let i = 0; i < total; i++) {
      if (land[i] && labels[i] > 0 && countryIndex[i] >= 0) queue[tail++] = i;
    }
    while (head < tail) {
      const cur = queue[head++];
      const lbl = labels[cur];
      const c = countryIndex[cur];
      const x = cur % W;
      const y = (cur - x) / W;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const visitSame = (ni, ny) => {
        if (rowAllowed(ny) && land[ni] && labels[ni] === 0 && countryIndex[ni] === c) {
          labels[ni] = lbl;
          queue[tail++] = ni;
        }
      };
      visitSame(y * W + xl, y);
      visitSame(y * W + xr, y);
      if (y > 0) visitSame(cur - W, y - 1);
      if (y + 1 < H) visitSame(cur + W, y + 1);
    }

    // Then fill remaining unassigned archipelago islands of any partially colored country.
    if (nCountries > 0) {
      for (let y = minRow; y <= maxRow; y++) {
        const rowOff = y * W;
        for (let x = 0; x < W; x++) {
          const i = rowOff + x;
          if (land[i] && labels[i] === 0) {
            const c = countryIndex[i];
            if (c >= 0 && countryDom[c] > 0) labels[i] = countryDom[c];
          }
        }
      }
    }
  }

  // Pass 2: Contiguous land-only BFS across any remaining unassigned land in [minRow..maxRow].
  head = 0;
  tail = 0;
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

    const visit = (ni, ny) => {
      if (rowAllowed(ny) && land[ni] && labels[ni] === 0) {
        labels[ni] = lbl;
        queue[tail++] = ni;
      }
    };
    visit(y * W + xl, y);
    visit(y * W + xr, y);
    if (y > 0) visit(cur - W, y - 1);
    if (y + 1 < H) visit(cur + W, y + 1);
  }

  let remaining = 0;
  for (let y = minRow; y <= maxRow; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const i = rowOff + x;
      if (land[i] && labels[i] === 0) { remaining++; break; }
    }
    if (remaining) break;
  }
  if (!remaining) return;

  // Pass 3: Cross-water nearest colored land fallback for isolated islands / Antarctica.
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
  for (let y = minRow; y <= maxRow; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const i = rowOff + x;
      if (land[i] && labels[i] === 0) labels[i] = nearest[i];
    }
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

// Cached inter-country land border distance map per earthMask instance.
// Note: land-ocean coastlines are NOT counted as inter-country borders, so
// narrow coastal peninsulas/islands remain interior while inter-country border
// rims are identified cleanly.
const maskBorderRimCache = new WeakMap();

function getCountryBorderRim(earthMask) {
  const cached = maskBorderRimCache.get(earthMask);
  if (cached) return cached;

  const { width: W, height: H, countryIndex } = earthMask;
  const total = W * H;
  const rimDist = Math.max(2, Math.min(3, Math.round(W / 900)));
  const dist = new Uint8Array(total);
  dist.fill(rimDist + 1);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  for (let y = 0; y < H; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const idx = rowOff + x;
      const c = countryIndex[idx];
      if (c < 0) continue;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const cL = countryIndex[rowOff + xl];
      const cR = countryIndex[rowOff + xr];
      const cU = y > 0 ? countryIndex[idx - W] : -1;
      const cD = y + 1 < H ? countryIndex[idx + W] : -1;
      if (
        (cL >= 0 && cL !== c)
        || (cR >= 0 && cR !== c)
        || (cU >= 0 && cU !== c)
        || (cD >= 0 && cD !== c)
      ) {
        dist[idx] = 0;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const nd = dist[cur] + 1;
    if (nd > rimDist) continue;
    const c = countryIndex[cur];
    const x = cur % W;
    const y = (cur - x) / W;
    const xl = x === 0 ? W - 1 : x - 1;
    const xr = x === W - 1 ? 0 : x + 1;
    const visit = (ni) => {
      if (countryIndex[ni] === c && dist[ni] > nd) {
        dist[ni] = nd;
        queue[tail++] = ni;
      }
    };
    visit(y * W + xl);
    visit(y * W + xr);
    if (y > 0) visit(cur - W);
    if (y + 1 < H) visit(cur + W);
  }

  const res = { dist, rimDist };
  maskBorderRimCache.set(earthMask, res);
  return res;
}

// Cached connected-part IDs per (countryIndex) component so exclaves and
// overseas territories (e.g. Kaliningrad vs mainland Russia, Alaska vs Lower 48,
// French Guiana / Corsica vs metropolitan France, Cabinda vs Angola) snap
// independently to their own mapped polity rather than being hijacked by their
// distant mainland!
const maskCountryPartsCache = new WeakMap();

function getCountryParts(earthMask) {
  if (earthMask?.partIndex && earthMask.numParts > 0) {
    return { partIndex: earthMask.partIndex, numParts: earthMask.numParts };
  }
  const cached = maskCountryPartsCache.get(earthMask);
  if (cached) return cached;

  const { width: W, height: H, countryIndex } = earthMask;
  const total = W * H;
  const partIndex = new Int32Array(total);
  partIndex.fill(-1);
  const queue = new Int32Array(total);
  let numParts = 0;

  for (let start = 0; start < total; start++) {
    const c = countryIndex[start];
    if (c < 0 || partIndex[start] >= 0) continue;
    const pid = numParts++;
    let head = 0, tail = 0;
    partIndex[start] = pid;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % W;
      const y = (cur - x) / W;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const visit = (ni) => {
        if (countryIndex[ni] === c && partIndex[ni] < 0) {
          partIndex[ni] = pid;
          queue[tail++] = ni;
        }
      };
      visit(y * W + xl);
      visit(y * W + xr);
      if (y > 0) {
        const up = (y - 1) * W;
        visit(up + x);
        visit(up + xl);
        visit(up + xr);
      }
      if (y + 1 < H) {
        const dn = (y + 1) * W;
        visit(dn + x);
        visit(dn + xl);
        visit(dn + xr);
      }
    }
  }

  const res = { partIndex, numParts };
  maskCountryPartsCache.set(earthMask, res);
  return res;
}

/**
 * Snap inter-country border-rim alignment jitter to Natural Earth boundaries,
 * evaluated per connected country part so exclaves (like Kaliningrad, Alaska,
 * or French Guiana) never get overwritten by a distant mainland polity:
 * - If a country part is overwhelmingly one polity with NO secondary polity
 *   holding deep interior territory (e.g. Afghanistan + Wakhan Corridor, Iran,
 *   Spain, Nepal, Kaliningrad), snap the entire part cleanly to that polity.
 * - If a country part is genuinely split (e.g. Canada + Newfoundland/Labrador,
 *   1922 Poland + East Prussia, or alternate-history continental splits), leave
 *   its internal border completely intact and only erase thin <1.5% rim-bleed
 *   slivers from unrelated third neighbors.
 */
function snapNaturalEarthBorders(labels, earthMask, propagateOpts = undefined) {
  const { width: W, height: H, names } = earthMask;
  if (!names.length) return;

  const { dist, rimDist } = getCountryBorderRim(earthMask);
  const { partIndex, numParts } = getCountryParts(earthMask);
  if (!numParts) return;
  const total = W * H;

  const totalCells = new Int32Array(numParts);
  const totalDeep = new Int32Array(numParts);
  const partPolities = Array.from({ length: numParts }, () => new Map());
  const partDeep = Array.from({ length: numParts }, () => new Map());

  for (let i = 0; i < total; i++) {
    const p = partIndex[i];
    if (p < 0) continue;
    const pid = labels[i];
    if (pid <= 0) continue;
    totalCells[p]++;
    const pmap = partPolities[p];
    pmap.set(pid, (pmap.get(pid) || 0) + 1);
    if (dist[i] > rimDist) {
      totalDeep[p]++;
      const dmap = partDeep[p];
      dmap.set(pid, (dmap.get(pid) || 0) + 1);
    }
  }

  const snapWholeTo = new Int16Array(numParts);
  const rimNoiseByPart = Array.from({ length: numParts }, () => null);

  for (let p = 0; p < numParts; p++) {
    const tot = totalCells[p];
    if (tot <= 0) continue;
    const pmap = partPolities[p];
    if (pmap.size <= 1) continue;

    let domPid = 0, domCnt = 0;
    for (const [pid, cnt] of pmap.entries()) {
      if (cnt > domCnt) { domCnt = cnt; domPid = pid; }
    }
    const domShare = domCnt / tot;
    const dmap = partDeep[p];
    const isNarrowPart = totalDeep[p] < tot * 0.25;
    const minRealDeep = Math.max(6, Math.round(tot * 0.0018));

    let hasRealSecondary = false;
    for (const [pid, cnt] of pmap.entries()) {
      if (pid === domPid) continue;
      const dc = dmap.get(pid) || 0;
      if (isNarrowPart ? (cnt >= Math.max(8, tot * 0.18)) : (dc >= minRealDeep)) {
        hasRealSecondary = true;
        break;
      }
    }

    if (domShare >= 0.76 && !hasRealSecondary) {
      snapWholeTo[p] = domPid;
    } else if (!isNarrowPart) {
      // Split country part: remove rim-only spillover (zero deep interior cells)
      // from unrelated neighbors, including narrow border corridors like Wakhan.
      const noise = new Set();
      for (const [pid, cnt] of pmap.entries()) {
        if (pid === domPid) continue;
        if ((dmap.get(pid) || 0) === 0 && cnt < Math.max(30, tot * 0.08)) {
          noise.add(pid);
        }
      }
      if (noise.size > 0) rimNoiseByPart[p] = noise;
    }
  }

  // Apply whole-part snaps and clear rim-only slivers inside split parts.
  let clearedAny = false;
  for (let i = 0; i < total; i++) {
    const p = partIndex[i];
    if (p < 0) continue;
    if (labels[i] <= 0) continue;
    const target = snapWholeTo[p];
    if (target > 0) {
      labels[i] = target;
    } else {
      const noise = rimNoiseByPart[p];
      if (noise && noise.has(labels[i])) {
        labels[i] = 0;
        clearedAny = true;
      }
    }
  }

  // Fill cleared rim-sliver cells strictly from same-part neighbors.
  if (clearedAny) {
    const queue = new Int32Array(total);
    let head = 0, tail = 0;
    for (let i = 0; i < total; i++) {
      const p = partIndex[i];
      if (p >= 0 && rimNoiseByPart[p] && labels[i] > 0) {
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const cur = queue[head++];
      const p = partIndex[cur];
      const lbl = labels[cur];
      const x = cur % W;
      const y = (cur - x) / W;
      const xl = x === 0 ? W - 1 : x - 1;
      const xr = x === W - 1 ? 0 : x + 1;
      const visit = (ni) => {
        if (partIndex[ni] === p && labels[ni] === 0) {
          labels[ni] = lbl;
          queue[tail++] = ni;
        }
      };
      visit(y * W + xl);
      visit(y * W + xr);
      if (y > 0) visit(cur - W);
      if (y + 1 < H) visit(cur + W);
    }
    propagateUnassignedLand(labels, earthMask, propagateOpts);
  }
}

// Cached reference country areas & centroids per earthMask instance.
const maskCountryStatsCache = new WeakMap();

function getEarthCountryStats(earthMask) {
  const cached = maskCountryStatsCache.get(earthMask);
  if (cached) return cached;

  const { width: W, height: H, countryIndex, names } = earthMask;
  const n = names.length;
  const EARTH_R = 6371.0088;
  const dLngRad = (2 * Math.PI) / W;
  const dLatRad = Math.PI / H;

  const areaKm2 = new Float64Array(n);
  const sumCos = new Float64Array(n);
  const sumSin = new Float64Array(n);
  const sumLat = new Float64Array(n);
  const weightSum = new Float64Array(n);

  for (let y = 0; y < H; y++) {
    const lat = 90 - ((y + 0.5) / H) * 180;
    const cellArea = EARTH_R * EARTH_R * Math.cos((lat * Math.PI) / 180) * dLngRad * dLatRad;
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const cIdx = countryIndex[rowOff + x];
      if (cIdx < 0) continue;
      areaKm2[cIdx] += cellArea;
      const lngRad = ((-180 + ((x + 0.5) / W) * 360) * Math.PI) / 180;
      sumCos[cIdx] += Math.cos(lngRad) * cellArea;
      sumSin[cIdx] += Math.sin(lngRad) * cellArea;
      sumLat[cIdx] += lat * cellArea;
      weightSum[cIdx] += cellArea;
    }
  }

  const centroid = Array.from({ length: n }, (_, i) => (
    weightSum[i] > 0
      ? [(Math.atan2(sumSin[i], sumCos[i]) * 180) / Math.PI, sumLat[i] / weightSum[i]]
      : [0, 0]
  ));

  const res = { areaKm2, centroid };
  maskCountryStatsCache.set(earthMask, res);
  return res;
}

// Sovereign metropoles that lead multi-continental colonial/imperial names when
// held substantially (>= 55% coverage) alongside overseas territories.
const METROPOLE_PRIORITY = new Map([
  ['United Kingdom', 1],
  ['France', 2],
  ['Spain', 3],
  ['Portugal', 4],
  ['Netherlands', 5],
  ['Belgium', 6],
  ['Italy', 7],
  ['Germany', 8],
  ['Japan', 9],
  ['United States of America', 10],
  ['Russia', 11],
  ['Turkey', 12],
  ['Denmark', 13],
  ['Austria', 14],
  ['Sweden', 15],
  ['China', 16]
]);

function directionalLabel(baseName, polityCentroid, countryCentroid) {
  const dLng = wrapLng(polityCentroid[0] - countryCentroid[0]);
  const dLat = polityCentroid[1] - countryCentroid[1];
  const dist = Math.hypot(dLng, dLat);
  if (dist < 1.2) return `Central ${baseName}`;
  if (Math.abs(dLat) >= Math.abs(dLng) * 1.15) {
    return dLat > 0 ? `Northern ${baseName}` : `Southern ${baseName}`;
  }
  return dLng > 0 ? `Eastern ${baseName}` : `Western ${baseName}`;
}

/**
 * Compute per-polity pixel counts, spherical area (km²), centroid, full
 * territory breakdown, and intelligent geographic identification/auto-naming.
 */
export function computePolityStats(labels, polities, earthMask) {
  const { width: W, height: H, countryIndex, names } = earthMask;
  const countryStats = getEarthCountryStats(earthMask);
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

  // First pass: identify each polity's geographic composition and base name.
  const analysis = new Map();
  const baseNameCounts = new Map();

  for (const p of polities) {
    const st = byId.get(p.id);
    if (!st || !st.pixels) continue;

    const meanLng = (Math.atan2(st.sumSin, st.sumCos) * 180) / Math.PI;
    const meanLat = st.sumLat / st.pixels;

    const overlaps = [...st.countryCounts.entries()]
      .map(([cIdx, ovArea]) => {
        const totalC = Math.max(1, countryStats.areaKm2[cIdx]);
        return {
          cIdx,
          name: names[cIdx],
          overlapKm2: ovArea,
          shareOfPolity: ovArea / Math.max(1, st.areaKm2),
          coverage: ovArea / totalC
        };
      })
      .sort((a, b) => b.overlapKm2 - a.overlapKm2);

    const substantial = overlaps.filter((o) => (
      o.coverage >= 0.48
      && o.overlapKm2 >= 5000
      && (o.shareOfPolity >= 0.015 || o.overlapKm2 >= 45000 || METROPOLE_PRIORITY.has(o.name))
    ));
    const territories = overlaps
      .filter((o) => o.coverage >= 0.35 || o.shareOfPolity >= 0.08)
      .slice(0, 8)
      .map((o) => o.name);

    let autoName = `Polity ${p.id}`;
    let primaryCountryIdx = overlaps[0]?.cIdx ?? -1;

    if (overlaps.length > 0) {
      const top = overlaps[0];
      // Case 1: Clean single-country polity (or partition of one country).
      if (
        (top.shareOfPolity >= 0.70 && substantial.length <= 1)
        || (substantial.length === 1 && top.shareOfPolity >= 0.55)
      ) {
        autoName = top.name;
      } else {
        // Case 2: Multi-country / imperial polity — if 1-2 sovereign metropoles
        // are held (typical colonial empire like UK, France, Netherlands, Belgium,
        // Portugal, Italy, Japan), lead with the metropole. For pan-continental
        // super-empires spanning 3+ metropoles, name by largest core territories.
        const metropoles = substantial
          .filter((o) => METROPOLE_PRIORITY.has(o.name) && o.coverage >= 0.52)
          .sort((a, b) => b.overlapKm2 - a.overlapKm2);

        if (metropoles.length >= 1 && metropoles.length <= 2 && substantial.length >= 2) {
          const lead = metropoles[0];
          primaryCountryIdx = lead.cIdx;
          const others = substantial.filter((o) => o.cIdx !== lead.cIdx).sort((a, b) => b.overlapKm2 - a.overlapKm2);
          if (others.length === 1) {
            autoName = `${lead.name} (+ ${others[0].name})`;
          } else if (others.length === 2) {
            autoName = `${lead.name} (+ ${others[0].name}, ${others[1].name})`;
          } else if (others.length > 2) {
            autoName = `${lead.name} (+ ${others[0].name}, ${others[1].name}, …)`;
          } else {
            autoName = lead.name;
          }
        } else if (substantial.length === 2) {
          autoName = `${substantial[0].name} & ${substantial[1].name}`;
        } else if (substantial.length === 3) {
          autoName = `${substantial[0].name}, ${substantial[1].name} & ${substantial[2].name}`;
        } else if (substantial.length >= 4) {
          autoName = `${substantial[0].name} – ${substantial[1].name} (+${substantial.length - 2})`;
        } else if (overlaps.length >= 2 && top.shareOfPolity < 0.6) {
          autoName = `${top.name} – ${overlaps[1].name}`;
        } else {
          autoName = top.name;
        }
      }
    }

    analysis.set(p.id, {
      meanLng,
      meanLat,
      autoName,
      primaryCountryIdx,
      territories
    });
    baseNameCounts.set(autoName, (baseNameCounts.get(autoName) || 0) + 1);
  }

  // Second pass: disambiguate partitioned countries with directional names
  // (e.g., Western / Central / Southern Saudi Arabia instead of (1), (2), (3)).
  const finalNameCounts = new Map();
  const resolvedNames = new Map();

  for (const p of polities) {
    const info = analysis.get(p.id);
    if (!info) continue;
    let candidate = info.autoName;
    if ((baseNameCounts.get(candidate) || 0) > 1 && info.primaryCountryIdx >= 0) {
      const cCenter = countryStats.centroid[info.primaryCountryIdx];
      candidate = directionalLabel(candidate, [info.meanLng, info.meanLat], cCenter);
    }
    resolvedNames.set(p.id, candidate);
    finalNameCounts.set(candidate, (finalNameCounts.get(candidate) || 0) + 1);
  }

  const seenFinal = new Map();
  return polities
    .map((p) => {
      const st = byId.get(p.id);
      const info = analysis.get(p.id);
      const pixels = st?.pixels || 0;
      const areaKm2 = Math.round(st?.areaKm2 || 0);
      const meanLng = info ? info.meanLng : 0;
      const meanLat = info ? info.meanLat : 0;

      let name = p.name;
      if (!name || p.autoNamed) {
        const base = resolvedNames.get(p.id) || `Polity ${p.id}`;
        if ((finalNameCounts.get(base) || 0) > 1) {
          const n = (seenFinal.get(base) || 0) + 1;
          seenFinal.set(base, n);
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
        territories: info?.territories || p.territories || [],
        centroid: [Math.round(meanLng * 10) / 10, Math.round(meanLat * 10) / 10]
      };
    })
    .filter((p) => p.pixels > 0)
    .sort((a, b) => b.areaKm2 - a.areaKm2);
}

/**
 * Automatically detect alternate-history polities from an aligned & warped
 * map image via source-space border-aware segmentation, interior-pixel color
 * purity, ocean-separated archipelago unification, and high-res Earth projection.
 */
export function extractPolitiesFromMap(image, alignment, earthMask, options = {}) {
  const { width: EW, height: EH, land, countryIndex } = earthMask;
  const { rgba, width: srcW, height: srcH } = image;
  const colorTolerance = Math.max(6, Math.min(48, Number(options.colorTolerance ?? 18) || 18));
  const hueToleranceDeg = Math.max(5, Math.min(90, Number(options.hueToleranceDeg ?? 21) || 21));
  const darkBorderLum = Math.max(15, Math.min(130, Number(options.darkBorderLum ?? 62) || 62));
  const borderMaxWidth = options.borderMaxWidth != null ? Math.max(1, Math.min(8, Number(options.borderMaxWidth) || 3)) : undefined;
  const borderBarrierRatio = options.borderBarrierRatio != null
    ? Math.max(0, Math.min(0.95, Number(options.borderBarrierRatio)))
    : 0.45;
  const minAreaPct = Math.max(0.005, Math.min(3, Number(options.minAreaPct ?? 0.02) || 0.02));
  const maxPolities = Math.max(2, Math.min(280, Number(options.maxPolities ?? 240) || 240));
  const splitDisconnected = !!options.splitDisconnected;
  const keepWhiteSeparate = options.keepWhiteSeparate !== false;
  const separateBorderedPolities = options.separateBorderedPolities !== false;
  const fillCutoffPoles = options.fillCutoffPoles !== false;
  const cleanTextAndBorders = options.cleanTextAndBorders !== false;
  const excludeOceanColor = options.excludeOceanColor !== false;

  const warped = buildWarpedProjection(alignment);
  const landComps = getLandComponents(earthMask);

  // 1. Exact ocean color from Earth's deep-ocean coordinates + anti-bleed mask.
  const exactOcean = sampleExactOceanColor(rgba, srcW, srcH, warped, earthMask, options.oceanColor || null);
  const srcOcean = buildSourceOceanMask(rgba, srcW, srcH, warped, earthMask, exactOcean, excludeOceanColor);

  // 2. Source-space border/text barrier detection (preserves 1px borders + solid black/white states).
  const srcBarrier = buildSourceBarrierMask(rgba, srcW, srcH, srcOcean, cleanTextAndBorders, {
    darkBorderLum,
    borderMaxWidth
  });

  // 3. Border-respecting atomic territory segmentation in native image resolution.
  const { regionMap, regions, validRegion, landBorderPairs } = segmentSourceRegions(
    rgba, srcW, srcH, srcOcean, srcBarrier, colorTolerance, borderBarrierRatio
  );

  // 4. Project atomic region IDs onto Earth's high-res land mask, recording each
  //    atomic region's dominant Natural Earth country & connected landmass component
  //    plus mapped north/south latitude bounds for polar cutoff detection.
  const earthTotal = EW * EH;
  const earthAtomic = new Int32Array(earthTotal);
  const atomicEarthCells = new Int32Array(regions.length + 1);
  const atomicCountryVotes = new Map();
  const atomicCompVotes = new Map();
  const maxX = srcW - 1;
  const maxY = srcH - 1;
  let totalLandCells = 0;
  let minMappedRow = EH - 1;
  let maxMappedRow = 0;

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
        if (row < minMappedRow) minMappedRow = row;
        if (row > maxMappedRow) maxMappedRow = row;
        const cIdx = countryIndex[idx];
        if (cIdx >= 0) {
          let cmap = atomicCountryVotes.get(rId);
          if (!cmap) { cmap = new Map(); atomicCountryVotes.set(rId, cmap); }
          cmap.set(cIdx, (cmap.get(cIdx) || 0) + 1);
        }
        const compId = landComps[idx];
        if (compId > 0) {
          let lmap = atomicCompVotes.get(rId);
          if (!lmap) { lmap = new Map(); atomicCompVotes.set(rId, lmap); }
          lmap.set(compId, (lmap.get(compId) || 0) + 1);
        }
      }
    }
  }

  // Collect atomic regions on Earth, excluding stray enclosed ocean-colored bays/lakes.
  const oceanLab = exactOcean && excludeOceanColor ? rgbToLab(exactOcean[0], exactOcean[1], exactOcean[2]) : null;
  const oceanIsWhite = exactOcean && exactOcean[0] > 230 && exactOcean[1] > 230 && exactOcean[2] > 230;
  const earthRegions = [];
  const earthRegionById = new Map();
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const eCells = atomicEarthCells[r.id];
    if (eCells <= 0) continue;
    if (oceanLab && !oceanIsWhite && labDistSq(r.lab, oceanLab) <= 18 * 18) continue;
    let domCountry = -1, domCount = 0;
    const votes = atomicCountryVotes.get(r.id);
    if (votes) {
      for (const [cIdx, cnt] of votes.entries()) {
        if (cnt > domCount) { domCount = cnt; domCountry = cIdx; }
      }
    }
    let domLandComp = -1, domCompCount = 0;
    const compVotes = atomicCompVotes.get(r.id);
    if (compVotes) {
      for (const [cid, cnt] of compVotes.entries()) {
        if (cnt > domCompCount) { domCompCount = cnt; domLandComp = cid; }
      }
    }
    const entry = {
      ...r,
      earthCells: eCells,
      domCountry,
      domShare: domCount / Math.max(1, eCells),
      domLandComp
    };
    earthRegions.push(entry);
    earthRegionById.set(r.id, entry);
  }
  earthRegions.sort((a, b) => b.earthCells - a.earthCells);

  // 5. Smart Polity Grouping:
  //    - When `separateBorderedPolities` is on (default), ANY two countries of
  //      the same color separated by a drawn interior border (white OR chromatic,
  //      including chains A | B | C) stay distinct polities!
  //    - Ocean-separated archipelago islands of the SAME modern country (on
  //      different landmass components, e.g. Baffin/Victoria + Canada, Svalbard +
  //      Norway, South + North NZ) unify automatically, while inland bordered
  //      states on the same landmass (e.g. Jabal Shammar & Asir) stay separate.
  //    - Borderless overseas chromatic empires (no same-color drawn borders)
  //      continue to unify cleanly by CIE Lab interior color.
  const neutralEarthRegions = earthRegions.filter(
    (r) => r.isNeutralWhite && r.earthCells >= Math.max(6, Math.round(totalLandCells * 0.00015))
  );
  const shouldKeepWhiteSeparate = keepWhiteSeparate && neutralEarthRegions.length >= 2;

  const tolSq = colorTolerance * colorTolerance;
  const minEarthCells = Math.max(4, Math.round((totalLandCells * minAreaPct) / 100));
  const minWhiteCells = Math.max(minEarthCells, Math.round((totalLandCells * Math.max(minAreaPct * 0.6, 0.012)) / 100));
  const minCountrySeedCells = Math.max(4, Math.round(totalLandCells * 0.000008));
  const nRefCountries = earthMask.names?.length || 0;
  const countryTotalCells = new Int32Array(nRefCountries);
  if (nRefCountries > 0) {
    for (let i = 0; i < earthTotal; i++) {
      const c = countryIndex[i];
      if (c >= 0 && c < nRefCountries) countryTotalCells[c]++;
    }
  }

  // Build same-color drawn-border groups (connected components of regions that
  // share a TRUE drawn land border on the SAME Earth landmass AND have nearly
  // identical CIE Lab fill color).
  // - Exclude pinched ocean-strait contacts across DIFFERENT Earth landmass
  //   components (e.g. Mainland Canada vs Baffin/Victoria Island vs Greenland)
  //   so archipelagos never falsely fragment a unified empire.
  // - Keep borderColorTolSq tight (<= 12 Lab units) so two intentionally
  //   different shades of the same hue (e.g. medium indigo vs bright royal blue)
  //   are NEVER falsely linked as same-color bordered countries!
  const sameLandmassBorderPairs = new Set();
  for (const pairKey of landBorderPairs) {
    const sep = pairKey.indexOf(':');
    const aId = Number(pairKey.slice(0, sep));
    const bId = Number(pairKey.slice(sep + 1));
    const regA = earthRegionById.get(aId);
    const regB = earthRegionById.get(bId);
    if (!regA || !regB) continue;
    // Only real polity-sized territories on the SAME Earth landmass can form a
    // true drawn land border (ignores pinched ocean straits & tiny halo slivers).
    if (regA.earthCells < minEarthCells || regB.earthCells < minEarthCells) continue;
    if (regA.domLandComp > 0 && regB.domLandComp > 0 && regA.domLandComp !== regB.domLandComp) {
      continue;
    }
    sameLandmassBorderPairs.add(pairKey);
  }

  const sameColorBorderParent = new Map();
  const findGroup = (id) => {
    let p = sameColorBorderParent.get(id);
    if (p === undefined) { sameColorBorderParent.set(id, id); return id; }
    while (p !== sameColorBorderParent.get(p)) {
      const gp = sameColorBorderParent.get(p);
      sameColorBorderParent.set(id, gp);
      p = gp;
    }
    return p;
  };
  const sameColorBorderGroupSize = new Map();
  if (separateBorderedPolities) {
    const borderColorTolSq = Math.min(tolSq, 12 * 12);
    for (const pairKey of sameLandmassBorderPairs) {
      const sep = pairKey.indexOf(':');
      const aId = Number(pairKey.slice(0, sep));
      const bId = Number(pairKey.slice(sep + 1));
      const regA = earthRegionById.get(aId);
      const regB = earthRegionById.get(bId);
      if (!regA || !regB) continue;
      if (labDistSq(regA.lab, regB.lab) <= borderColorTolSq) {
        const ra = findGroup(aId);
        const rb = findGroup(bId);
        if (ra !== rb) sameColorBorderParent.set(rb, ra);
      }
    }
    for (const reg of earthRegions) {
      if (!sameColorBorderParent.has(reg.id)) continue;
      const root = findGroup(reg.id);
      sameColorBorderGroupSize.set(root, (sameColorBorderGroupSize.get(root) || 0) + 1);
    }
  }

  const getSameColorBorderGroup = (atomicId) => {
    if (!separateBorderedPolities || !sameColorBorderParent.has(atomicId)) return -1;
    const root = findGroup(atomicId);
    return (sameColorBorderGroupSize.get(root) || 0) >= 2 ? root : -1;
  };

  const clusters = [];
  const atomicToPolity = new Int16Array(regions.length + 1);

  const sharesLandBorderWithCluster = (atomicId, cluster) => {
    for (let i = 0; i < cluster.members.length; i++) {
      const m = cluster.members[i];
      const key = atomicId < m ? `${atomicId}:${m}` : `${m}:${atomicId}`;
      if (sameLandmassBorderPairs.has(key)) return true;
    }
    return false;
  };

  const clustersShareLandBorder = (cA, cB) => {
    for (let i = 0; i < cA.members.length; i++) {
      if (sharesLandBorderWithCluster(cA.members[i], cB)) return true;
    }
    return false;
  };

  // Perceptual color match for clustering: scales Lab tolerance down for dark /
  // muted colors (low chroma) and guards against cross-hue merges (e.g. feldgrau
  // Germany vs dark teal Alaska vs forest-green Siberia vs slate-teal USA) while
  // keeping bright chromatic empires forgiving of JPEG compression variance.
  const mutedMaxHueRad = (hueToleranceDeg * Math.PI) / 180;
  const vividMaxHueRad = Math.min(Math.PI, mutedMaxHueRad * 1.35);
  const colorsMatchForCluster = (labA, labB, baseTol) => {
    const dSq = labDistSq(labA, labB);
    const cA = Math.hypot(labA[1], labA[2]);
    const cB = Math.hypot(labB[1], labB[2]);
    const maxC = Math.max(cA, cB);
    const minC = Math.min(cA, cB);
    const effTol = maxC < 36
      ? Math.min(baseTol, Math.max(6.5, 5.5 + 0.34 * maxC))
      : baseTol;
    if (dSq > effTol * effTol) return false;
    // Prevent hue-crossing merges between distinct muted/chromatic hues
    // (e.g. grey-green Germany h=156° vs dark teal Alaska h=195°).
    if (minC >= 7 && dSq > 5.5 * 5.5) {
      let dHue = Math.abs(Math.atan2(labA[2], labA[1]) - Math.atan2(labB[2], labB[1]));
      if (dHue > Math.PI) dHue = Math.PI * 2 - dHue;
      const maxHue = maxC < 32 ? mutedMaxHueRad : vividMaxHueRad;
      if (dHue > maxHue) return false;
    }
    return true;
  };

  for (const reg of earthRegions) {
    const borderGroup = getSameColorBorderGroup(reg.id);
    const keepSeparateByBorder = borderGroup >= 0;

    if (splitDisconnected) {
      if (reg.earthCells < minEarthCells) continue;
      clusters.push({
        r: reg.r, g: reg.g, b: reg.b, lab: reg.lab, seedLab: reg.lab,
        earthCells: reg.earthCells, isNeutralWhite: reg.isNeutralWhite,
        maxInteriorFrac: reg.interiorFrac ?? 1,
        keepSeparateByBorder, borderGroup,
        domCountry: reg.domCountry,
        landComps: new Set(reg.domLandComp > 0 ? [reg.domLandComp] : []),
        members: [reg.id]
      });
      continue;
    }

    // Bordered separate states (neutral white countries OR same-color chromatic
    // countries divided by a drawn border line): stay distinct across borders,
    // while allowing ocean-separated archipelago islands of the SAME modern country
    // (on a different landmass component) to unify cleanly.
    if ((shouldKeepWhiteSeparate && reg.isNeutralWhite) || keepSeparateByBorder) {
      let archipelagoMatch = null;
      if (reg.domCountry >= 0 && reg.domShare >= 0.65 && reg.domLandComp > 0) {
        for (let i = 0; i < clusters.length; i++) {
          const c = clusters[i];
          if (c.domCountry !== reg.domCountry) continue;
          if (reg.isNeutralWhite !== c.isNeutralWhite) continue;
          if (!reg.isNeutralWhite && !colorsMatchForCluster(reg.lab, c.lab, colorTolerance)) continue;
          if (c.landComps.has(reg.domLandComp)) continue;
          if (!sharesLandBorderWithCluster(reg.id, c)) {
            archipelagoMatch = c;
            break;
          }
        }
      }
      if (archipelagoMatch) {
        archipelagoMatch.earthCells += reg.earthCells;
        archipelagoMatch.domCountryCells = (archipelagoMatch.domCountryCells || 0) + Math.round(reg.earthCells * reg.domShare);
        archipelagoMatch.maxInteriorFrac = Math.max(archipelagoMatch.maxInteriorFrac, reg.interiorFrac ?? 0);
        archipelagoMatch.members.push(reg.id);
        archipelagoMatch.landComps.add(reg.domLandComp);
        continue;
      }
      const floor = reg.isNeutralWhite ? minWhiteCells : minEarthCells;
      const isCountrySeed = reg.domCountry >= 0 && reg.domShare >= 0.55 && reg.earthCells >= minCountrySeedCells;
      if (reg.earthCells < floor && !isCountrySeed) continue;
      clusters.push({
        r: reg.r, g: reg.g, b: reg.b, lab: reg.lab, seedLab: reg.lab,
        earthCells: reg.earthCells, isNeutralWhite: reg.isNeutralWhite,
        maxInteriorFrac: reg.interiorFrac ?? 1,
        keepSeparateByBorder, borderGroup,
        domCountry: reg.domCountry,
        domCountryCells: reg.domCountry >= 0 ? Math.round(reg.earthCells * reg.domShare) : 0,
        landComps: new Set(reg.domLandComp > 0 ? [reg.domLandComp] : []),
        members: [reg.id]
      });
      continue;
    }

    // Group borderless chromatic empires/states by CIE Lab pure interior color,
    // never merging across a drawn land border or drifting across hues.
    let bestCluster = null;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (shouldKeepWhiteSeparate && c.isNeutralWhite) continue;
      if (separateBorderedPolities && (c.keepSeparateByBorder || sharesLandBorderWithCluster(reg.id, c))) continue;
      if (!colorsMatchForCluster(reg.lab, c.lab, colorTolerance)) continue;
      if (c.seedLab && !colorsMatchForCluster(reg.lab, c.seedLab, colorTolerance * 1.1)) continue;
      const d = labDistSq(reg.lab, c.lab);
      if (d < bestDist) { bestDist = d; bestCluster = c; }
    }
    if (bestCluster) {
      const nextCells = bestCluster.earthCells + reg.earthCells;
      bestCluster.r = (bestCluster.r * bestCluster.earthCells + reg.r * reg.earthCells) / nextCells;
      bestCluster.g = (bestCluster.g * bestCluster.earthCells + reg.g * reg.earthCells) / nextCells;
      bestCluster.b = (bestCluster.b * bestCluster.earthCells + reg.b * reg.earthCells) / nextCells;
      bestCluster.earthCells = nextCells;
      if (bestCluster.domCountry === reg.domCountry && reg.domCountry >= 0) {
        bestCluster.domCountryCells = (bestCluster.domCountryCells || 0) + Math.round(reg.earthCells * reg.domShare);
      }
      bestCluster.maxInteriorFrac = Math.max(bestCluster.maxInteriorFrac, reg.interiorFrac ?? 0);
      bestCluster.lab = rgbToLab(bestCluster.r, bestCluster.g, bestCluster.b);
      bestCluster.members.push(reg.id);
      if (reg.domLandComp > 0) bestCluster.landComps.add(reg.domLandComp);
    } else {
      clusters.push({
        r: reg.r, g: reg.g, b: reg.b, lab: reg.lab, seedLab: reg.lab,
        earthCells: reg.earthCells, isNeutralWhite: reg.isNeutralWhite,
        maxInteriorFrac: reg.interiorFrac ?? 1,
        keepSeparateByBorder: false, borderGroup: -1,
        domCountry: reg.domCountry,
        domCountryCells: reg.domCountry >= 0 ? Math.round(reg.earthCells * reg.domShare) : 0,
        landComps: new Set(reg.domLandComp > 0 ? [reg.domLandComp] : []),
        members: [reg.id]
      });
    }
  }

  // Consolidate borderless chromatic clusters whose running means drifted within
  // perceptual tolerance of a larger cluster (without crossing drawn land borders).
  if (!splitDisconnected && clusters.length > 1) {
    clusters.sort((a, b) => b.earthCells - a.earthCells);
    const consolidated = [];
    for (const c of clusters) {
      if (!c.isNeutralWhite && !c.keepSeparateByBorder) {
        let bestParent = null;
        let bestD = Infinity;
        for (const p of consolidated) {
          if (p.isNeutralWhite || p.keepSeparateByBorder) continue;
          if (separateBorderedPolities && clustersShareLandBorder(c, p)) continue;
          if (!colorsMatchForCluster(c.lab, p.lab, colorTolerance)) continue;
          if (p.seedLab && !colorsMatchForCluster(c.lab, p.seedLab, colorTolerance * 1.1)) continue;
          const d = labDistSq(c.lab, p.lab);
          if (d < bestD) { bestD = d; bestParent = p; }
        }
        if (bestParent) {
          const nextCells = bestParent.earthCells + c.earthCells;
          bestParent.r = (bestParent.r * bestParent.earthCells + c.r * c.earthCells) / nextCells;
          bestParent.g = (bestParent.g * bestParent.earthCells + c.g * c.earthCells) / nextCells;
          bestParent.b = (bestParent.b * bestParent.earthCells + c.b * c.earthCells) / nextCells;
          bestParent.earthCells = nextCells;
          bestParent.maxInteriorFrac = Math.max(bestParent.maxInteriorFrac ?? 0, c.maxInteriorFrac ?? 0);
          bestParent.lab = rgbToLab(bestParent.r, bestParent.g, bestParent.b);
          bestParent.members.push(...c.members);
          for (const lc of c.landComps) bestParent.landComps.add(lc);
          continue;
        }
      }
      consolidated.push(c);
    }
    clusters.length = 0;
    clusters.push(...consolidated);
  }

  // Merge tiny border-darkened chromatic island slivers (e.g. narrow Philippines
  // or Alaskan panhandle strips darkened slightly by 1px black outlines) into a
  // much larger parent empire with the same hue and brighter/purer chroma,
  // never swallowing solid distinct-shade polities or crossing drawn land borders.
  if (!splitDisconnected && clusters.length > 1) {
    clusters.sort((a, b) => b.earthCells - a.earthCells);
    const merged = [];
    const maxIslandCells = totalLandCells * 0.0018;
    const darkenedTolSq = Math.min(24 * 24, Math.max(tolSq, 20 * 20));
    for (const c of clusters) {
      if (
        !c.isNeutralWhite
        && !c.keepSeparateByBorder
        && c.earthCells < maxIslandCells
        && (c.maxInteriorFrac ?? 1) < 0.68
      ) {
        const cChroma = Math.hypot(c.lab[1], c.lab[2]);
        const cHue = Math.atan2(c.lab[2], c.lab[1]);
        let parent = null;
        let bestD = Infinity;
        for (const p of merged) {
          if (p.isNeutralWhite || p.keepSeparateByBorder || p.earthCells < c.earthCells * 8) continue;
          if (separateBorderedPolities && clustersShareLandBorder(c, p)) continue;
          const pChroma = Math.hypot(p.lab[1], p.lab[2]);
          if (cChroma < 12 || pChroma < 16) continue;
          // Border-darkened sliver must be duller/darker than its parent empire, same hue.
          if (cChroma > pChroma + 5 || c.lab[0] > p.lab[0] + 5) continue;
          let dHue = Math.abs(cHue - Math.atan2(p.lab[2], p.lab[1]));
          if (dHue > Math.PI) dHue = Math.PI * 2 - dHue;
          if (dHue > 0.22) continue; // ~12.5 degrees
          const d = labDistSq(c.lab, p.lab);
          if (d <= darkenedTolSq && d < bestD) { bestD = d; parent = p; }
        }
        if (parent) {
          parent.earthCells += c.earthCells;
          parent.members.push(...c.members);
          continue;
        }
      }
      merged.push(c);
    }
    clusters.length = 0;
    clusters.push(...merged);
  }

  const isRealCountryCluster = (c) => {
    if (c.domCountry < 0 || c.domCountry >= nRefCountries) return false;
    const refTot = countryTotalCells[c.domCountry];
    if (refTot <= 0 || c.earthCells < minCountrySeedCells) return false;
    const domCells = c.domCountryCells || 0;
    return domCells >= c.earthCells * 0.55 && domCells >= refTot * 0.40;
  };

  clusters.sort((a, b) => b.earthCells - a.earthCells);
  let kept = clusters.filter((c) => c.earthCells >= minEarthCells || isRealCountryCluster(c)).slice(0, maxPolities);
  if (!kept.length && clusters.length) kept = [clusters[0]];

  for (let k = 0; k < kept.length; k++) {
    const pid = k + 1;
    for (const atomicId of kept[k].members) atomicToPolity[atomicId] = pid;
  }

  // Assign any small unclustered chromatic island colony (e.g. Hong Kong, Gibraltar,
  // Okinawa, Malta) to its closest kept chromatic cluster without crossing drawn borders.
  if (!splitDisconnected) {
    const assignTolSq = Math.min(22 * 22, (colorTolerance * 1.25) ** 2);
    for (const reg of earthRegions) {
      if (atomicToPolity[reg.id] !== 0) continue;
      if (shouldKeepWhiteSeparate && reg.isNeutralWhite) continue;
      if (separateBorderedPolities && getSameColorBorderGroup(reg.id) >= 0) continue;
      let bestPid = 0, bestD = Infinity;
      for (let k = 0; k < kept.length; k++) {
        if (shouldKeepWhiteSeparate && kept[k].isNeutralWhite) continue;
        if (separateBorderedPolities && (kept[k].keepSeparateByBorder || sharesLandBorderWithCluster(reg.id, kept[k]))) continue;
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

  // Determine mapped latitude coverage (clamped by alignment minLat/maxLat).
  const hasMapped = minMappedRow <= maxMappedRow;
  const maxMappedLat = hasMapped ? 90 - ((minMappedRow + 0.5) / EH) * 180 : (alignment.maxLat ?? 90);
  const minMappedLat = hasMapped ? 90 - ((maxMappedRow + 0.5) / EH) * 180 : (alignment.minLat ?? -90);
  const effectiveMaxLat = Math.min(alignment.maxLat ?? 90, maxMappedLat);
  const effectiveMinLat = Math.max(alignment.minLat ?? -90, minMappedLat);

  let propagateOpts = undefined;
  if (!fillCutoffPoles && hasMapped) {
    const padRows = Math.max(2, Math.round(EH / 90)); // ~2° shoreline tolerance inside mapped band
    propagateOpts = {
      minRow: Math.max(0, minMappedRow - padRows),
      maxRow: Math.min(EH - 1, maxMappedRow + padRows)
    };
  }

  propagateUnassignedLand(labels, earthMask, propagateOpts);
  despeckleLabels(labels, earthMask, 1);
  if (options.snapNaturalBorders !== false) {
    snapNaturalEarthBorders(labels, earthMask, propagateOpts);
  }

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
    nextId: polities.length + 1,
    coverage: {
      minLat: Math.round(effectiveMinLat * 10) / 10,
      maxLat: Math.round(effectiveMaxLat * 10) / 10
    }
  };
  doc.polities = computePolityStats(doc.labels, doc.polities, earthMask);
  return doc;
}

// --- Live pixel-exact editing operations on an imported PolityDocument ------

export function clonePolityDoc(doc) {
  return {
    width: doc.width,
    height: doc.height,
    labels: new Int16Array(doc.labels),
    polities: doc.polities.map((p) => ({ ...p, territories: [...(p.territories || [])] })),
    nextId: doc.nextId,
    coverage: doc.coverage ? { ...doc.coverage } : undefined,
    exactProvinces: doc.exactProvinces
  };
}

/** Paint a circular geographic brush (radius in degrees) inside Earth's land mask. */
export function paintPolityBrush(doc, earthMask, lng, lat, radiusDeg, targetId) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const rLat = Math.max(0.1, radiusDeg);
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

/**
 * True pixel-by-pixel brush stroke along grid coordinates (col0, row0) → (col1, row1)
 * using Bresenham stepping. `radiusPx = 0` paints exact 1×1 single pixels!
 */
export function paintPolityPixelStroke(doc, earthMask, col0, row0, col1, row1, radiusPx, targetId) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const r = Math.max(0, Math.round(radiusPx));
  const rSq = r * r;
  let changed = 0;

  const stamp = (cx, cy) => {
    if (r === 0) {
      if (cy < 0 || cy >= H) return;
      const col = ((cx % W) + W) % W;
      const idx = cy * W + col;
      if (land[idx] && labels[idx] !== targetId) { labels[idx] = targetId; changed++; }
      return;
    }
    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(H - 1, cy + r);
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const rowOff = y * W;
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > rSq) continue;
        const col = (((cx + dx) % W) + W) % W;
        const idx = rowOff + col;
        if (land[idx] && labels[idx] !== targetId) {
          labels[idx] = targetId;
          changed++;
        }
      }
    }
  };

  let x0 = Math.round(col0);
  let y0 = Math.round(row0);
  const x1 = Math.round(col1);
  const y1 = Math.round(row1);
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  for (let steps = 0; steps <= dx + dy + 2; steps++) {
    stamp(x0, y0);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
  return changed;
}

/** Reassign every land pixel inside grid rectangle [col0..col1, row0..row1] to `targetId`. */
export function assignPolityBox(doc, earthMask, col0, row0, col1, row1, targetId) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(Math.min(col0, col1))));
  const x1 = Math.max(0, Math.min(W - 1, Math.ceil(Math.max(col0, col1))));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(Math.min(row0, row1))));
  const y1 = Math.max(0, Math.min(H - 1, Math.ceil(Math.max(row0, row1))));
  let changed = 0;
  for (let y = y0; y <= y1; y++) {
    const rowOff = y * W;
    for (let x = x0; x <= x1; x++) {
      const idx = rowOff + x;
      if (land[idx] && labels[idx] !== targetId) {
        labels[idx] = targetId;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Find all polity IDs overlapping grid rectangle [col0..col1, row0..row1]
 * whose color matches the reference polity's color (perceptual CIE Lab).
 * Reference polity defaults to `options.anchorId` (if present in the document)
 * or the polity with the most land cells inside the rectangle.
 */
export function selectPolitiesByBoxColor(doc, earthMask, col0, row0, col1, row1, options = {}) {
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(Math.min(col0, col1))));
  const x1 = Math.max(0, Math.min(W - 1, Math.ceil(Math.max(col0, col1))));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(Math.min(row0, row1))));
  const y1 = Math.max(0, Math.min(H - 1, Math.ceil(Math.max(row0, row1))));

  const counts = new Map();
  for (let y = y0; y <= y1; y++) {
    const rowOff = y * W;
    for (let x = x0; x <= x1; x++) {
      const idx = rowOff + x;
      if (!land[idx]) continue;
      const pid = labels[idx];
      if (pid > 0) counts.set(pid, (counts.get(pid) || 0) + 1);
    }
  }
  if (!counts.size) return [];

  const byId = new Map(doc.polities.map((p) => [p.id, p]));
  let anchor = options.anchorId ? byId.get(options.anchorId) : null;
  if (!anchor) {
    let bestId = 0, bestCnt = 0;
    for (const [pid, cnt] of counts.entries()) {
      if (cnt > bestCnt && byId.has(pid)) { bestCnt = cnt; bestId = pid; }
    }
    anchor = byId.get(bestId) || null;
  }
  if (!anchor) return [];

  const tol = Math.max(1, Number(options.colorTolerance ?? 16) || 16);
  const anchorLab = rgbToLab(...hexToRgb(anchor.color));
  const anchorC = Math.hypot(anchorLab[1], anchorLab[2]);
  const anchorHue = Math.atan2(anchorLab[2], anchorLab[1]);

  const matched = [];
  for (const [pid, cnt] of counts.entries()) {
    const p = byId.get(pid);
    if (!p) continue;
    if (pid === anchor.id) {
      matched.push([pid, cnt]);
      continue;
    }
    const lab = rgbToLab(...hexToRgb(p.color));
    const dSq = labDistSq(lab, anchorLab);
    const maxC = Math.max(anchorC, Math.hypot(lab[1], lab[2]));
    const minC = Math.min(anchorC, Math.hypot(lab[1], lab[2]));
    const effTol = maxC < 36 ? Math.min(tol, Math.max(6.5, 5.5 + 0.34 * maxC)) : tol;
    if (dSq > effTol * effTol) continue;
    if (minC >= 7 && dSq > 5.5 * 5.5) {
      let dHue = Math.abs(Math.atan2(lab[2], lab[1]) - anchorHue);
      if (dHue > Math.PI) dHue = Math.PI * 2 - dHue;
      if (dHue > (maxC < 32 ? 0.36 : 0.48)) continue;
    }
    matched.push([pid, cnt]);
  }

  matched.sort((a, b) => b[1] - a[1]);
  return matched.map(([pid]) => pid);
}

/** Scanline-fill a freehand lasso polygon (grid [col, row] vertices) onto `targetId`. */
export function assignPolityLasso(doc, earthMask, polyPts, targetId) {
  if (!polyPts || polyPts.length < 3) return 0;
  const { width: W, height: H, land } = earthMask;
  const labels = doc.labels;
  let minY = H, maxY = 0;
  for (const [, py] of polyPts) {
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  const xs = [];
  let changed = 0;

  for (let y = y0; y <= y1; y++) {
    const fy = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = polyPts.length - 1; i < polyPts.length; j = i++) {
      const [xA, yA] = polyPts[j];
      const [xB, yB] = polyPts[i];
      if ((yA > fy) === (yB > fy)) continue;
      xs.push(xA + ((fy - yA) * (xB - xA)) / (yB - yA));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const rowOff = y * W;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const cx0 = Math.max(0, Math.floor(xs[k]));
      const cx1 = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = cx0; x <= cx1; x++) {
        const idx = rowOff + x;
        if (land[idx] && labels[idx] !== targetId) {
          labels[idx] = targetId;
          changed++;
        }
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
  if (sourceId === targetId || sourceId < 0) return 0;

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
    territories: [],
    pixels: 0,
    areaKm2: 0,
    centroid: [0, 0]
  };
  next.polities = [polity, ...next.polities];
  return { doc: next, polity };
}

/**
 * Fill cut-off north and/or south polar land from whatever land is colored in.
 * - If `northLat` is provided (with `fillNorth !== false`), land north of
 *   `northLat` is cleared first and re-filled from colored land south of it.
 * - If `southLat` is provided (with `fillSouth !== false`), land south of
 *   `southLat` is cleared first and re-filled from colored land north of it.
 * - Any already-unassigned (`label === 0`) land in the selected hemisphere(s)
 *   is also filled, preferring same-country continuation (e.g. Greenland ->
 *   Northern Greenland, Canada -> Arctic Islands, Russia -> Arctic Islands)
 *   before falling back to nearest colored land (e.g. Antarctica).
 */
export function fillPolarCutoffs(doc, earthMask, options = {}) {
  const { width: W, height: H, land } = earthMask;
  const fillNorth = options.fillNorth !== false;
  const fillSouth = options.fillSouth !== false;
  const northLat = Number.isFinite(options.northLat) ? options.northLat : null;
  const southLat = Number.isFinite(options.southLat) ? options.southLat : null;
  if (!fillNorth && !fillSouth) return doc;

  const next = clonePolityDoc(doc);
  const { labels } = next;

  // Optionally clear existing cut-off polar band(s) so colored interior land
  // extends cleanly into them.
  for (let row = 0; row < H; row++) {
    const lat = 90 - ((row + 0.5) / H) * 180;
    const clearRow = (fillNorth && northLat !== null && lat > northLat)
      || (fillSouth && southLat !== null && lat < southLat);
    if (!clearRow) continue;
    const rowOff = row * W;
    for (let col = 0; col < W; col++) {
      const idx = rowOff + col;
      if (land[idx]) labels[idx] = 0;
    }
  }

  // Ensure at least one colored land pixel remains to seed propagation.
  let hasSeed = false;
  for (let i = 0; i < labels.length; i++) {
    if (land[i] && labels[i] > 0) { hasSeed = true; break; }
  }
  if (!hasSeed) return doc;

  const midRow = Math.floor(H / 2);
  if (fillNorth && fillSouth) {
    propagateUnassignedLand(labels, earthMask, { sameCountryFirst: true });
  } else if (fillNorth) {
    propagateUnassignedLand(labels, earthMask, { minRow: 0, maxRow: midRow, sameCountryFirst: true });
  } else if (fillSouth) {
    propagateUnassignedLand(labels, earthMask, { minRow: midRow, maxRow: H - 1, sameCountryFirst: true });
  }

  next.polities = computePolityStats(labels, next.polities, earthMask);
  return next;
}

/**
 * Mark land north of `northLat` and/or south of `southLat` as unassigned (`0`),
 * useful for leaving cut-off polar caps blank or clearing polar margins before
 * selectively filling them.
 */
export function clearPolarCutoffs(doc, earthMask, { northLat = null, southLat = null } = {}) {
  const { width: W, height: H, land } = earthMask;
  if (!Number.isFinite(northLat) && !Number.isFinite(southLat)) return doc;

  const next = clonePolityDoc(doc);
  const { labels } = next;
  let cleared = 0;
  for (let row = 0; row < H; row++) {
    const lat = 90 - ((row + 0.5) / H) * 180;
    const dropRow = (Number.isFinite(northLat) && lat > northLat)
      || (Number.isFinite(southLat) && lat < southLat);
    if (!dropRow) continue;
    const rowOff = row * W;
    for (let col = 0; col < W; col++) {
      const idx = rowOff + col;
      if (land[idx] && labels[idx] !== 0) {
        labels[idx] = 0;
        cleared++;
      }
    }
  }
  if (!cleared) return doc;
  next.polities = computePolityStats(labels, next.polities, earthMask);
  return next;
}

/**
 * Assign 100% of a Natural Earth 10m country (`countryIdx`) to `targetPolityId`
 * so its boundary uses verbatim Natural Earth 10m borders.
 */
export function assignNaturalEarthCountry(doc, earthMask, countryIdx, targetPolityId) {
  if (countryIdx < 0 || !targetPolityId || !earthMask?.countryIndex) return doc;
  const { countryIndex, land } = earthMask;
  const next = clonePolityDoc(doc);
  const { labels } = next;
  let changed = 0;
  for (let i = 0; i < labels.length; i++) {
    if (countryIndex[i] === countryIdx && land[i] && labels[i] !== targetPolityId) {
      labels[i] = targetPolityId;
      changed++;
    }
  }
  if (!changed) return doc;
  next.polities = computePolityStats(labels, next.polities, earthMask);
  return next;
}

/**
 * Create a brand-new polity from a Natural Earth 10m country (`countryIdx`),
 * giving it exact original Natural Earth 10m borders.
 */
export function createPolityFromNaturalEarthCountry(doc, earthMask, countryIdx, options = {}) {
  if (countryIdx < 0 || !earthMask?.countryIndex) return { doc, polity: null };
  const name = options.name || earthMask.names?.[countryIdx] || `Country ${countryIdx + 1}`;
  const palette = ['#2a9d8f', '#e76f51', '#457b9d', '#e9c46a', '#9b5de5', '#f77f00', '#06d6a0', '#ef476f'];
  const color = options.color || palette[doc.polities.length % palette.length];
  const created = createEmptyPolity(doc, { name, color });
  const assigned = assignNaturalEarthCountry(created.doc, earthMask, countryIdx, created.polity.id);
  const finalPolity = assigned.polities.find((p) => p.id === created.polity.id) || created.polity;
  return { doc: assigned, polity: finalPolity };
}

/**
 * Snap a Natural Earth 10m country (`countryIdx`) cleanly to whichever polity
 * already holds the majority of its land, replacing partial/custom border jitter
 * with verbatim Natural Earth 10m borders.
 */
export function snapCountryToNaturalEarthBorder(doc, earthMask, countryIdx) {
  if (countryIdx < 0 || !earthMask?.countryIndex) return doc;
  const { countryIndex, land } = earthMask;
  const { labels } = doc;
  const counts = new Map();
  for (let i = 0; i < labels.length; i++) {
    if (countryIndex[i] === countryIdx && land[i] && labels[i] > 0) {
      counts.set(labels[i], (counts.get(labels[i]) || 0) + 1);
    }
  }
  let domPid = 0, domCnt = 0;
  for (const [pid, cnt] of counts.entries()) {
    if (cnt > domCnt) { domCnt = cnt; domPid = pid; }
  }
  if (!domPid) return doc;
  return assignNaturalEarthCountry(doc, earthMask, countryIdx, domPid);
}
