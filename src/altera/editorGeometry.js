import { feature, merge, mesh } from 'topojson-client';
import { loadData } from '../geo.js';
import { latToWorldY, lngToWorldX } from './editorView.js';

// ---------------------------------------------------------------------------
// Real vector outlines for the editor map — land, lakes, provinces — as Path2D
// objects in the editor's world units. Each shape keeps three levels of detail
// and a bounding box, so a frame only draws what it can show.
// ---------------------------------------------------------------------------

// Simplification tolerances in world units (radians); 0 is full detail.
const TOLERANCES = [0.0016, 0.00025, 0];

function project(line) {
  const out = new Float64Array(line.length * 2);
  for (let i = 0; i < line.length; i++) {
    out[i * 2] = lngToWorldX(line[i][0]);
    out[i * 2 + 1] = latToWorldY(Math.max(-90, Math.min(90, line[i][1])));
  }
  return out;
}

/** Douglas–Peucker over flat [x, y, …] points; returns the kept indices. */
function simplify(points, tolerance) {
  const n = points.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = points[a * 2], ay = points[a * 2 + 1];
    const dx = points[b * 2] - ax, dy = points[b * 2 + 1] - ay;
    const len = dx * dx + dy * dy;
    let worst = tolerance * tolerance, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i * 2] - ax, py = points[i * 2 + 1] - ay;
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const ex = px - t * dx, ey = py - t * dy;
      const d = ex * ex + ey * ey;
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return keep;
}

function makeShape(lines, closed) {
  const flats = lines.filter((l) => l.length > 1).map(project);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of flats) {
    for (let i = 0; i < p.length; i += 2) {
      if (p[i] < box[0]) box[0] = p[i];
      if (p[i] > box[2]) box[2] = p[i];
      if (p[i + 1] < box[1]) box[1] = p[i + 1];
      if (p[i + 1] > box[3]) box[3] = p[i + 1];
    }
  }
  const levels = [];
  const path = (level) => {
    if (levels[level]) return levels[level];
    const out = new Path2D();
    for (const p of flats) {
      const keep = TOLERANCES[level] ? simplify(p, TOLERANCES[level]) : null;
      out.moveTo(p[0], p[1]);
      for (let i = 1; i < p.length / 2; i++) if (!keep || keep[i]) out.lineTo(p[i * 2], p[i * 2 + 1]);
      if (closed) out.closePath();
    }
    return (levels[level] = out);
  };
  return { box, path };
}

const polygonsOf = (g) => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);

/**
 * One path of every shape inside `bounds`, at the detail `k` px/unit deserves,
 * skipping shapes under `minSize` px across.
 */
export function visiblePath(shapes, bounds, k, minSize = 0.5) {
  let level = 0;
  while (level < TOLERANCES.length - 1 && TOLERANCES[level] * k > 0.7) level++;
  const out = new Path2D();
  for (const s of shapes) {
    const [x0, y0, x1, y1] = s.box;
    if (x1 < bounds[0] || x0 > bounds[2] || y1 < bounds[1] || y0 > bounds[3]) continue;
    if (Math.max(x1 - x0, y1 - y0) * k < minSize) continue;
    out.addPath(s.path(level));
  }
  return out;
}

let base = null;

/** Dissolved land and larger lakes: { land: shape[], lakes: shape[] }. */
export function loadBaseShapes() {
  if (!base) {
    base = Promise.all([loadData('countries'), loadData('lakes').catch(() => null)]).then(([countries, lakes]) => {
      const land = countries.type === 'Topology'
        ? merge(countries, countries.objects.geography.geometries).coordinates
        : countries.features.flatMap((f) => polygonsOf(f.geometry));
      const lakeFeatures = !lakes ? [] : (lakes.type === 'Topology' ? feature(lakes, lakes.objects.geography) : lakes).features;
      return {
        land: land.map((poly) => makeShape(poly, true)),
        lakes: lakeFeatures
          .filter((f) => (f.properties.area_sqkm || 0) >= 1000)
          .flatMap((f) => polygonsOf(f.geometry).map((poly) => makeShape(poly, true)))
      };
    }).catch((error) => { base = null; throw error; });
  }
  return base;
}

/** Shared province borders, split by whether they are also national ones today. */
export function buildProvinceLines(topology) {
  if (topology?.type !== 'Topology') return { internal: [], national: [] };
  const object = topology.objects.geography;
  const lines = (test) => mesh(topology, object, (a, b) => a !== b && test(a.properties.adm0_a3 === b.properties.adm0_a3))
    .coordinates.map((line) => makeShape([line], false));
  return { internal: lines((same) => same), national: lines((same) => !same) };
}

/** Path2D for one province region, in full detail. */
export function provinceShape(region) {
  return makeShape(polygonsOf(region.feature.geometry).flat(), true);
}
