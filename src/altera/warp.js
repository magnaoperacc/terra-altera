import { buildImageProjection } from './projections.js';

// ---------------------------------------------------------------------------
// 2D Thin-Plate Spline (TPS) & RBF rubber-sheet warp engine.
//
// Each control pin links a geographic anchor on Earth (`targetLngLat`) to a
// point on the uploaded source image (`sourceUV`, normalized [0..1]).
//
// In the base projection's UV space, the pin defines a displacement:
//   baseUV = baseProj.lngLatToImageUV(targetLngLat)
//   delta  = sourceUV - baseUV
//
// We fit a smooth TPS field Δ(u, v) -> [du, dv] so that:
//   - 0 pins: identity (no distortion)
//   - 1–2 pins: smooth Gaussian RBF displacement (localized pull without
//     ripping the opposite hemisphere)
//   - 3+ pins: exact Thin-Plate Spline with configurable Tikhonov stiffness
//     regularization λ, bending the uploaded map smoothly so every dragged
//     coastline or border aligns onto Earth's real geography.
// ---------------------------------------------------------------------------

function tpsKernel(r2) {
  if (r2 <= 1e-12) return 0;
  return r2 * Math.log(r2);
}

/** Solve A * x = b via Gaussian elimination with partial pivoting. */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivot;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) sum -= M[r][c] * x[c];
    x[r] = sum / M[r][r];
  }
  return x;
}

/**
 * Fit a smooth 2D warp field from control points:
 *   points: [{ baseU, baseV, du, dv }]
 *   stiffness: regularization λ >= 0 (larger = smoother / more rigid)
 */
export function fitWarpField(points, stiffness = 0.0005) {
  const valid = (points || []).filter(
    (p) => Number.isFinite(p.baseU) && Number.isFinite(p.baseV)
      && Number.isFinite(p.du) && Number.isFinite(p.dv)
  );
  const n = valid.length;

  if (n === 0) {
    return {
      pinCount: 0,
      evalDelta: () => [0, 0],
      apply: (u, v) => [u, v]
    };
  }

  // 1 or 2 pins: smooth Gaussian RBF so moving one coast does not tilt the whole globe.
  if (n < 3) {
    const sigma2 = 0.08; // ~28% of image width radius
    const evalDelta = (u, v) => {
      let sumW = 0;
      let du = 0;
      let dv = 0;
      for (let i = 0; i < n; i++) {
        const dx = u - valid[i].baseU;
        const dy = v - valid[i].baseV;
        const w = Math.exp(-(dx * dx + dy * dy) / (2 * sigma2));
        du += w * valid[i].du;
        dv += w * valid[i].dv;
        sumW += w;
      }
      const norm = sumW > 1 ? sumW : 1;
      return [du / norm, dv / norm];
    };
    return {
      pinCount: n,
      evalDelta,
      apply: (u, v) => {
        const [du, dv] = evalDelta(u, v);
        return [u + du, v + dv];
      }
    };
  }

  // 3+ pins: Thin-Plate Spline (K + λI, P; P^T, 0) * [w; a] = [delta; 0]
  const size = n + 3;
  const reg = Math.max(1e-7, Number(stiffness) || 0.0005);
  const A = Array.from({ length: size }, () => new Float64Array(size));
  const bu = new Float64Array(size);
  const bv = new Float64Array(size);

  for (let i = 0; i < n; i++) {
    const pi = valid[i];
    A[i][i] = reg;
    for (let j = i + 1; j < n; j++) {
      const pj = valid[j];
      const dx = pi.baseU - pj.baseU;
      const dy = pi.baseV - pj.baseV;
      const k = tpsKernel(dx * dx + dy * dy);
      A[i][j] = k;
      A[j][i] = k;
    }
    A[i][n] = 1;
    A[i][n + 1] = pi.baseU;
    A[i][n + 2] = pi.baseV;
    A[n][i] = 1;
    A[n + 1][i] = pi.baseU;
    A[n + 2][i] = pi.baseV;
    bu[i] = pi.du;
    bv[i] = pi.dv;
  }

  const solU = solveLinearSystem(A, bu);
  const solV = solveLinearSystem(A, bv);

  // Fallback to RBF if all pins are strictly collinear / degenerate.
  if (!solU || !solV) {
    const sigma2 = 0.05;
    const evalDelta = (u, v) => {
      let sumW = 1e-9, du = 0, dv = 0;
      for (let i = 0; i < n; i++) {
        const dx = u - valid[i].baseU;
        const dy = v - valid[i].baseV;
        const w = Math.exp(-(dx * dx + dy * dy) / (2 * sigma2));
        du += w * valid[i].du;
        dv += w * valid[i].dv;
        sumW += w;
      }
      return [du / sumW, dv / sumW];
    };
    return {
      pinCount: n,
      evalDelta,
      apply: (u, v) => {
        const [du, dv] = evalDelta(u, v);
        return [u + du, v + dv];
      }
    };
  }

  const evalDelta = (u, v) => {
    let du = solU[n] + solU[n + 1] * u + solU[n + 2] * v;
    let dv = solV[n] + solV[n + 1] * u + solV[n + 2] * v;
    for (let i = 0; i < n; i++) {
      const dx = u - valid[i].baseU;
      const dy = v - valid[i].baseV;
      const k = tpsKernel(dx * dx + dy * dy);
      du += solU[i] * k;
      dv += solV[i] * k;
    }
    return [du, dv];
  };

  return {
    pinCount: n,
    evalDelta,
    apply: (u, v) => {
      const [du, dv] = evalDelta(u, v);
      return [u + du, v + dv];
    }
  };
}

