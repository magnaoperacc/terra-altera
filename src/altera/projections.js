import {
  geoEquirectangular,
  geoMercator,
  geoNaturalEarth1,
  geoEqualEarth
} from 'd3-geo';
import {
  geoRobinson,
  geoWinkel3,
  geoVanDerGrinten,
  geoMiller,
  geoMollweide,
  geoEckert4,
  geoKavrayskiy7,
  geoCylindricalEqualArea
} from 'd3-geo-projection';

/**
 * Global world projections supported by Terra Altera's detector, distortion
 * alignment stage, and 2D map renderer. Every projection has an analytic
 * forward and inverse transform in d3-geo / d3-geo-projection.
 */
export const ALTERA_PROJECTIONS = {
  robinson: {
    id: 'robinson',
    label: 'Robinson',
    family: 'oval',
    make: geoRobinson,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  equirectangular: {
    id: 'equirectangular',
    label: 'Equirectangular',
    family: 'rectangular',
    make: geoEquirectangular,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  miller: {
    id: 'miller',
    label: 'Miller Cylindrical',
    family: 'rectangular',
    make: geoMiller,
    minLatLimit: -85,
    maxLatLimit: 85
  },
  mercator: {
    id: 'mercator',
    label: 'Mercator',
    family: 'rectangular',
    make: geoMercator,
    minLatLimit: -85,
    maxLatLimit: 85
  },
  naturalEarth: {
    id: 'naturalEarth',
    label: 'Natural Earth',
    family: 'oval',
    make: geoNaturalEarth1,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  winkel3: {
    id: 'winkel3',
    label: 'Winkel Tripel',
    family: 'oval',
    make: geoWinkel3,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  equalEarth: {
    id: 'equalEarth',
    label: 'Equal Earth',
    family: 'oval',
    make: geoEqualEarth,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  kavrayskiy7: {
    id: 'kavrayskiy7',
    label: 'Kavrayskiy VII',
    family: 'oval',
    make: geoKavrayskiy7,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  mollweide: {
    id: 'mollweide',
    label: 'Mollweide',
    family: 'oval',
    make: geoMollweide,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  eckert4: {
    id: 'eckert4',
    label: 'Eckert IV',
    family: 'oval',
    make: geoEckert4,
    minLatLimit: -90,
    maxLatLimit: 90
  },
  cylindricalEqualArea: {
    id: 'cylindricalEqualArea',
    label: 'Gall-Peters / Equal-Area',
    family: 'rectangular',
    make: () => geoCylindricalEqualArea().parallel(45),
    minLatLimit: -90,
    maxLatLimit: 90
  },
  vanDerGrinten: {
    id: 'vanDerGrinten',
    label: 'Van der Grinten',
    family: 'circular',
    make: geoVanDerGrinten,
    minLatLimit: -85,
    maxLatLimit: 85
  }
};

export const ALTERA_PROJECTION_IDS = Object.keys(ALTERA_PROJECTIONS);

export const DEFAULT_ALIGNMENT = {
  projection: 'robinson',
  centralMeridian: 0,
  minLat: -90,
  maxLat: 90,
  crop: { x: 0, y: 0, w: 1, h: 1 },
  rotationDeg: 0,
  pins: [],
  regionWarps: [],
  warpStiffness: 0.0005
};

/** Wrap any longitude in degrees to [-180, 180). */
export function wrapLng(lng) {
  let x = ((lng + 180) % 360 + 360) % 360 - 180;
  if (x === -180 && lng > 0) x = 180;
  return x;
}

export function clampLat(lat, minLat = -90, maxLat = 90) {
  return Math.max(minLat, Math.min(maxLat, lat));
}

/**
 * Compute the unrotated projection extent in raw d3 coordinates for a given
 * projection spec and latitude band [minLat, maxLat]. Cached per (id, minLat, maxLat).
 */
const extentCache = new Map();

export function projectionRawExtent(projectionId, minLat = -90, maxLat = 90) {
  const spec = ALTERA_PROJECTIONS[projectionId] || ALTERA_PROJECTIONS.robinson;
  const lo = Math.max(spec.minLatLimit, Math.min(spec.maxLatLimit - 1, Math.round(minLat * 10) / 10));
  const hi = Math.min(spec.maxLatLimit, Math.max(lo + 1, Math.round(maxLat * 10) / 10));
  const key = `${spec.id}|${lo}|${hi}`;
  if (extentCache.has(key)) return extentCache.get(key);

  const p = spec.make().scale(1).translate([0, 0]).rotate([0, 0]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const consider = (lng, lat) => {
    const pt = p([lng, lat]);
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return;
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
  };

  // Sample outer perimeter densely: ±179.99° meridians + minLat/maxLat parallels + equator.
  const latSteps = 72;
  for (let i = 0; i <= latSteps; i++) {
    const lat = lo + (hi - lo) * (i / latSteps);
    consider(-179.999, lat);
    consider(179.999, lat);
    consider(0, lat);
  }
  const lngSteps = 72;
  for (let i = 0; i <= lngSteps; i++) {
    const lng = -179.999 + 359.998 * (i / lngSteps);
    consider(lng, lo);
    consider(lng, hi);
    if (lo <= 0 && hi >= 0) consider(lng, 0);
  }

  const extent = {
    minX, maxX, minY, maxY,
    width: Math.max(1e-6, maxX - minX),
    height: Math.max(1e-6, maxY - minY),
    minLat: lo,
    maxLat: hi
  };
  if (extentCache.size > 512) extentCache.clear();
  extentCache.set(key, extent);
  return extent;
}

/**
 * Build a complete forward & inverse transform between Earth (lng, lat) and
 * normalized image UV coordinates [0..1, 0..1] for a given alignment config.
 */
export function buildImageProjection(config = {}) {
  const spec = ALTERA_PROJECTIONS[config.projection] || ALTERA_PROJECTIONS.robinson;
  const centralMeridian = Number.isFinite(config.centralMeridian) ? config.centralMeridian : 0;
  const crop = config.crop || DEFAULT_ALIGNMENT.crop;
  const cx = Number.isFinite(crop.x) ? crop.x : 0;
  const cy = Number.isFinite(crop.y) ? crop.y : 0;
  const cw = Math.max(0.02, Number.isFinite(crop.w) ? crop.w : 1);
  const ch = Math.max(0.02, Number.isFinite(crop.h) ? crop.h : 1);
  const rotRad = ((Number(config.rotationDeg) || 0) * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const centerU = cx + cw * 0.5;
  const centerV = cy + ch * 0.5;

  const extent = projectionRawExtent(
    spec.id,
    Number.isFinite(config.minLat) ? config.minLat : spec.minLatLimit,
    Number.isFinite(config.maxLat) ? config.maxLat : spec.maxLatLimit
  );

  // Use zero-rotated unit projection and wrap relative longitude explicitly so
  // seam behavior is deterministic and exact for all central meridians.
  const rawProj = spec.make().scale(1).translate([0, 0]).rotate([0, 0]);

  function lngLatToNormalizedMap(lng, lat) {
    if (lat < extent.minLat - 1e-4 || lat > extent.maxLat + 1e-4) return null;
    const clampedLat = clampLat(lat, extent.minLat, extent.maxLat);
    let dLng = wrapLng(lng - centralMeridian);
    if (dLng <= -180) dLng = -179.9999;
    if (dLng >= 180) dLng = 179.9999;
    const pt = rawProj([dLng, clampedLat]);
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
    return [
      (pt[0] - extent.minX) / extent.width,
      (pt[1] - extent.minY) / extent.height
    ];
  }

  function lngLatToImageUV(lng, lat) {
    const nm = lngLatToNormalizedMap(lng, lat);
    if (!nm) return null;
    let u = cx + nm[0] * cw;
    let v = cy + nm[1] * ch;
    if (rotRad !== 0) {
      const du = u - centerU;
      const dv = v - centerV;
      u = centerU + du * cosR - dv * sinR;
      v = centerV + du * sinR + dv * cosR;
    }
    return [u, v];
  }

  function imageUVToLngLat(u, v) {
    let uu = u;
    let vv = v;
    if (rotRad !== 0) {
      const du = uu - centerU;
      const dv = vv - centerV;
      uu = centerU + du * cosR + dv * sinR;
      vv = centerV - du * sinR + dv * cosR;
    }
    const nx = (uu - cx) / cw;
    const ny = (vv - cy) / ch;
    if (nx < -0.002 || nx > 1.002 || ny < -0.002 || ny > 1.002) return null;
    const rx = extent.minX + nx * extent.width;
    const ry = extent.minY + ny * extent.height;
    const inv = rawProj.invert?.([rx, ry]);
    if (!inv || !Number.isFinite(inv[0]) || !Number.isFinite(inv[1])) return null;
    const [dLng, lat] = inv;
    if (dLng < -180.5 || dLng > 180.5) return null;
    if (lat < extent.minLat - 0.5 || lat > extent.maxLat + 0.5) return null;
    // Verify round-trip so points outside curved oval flanks are rejected cleanly.
    const check = rawProj([clampLat(dLng, -179.999, 179.999), clampLat(lat, extent.minLat, extent.maxLat)]);
    if (!check || !Number.isFinite(check[0]) || !Number.isFinite(check[1])) return null;
    const err = Math.hypot(check[0] - rx, check[1] - ry);
    if (err > extent.width * 0.012) return null;
    return [wrapLng(dLng + centralMeridian), clampLat(lat, extent.minLat, extent.maxLat)];
  }

  /**
   * Trace the outer boundary of the projected Earth in normalized image UV
   * coordinates (for rendering the live projection frame overlay).
   */
  function sphereOutlineUV(steps = 72) {
    const ring = [];
    // Left flank: north -> south
    for (let i = 0; i <= steps; i++) {
      const lat = extent.maxLat - (extent.maxLat - extent.minLat) * (i / steps);
      const uv = lngLatToImageUV(wrapLng(centralMeridian - 179.999), lat);
      if (uv) ring.push(uv);
    }
    // Bottom parallel: west -> east
    for (let i = 1; i <= steps; i++) {
      const dLng = -179.999 + 359.998 * (i / steps);
      const uv = lngLatToImageUV(wrapLng(centralMeridian + dLng), extent.minLat);
      if (uv) ring.push(uv);
    }
    // Right flank: south -> north
    for (let i = 1; i <= steps; i++) {
      const lat = extent.minLat + (extent.maxLat - extent.minLat) * (i / steps);
      const uv = lngLatToImageUV(wrapLng(centralMeridian + 179.999), lat);
      if (uv) ring.push(uv);
    }
    // Top parallel: east -> west
    for (let i = 1; i <= steps; i++) {
      const dLng = 179.999 - 359.998 * (i / steps);
      const uv = lngLatToImageUV(wrapLng(centralMeridian + dLng), extent.maxLat);
      if (uv) ring.push(uv);
    }
    return ring;
  }

  return {
    spec,
    centralMeridian,
    crop: { x: cx, y: cy, w: cw, h: ch },
    minLat: extent.minLat,
    maxLat: extent.maxLat,
    rotationDeg: Number(config.rotationDeg) || 0,
    extent,
    aspectRatio: extent.width / extent.height,
    lngLatToNormalizedMap,
    lngLatToImageUV,
    imageUVToLngLat,
    sphereOutlineUV
  };
}
