import clipping from 'polygon-clipping';

export const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export const multi = (geometry) => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
export const geometry = (coordinates) => ({ type: 'MultiPolygon', coordinates });
export const rectangle = ([x0, y0, x1, y1]) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
export const intersect = (a, b) => a.length && b.length ? clipping.intersection(a, b) : [];
export const subtract = (a, b) => a.length && b.length ? clipping.difference(a, b) : a;
export const union = (shapes) => shapes.reduce((a, b) => b.length ? clipping.union(a, b) : a, []);
export const area = (polygons) => polygons.reduce((total, rings) => total + rings.reduce((sum, ring, i) => {
  let a = 0;
  for (let j = 1; j < ring.length; j++) a += ring[j - 1][0] * ring[j][1] - ring[j][0] * ring[j - 1][1];
  return sum + Math.abs(a / 2) * (i ? -1 : 1);
}, 0), 0);

// Deterministic ordering without rounding away small regions. Clipping has
// already normalized winding; rotate rings to their smallest coordinate.
export function canonical(polygons) {
  const ring = (points) => {
    const open = points.slice(0, -1);
    let first = 0;
    open.forEach((p, i) => { if (p[0] < open[first][0] || (p[0] === open[first][0] && p[1] < open[first][1])) first = i; });
    const ordered = [...open.slice(first), ...open.slice(0, first)];
    return [...ordered, ordered[0]];
  };
  const order = (a, b) => compare(JSON.stringify(a), JSON.stringify(b));
  return polygons.map(p => [ring(p[0]), ...p.slice(1).map(ring).sort(order)]).sort(order);
}

/** Fail closed: neither precedence nor a missing upstream polity invents an
 * owner. Every requested year must cover the supplied land mask completely.
 * Area is planar square degrees, used only for geometry QA (not public data).
 */
export function assertTiling(shapes, land, label, tolerance = 1e-8) {
  let covered = [];
  for (const shape of shapes) {
    if (area(shape) <= 0) throw new Error(`${label}: empty or collapsed region`);
    if (area(intersect(covered, shape)) > tolerance) throw new Error(`${label}: overlapping owners`);
    covered = union([covered, shape]);
  }
  if (area(subtract(land, covered)) > tolerance) throw new Error(`${label}: unowned land gap`);
  if (area(subtract(covered, land)) > tolerance) throw new Error(`${label}: open-water spill`);
}

/** Overlay creates polygon faces, but clipping deliberately drops collinear
 * vertices. Insert T-junctions on BOTH sides before topology() so a long edge
 * and its two shorter neighbours share arcs (and renderer subdivision points).
 * This fixture-first implementation uses a bounded all-vertex segment scan.
 */
export function nodeVertices(features) {
  const points = [...new Map(features.flatMap(f => multi(f.geometry).flat(2)).map(p => [JSON.stringify(p), p])).values()];
  return features.map(f => ({ ...f, geometry: geometry(multi(f.geometry).map(p => p.map(r => {
    const result = [];
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i], dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
      if (!length2) continue;
      const interior = [];
      for (const p of points) {
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2;
        if (t > 0 && t < 1 && Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) < 1e-10) interior.push({ p, t });
      }
      result.push(a, ...interior.sort((a, b) => a.t - b.t).map(v => v.p));
    }
    return [...result, result[0]];
  }))) }));
}
