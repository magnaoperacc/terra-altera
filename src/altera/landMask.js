// ---------------------------------------------------------------------------
// Earth reference land mask & country-ID rasterizer.
//
// Pure JavaScript scanline rasterization (zero DOM/Canvas requirement) so it
// works identically in the browser, Web Workers, and Node.js test suites.
// ---------------------------------------------------------------------------

function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

/**
 * Scanline-fill a single GeoJSON polygon (outer ring + holes) into an
 * equirectangular grid of dimensions (width × height) covering
 * lng ∈ [-180, 180], lat ∈ [90, -90] (row 0 = north pole).
 */
function rasterizePolygon(polygon, width, height, target, value, partTarget = null, partValue = -1) {
  // Compute polygon bounding box in grid coordinates to avoid scanning empty rows.
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  const outer = polygon[0];
  if (!outer || outer.length < 3) return;
  for (let i = 0; i < outer.length; i++) {
    const lng = outer[i][0];
    const lat = outer[i][1];
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const rowStart = Math.max(0, Math.floor(((90 - maxLat) / 180) * height));
  const rowEnd = Math.min(height - 1, Math.ceil(((90 - minLat) / 180) * height));
  if (rowEnd < rowStart) return;

  const xs = [];
  for (let row = rowStart; row <= rowEnd; row++) {
    const lat = 90 - ((row + 0.5) / height) * 180;
    xs.length = 0;

    for (let r = 0; r < polygon.length; r++) {
      const ring = polygon[r];
      const n = ring.length;
      if (n < 3) continue;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const y0 = ring[j][1];
        const y1 = ring[i][1];
        if ((y0 > lat) === (y1 > lat)) continue;
        const x0 = ring[j][0];
        const x1 = ring[i][0];
        // Skip antimeridian wrap jumps (rare in Natural Earth, already split at ±180).
        if (Math.abs(x1 - x0) > 180) continue;
        const x = x0 + ((lat - y0) * (x1 - x0)) / (y1 - y0);
        xs.push(x);
      }
    }

    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const rowOffset = row * width;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const col0 = Math.max(0, Math.floor(((xs[k] + 180) / 360) * width));
      const col1 = Math.min(width - 1, Math.floor(((xs[k + 1] + 180) / 360) * width));
      for (let col = col0; col <= col1; col++) {
        const idx = rowOffset + col;
        target[idx] = value;
        if (partTarget) partTarget[idx] = partValue;
      }
    }
  }
}

const maskCache = new Map();

/**
 * Build an equirectangular Earth land mask and per-cell country index grid
 * from Terra Cognita's loaded `countries` regions array.
 *
 * Returns:
 *   {
 *     width, height,
 *     land: Uint8Array (0 = ocean, 1 = land),
 *     countryIndex: Int16Array (-1 = ocean, 0..N-1 = index in regions),
 *     partIndex: Int32Array (-1 = ocean, 0..numParts-1 = unique Natural Earth polygon ID),
 *     numParts: number,
 *     names: string[],
 *     coast: Uint8Array (1 = land cell adjacent to ocean)
 *   }
 */
export function buildEarthLandMask(regions, width = 720, height = 360) {
  const cacheKey = `${regions.length}|${width}x${height}`;
  if (maskCache.has(cacheKey)) return maskCache.get(cacheKey);

  const total = width * height;
  const land = new Uint8Array(total);
  const countryIndex = new Int16Array(total);
  countryIndex.fill(-1);
  const partIndex = new Int32Array(total);
  partIndex.fill(-1);
  const names = regions.map((r) => r.name || r.key);
  let nextPartId = 0;

  for (let idx = 0; idx < regions.length; idx++) {
    const geom = regions[idx]?.feature?.geometry;
    const polys = polygonsOf(geom);
    for (let p = 0; p < polys.length; p++) {
      rasterizePolygon(polys[p], width, height, countryIndex, idx, partIndex, nextPartId++);
    }
  }

  for (let i = 0; i < total; i++) {
    if (countryIndex[i] >= 0) land[i] = 1;
  }

  // Compute 4-connected coastline mask (land pixels touching ocean).
  const coast = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const up = y > 0 ? (y - 1) * width : row;
    const dn = y + 1 < height ? (y + 1) * width : row;
    for (let x = 0; x < width; x++) {
      if (!land[row + x]) continue;
      const xl = x === 0 ? width - 1 : x - 1;
      const xr = x === width - 1 ? 0 : x + 1;
      if (!land[row + xl] || !land[row + xr] || !land[up + x] || !land[dn + x]) {
        coast[row + x] = 1;
      }
    }
  }

  const result = { width, height, land, countryIndex, partIndex, numParts: nextPartId, names, coast };
  if (maskCache.size > 8) maskCache.clear();
  maskCache.set(cacheKey, result);
  return result;
}

/** Sample whether a (lng, lat) coordinate is Earth land in a mask. */
export function isEarthLand(mask, lng, lat) {
  const col = Math.max(0, Math.min(mask.width - 1, Math.floor(((lng + 180) / 360) * mask.width)));
  const row = Math.max(0, Math.min(mask.height - 1, Math.floor(((90 - lat) / 180) * mask.height)));
  return mask.land[row * mask.width + col] === 1;
}

/**
 * Extract simplified Earth coastline polylines from `regions` for crisp
 * alignment overlay rendering in any projection (drops ±180 seam closures).
 */
export function extractCoastlineSegments(regions, minStepDeg = 0.35) {
  const lines = [];
  for (const r of regions) {
    const polys = polygonsOf(r?.feature?.geometry);
    for (const poly of polys) {
      const ring = poly[0];
      if (!ring || ring.length < 3) continue;
      let current = [];
      for (let i = 0; i < ring.length; i++) {
        const pt = ring[i];
        if (current.length > 0) {
          const prev = current[current.length - 1];
          const seam = Math.abs(Math.abs(prev[0]) - 180) < 0.01 && Math.abs(Math.abs(pt[0]) - 180) < 0.01;
          const jump = Math.abs(pt[0] - prev[0]) > 180;
          if (seam || jump) {
            if (current.length > 1) lines.push(current);
            current = [pt];
            continue;
          }
          if (i < ring.length - 1 && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < minStepDeg) {
            continue;
          }
        }
        current.push(pt);
      }
      if (current.length > 1) lines.push(current);
    }
  }
  return lines;
}