function smoothstep01(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * C1-smooth box feather weight: strictly 0 outside [nx0..nx1, ny0..ny1],
 * ramping smoothly to 1 across the outer 16% margin so interior pins move 1:1
 * while the rest of the world outside the box stays completely untouched.
 */
export function regionBoxWeight(nx, ny, bounds) {
  const { nx0, ny0, nx1, ny1 } = bounds;
  if (nx <= nx0 || nx >= nx1 || ny <= ny0 || ny >= ny1) return 0;
  const bw = Math.max(1e-6, nx1 - nx0);
  const bh = Math.max(1e-6, ny1 - ny0);
  const margin = 0.16;
  const wx = smoothstep01((nx - nx0) / (bw * margin)) * smoothstep01((nx1 - nx) / (bw * margin));
  const wy = smoothstep01((ny - ny0) / (bh * margin)) * smoothstep01((ny1 - ny) / (bh * margin));
  return wx * wy;
}

/**
 * Build a complete warped sampler combining a fitted global projection,
 * optional global Thin-Plate Spline control pins, and any number of localized
 * region-box warps (`alignment.regionWarps`).
 *
 * `lngLatToSourceUV(lng, lat)` maps any point on Earth to the exact normalized
 * coordinate [u, v] to sample in the uploaded map image.
 */
export function buildWarpedProjection(alignment) {
  const base = buildImageProjection(alignment);
  const rawPins = alignment?.pins || [];
  const tpsPoints = [];

  for (const pin of rawPins) {
    if (!pin?.targetLngLat || !pin?.sourceUV) continue;
    const baseUV = base.lngLatToImageUV(pin.targetLngLat[0], pin.targetLngLat[1]);
    if (!baseUV) continue;
    tpsPoints.push({
      id: pin.id,
      baseU: baseUV[0],
      baseV: baseUV[1],
      du: pin.sourceUV[0] - baseUV[0],
      dv: pin.sourceUV[1] - baseUV[1]
    });
  }

  const warp = fitWarpField(tpsPoints, alignment?.warpStiffness ?? 0.0005);

  // Compile localized box-scoped warps in normalized map space [nx, ny].
  const compiledRegions = [];
  for (const rw of alignment?.regionWarps || []) {
    if (!rw?.bounds || !rw.pins?.length) continue;
    const pts = [];
    let hasMovement = false;
    for (const pin of rw.pins) {
      if (!pin?.targetLngLat) continue;
      const nm = base.lngLatToNormalizedMap(pin.targetLngLat[0], pin.targetLngLat[1]);
      if (!nm) continue;
      const du = Number(pin.du) || 0;
      const dv = Number(pin.dv) || 0;
      if (Math.abs(du) > 1e-6 || Math.abs(dv) > 1e-6) hasMovement = true;
      pts.push({ baseU: nm[0], baseV: nm[1], du, dv });
    }
    if (!pts.length || !hasMovement) continue;
    // Scale RBF radius / stiffness cleanly to the region box dimensions.
    const bw = Math.max(0.01, rw.bounds.nx1 - rw.bounds.nx0);
    const bh = Math.max(0.01, rw.bounds.ny1 - rw.bounds.ny0);
    const boxScale = Math.max(bw, bh);
    const normPts = pts.map((p) => ({
      baseU: (p.baseU - rw.bounds.nx0) / bw,
      baseV: (p.baseV - rw.bounds.ny0) / bh,
      du: p.du,
      dv: p.dv
    }));
    const field = fitWarpField(normPts, rw.stiffness ?? Math.max(1e-5, 0.0004 * boxScale));
    compiledRegions.push({ bounds: rw.bounds, bw, bh, field });
  }

  const hasAnyWarp = warp.pinCount > 0 || compiledRegions.length > 0;

  function evalTotalDelta(baseU, baseV, nm) {
    let du = 0;
    let dv = 0;
    if (warp.pinCount > 0) {
      const [gdu, gdv] = warp.evalDelta(baseU, baseV);
      du += gdu;
      dv += gdv;
    }
    if (compiledRegions.length > 0 && nm) {
      const nx = nm[0];
      const ny = nm[1];
      for (let i = 0; i < compiledRegions.length; i++) {
        const reg = compiledRegions[i];
        const w = regionBoxWeight(nx, ny, reg.bounds);
        if (w <= 0) continue;
        const [ldu, ldv] = reg.field.evalDelta(
          (nx - reg.bounds.nx0) / reg.bw,
          (ny - reg.bounds.ny0) / reg.bh
        );
        du += w * ldu;
        dv += w * ldv;
      }
    }
    return [du, dv];
  }

  function lngLatToSourceUV(lng, lat) {
    const nm = base.lngLatToNormalizedMap(lng, lat);
    if (!nm) return null;
    const baseUV = base.lngLatToImageUV(lng, lat);
    if (!baseUV) return null;
    if (!hasAnyWarp) return baseUV;
    const [du, dv] = evalTotalDelta(baseUV[0], baseUV[1], nm);
    return [baseUV[0] + du, baseUV[1] + dv];
  }

  /**
   * Approximate inverse: given a point on the uploaded image, recover the
   * corresponding Earth (lng, lat) via fixed-point iteration on the warp field.
   */
  function sourceUVToLngLat(u, v) {
    if (!hasAnyWarp) return base.imageUVToLngLat(u, v);
    let bu = u;
    let bv = v;
    for (let iter = 0; iter < 6; iter++) {
      const ll = base.imageUVToLngLat(bu, bv);
      const nm = ll ? base.lngLatToNormalizedMap(ll[0], ll[1]) : null;
      const [du, dv] = evalTotalDelta(bu, bv, nm);
      const errU = (bu + du) - u;
      const errV = (bv + dv) - v;
      bu -= errU * 0.8;
      bv -= errV * 0.8;
      if (Math.hypot(errU, errV) < 1e-5) break;
    }
    return base.imageUVToLngLat(bu, bv);
  }

  return {
    base,
    warp,
    lngLatToSourceUV,
    sourceUVToLngLat,
    hasWarp: hasAnyWarp
  };
}

/**
 * Generate a regular distortion control grid of pins across the projected globe
 * so the user can grab and bend any region smoothly like a warp mesh.
 */
export function createWarpMeshPins(alignment, cols = 5, rows = 3) {
  const base = buildImageProjection(alignment);
  const pins = [];
  const minLat = Math.max(base.minLat + 8, -72);
  const maxLat = Math.min(base.maxLat - 8, 76);
  for (let r = 0; r < rows; r++) {
    const lat = maxLat - (maxLat - minLat) * (rows === 1 ? 0.5 : r / (rows - 1));
    for (let c = 0; c < cols; c++) {
      const dLng = -150 + (300 * c) / Math.max(1, cols - 1);
      let lng = base.centralMeridian + dLng;
      while (lng > 180) lng -= 360;
      while (lng < -180) lng += 360;
      const uv = base.lngLatToImageUV(lng, lat);
      if (!uv) continue;
      pins.push({
        id: `grid-${r}-${c}`,
        label: `${Math.round(lat)}°, ${Math.round(lng)}°`,
        targetLngLat: [lng, lat],
        sourceUV: [uv[0], uv[1]],
        fromGrid: true
      });
    }
  }
  return pins;
}

/**
 * Create an interior lattice of localized control pins inside a user-selected
 * region box (`bounds = { nx0, ny0, nx1, ny1 }` in normalized map space).
 */
export function createRegionBoxPins(alignment, bounds, cols = 3, rows = 3) {
  const base = buildImageProjection(alignment);
  const { nx0, ny0, nx1, ny1 } = bounds;
  const bw = nx1 - nx0;
  const bh = ny1 - ny0;
  const pins = [];

  // Place interior grid at 22%..78% so every seeded pin sits inside full C1 weight.
  for (let r = 0; r < rows; r++) {
    const fy = rows === 1 ? 0.5 : 0.22 + (0.56 * r) / (rows - 1);
    const ny = ny0 + fy * bh;
    for (let c = 0; c < cols; c++) {
      const fx = cols === 1 ? 0.5 : 0.22 + (0.56 * c) / (cols - 1);
      const nx = nx0 + fx * bw;
      const uv = [base.crop.x + nx * base.crop.w, base.crop.y + ny * base.crop.h];
      const ll = base.imageUVToLngLat(uv[0], uv[1]);
      if (!ll) continue;
      pins.push({
        id: `rpin-${r}-${c}-${Date.now().toString(36)}`,
        targetLngLat: ll,
        du: 0,
        dv: 0
      });
    }
  }
  return pins;
}

/**
 * Render the warped uploaded image into an equirectangular RGBA buffer
 * (width × height) so it can be displayed directly on the 3D globe or
 * sampled cleanly by the polity extraction pipeline.
 */
export function warpImageToEquirectangular(sourceRgba, srcW, srcH, alignment, outW = 720, outH = 360, landMask = null) {
  const warped = buildWarpedProjection(alignment);
  const out = new Uint8ClampedArray(outW * outH * 4);
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let row = 0; row < outH; row++) {
    const lat = 90 - ((row + 0.5) / outH) * 180;
    const rowOff = row * outW;
    for (let col = 0; col < outW; col++) {
      const idx = rowOff + col;
      if (landMask && !landMask.land[idx]) continue;
      const lng = -180 + ((col + 0.5) / outW) * 360;
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const fx = uv[0] * maxX;
      const fy = uv[1] * maxY;
      if (fx < 0 || fx > maxX || fy < 0 || fy > maxY) continue;
      const sx = Math.round(fx);
      const sy = Math.round(fy);
      const sOff = (sy * srcW + sx) * 4;
      const dOff = idx * 4;
      out[dOff] = sourceRgba[sOff];
      out[dOff + 1] = sourceRgba[sOff + 1];
      out[dOff + 2] = sourceRgba[sOff + 2];
      out[dOff + 3] = sourceRgba[sOff + 3];
    }
  }
  return out;
}
