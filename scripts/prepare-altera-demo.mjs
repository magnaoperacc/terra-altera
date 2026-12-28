// Records what Terra Altera really does to the landing page's example map.
//
// The homepage demo replays an import. Running the import there would cost the
// visitor megabytes of reference geography before they asked for anything, so
// this runs the app's own detector, region-box fit and extractor once, here,
// and writes the results in source-image pixels. Every number the demo shows
// comes from this file; none is typed in by hand.
//
// Run with `npm run prepare:demo` after changing the engine or the example map.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { geoArea, geoPath, geoTransform } from 'd3-geo';
import { topology } from 'topojson-server';
import { presimplify, simplify } from 'topojson-simplify';
import { feature, merge } from 'topojson-client';
import { decodeDataset, toRegions } from '../src/geo.js';
import { buildEarthLandMask } from '../src/altera/landMask.js';
import { detectMapProjection } from '../src/altera/detectProjection.js';
import { autoDistortRegionBox } from '../src/altera/autoDistort.js';
import { extractPolitiesFromMap } from '../src/altera/polityExtract.js';
import { ALTERA_PROJECTIONS, wrapLng } from '../src/altera/projections.js';
import { vectorizePolityDocument } from '../src/altera/vectorize.js';
import { buildWarpedProjection, createRegionBoxPins } from '../src/altera/warp.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path));
const OUT = 'src/site/altera-demo.json';

// Names are the visitor's to type in the app, so they are supplied here; each
// is tied to its extracted polity by a point that must fall inside it.
const NAMED = [
  { name: 'Dar al-Islam', at: [14, 22] },
  { name: 'China & her colonies', at: [104, 33] },
  { name: 'Hodenosaunee League', at: [-102, 47] },
  { name: 'Travancori League', at: [22, -25] }
];
const EUROPE = { nx0: 0.42, ny0: 0.08, nx1: 0.6, ny1: 0.33 };
const PULL = { du: 0.026, dv: -0.034 }; // how far the demo drags the middle pin

/** Just enough PNG for the checked-in examples: 8-bit RGBA, not interlaced. */
function decodePng(buf) {
  let width = 0;
  let height = 0;
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + size);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error('Expected an 8-bit RGBA PNG.');
    }
    if (type === 'IDAT') idat.push(body);
    p += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const rgba = new Uint8ClampedArray(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const a = x > 3 ? rgba[i - 4] : 0;
      const b = y ? rgba[i - stride] : 0;
      const c = x > 3 && y ? rgba[i - stride - 4] : 0;
      let guess = 0;
      if (filter === 1) guess = a;
      else if (filter === 2) guess = b;
      else if (filter === 3) guess = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rgba[i] = (raw[y * (stride + 1) + 1 + x] + guess) & 255;
    }
  }
  return { width, height, rgba };
}

const image = decodePng(read('public/examples/years-of-rice-and-salt.png'));
const W = image.width;
const H = image.height;
const countries = toRegions(
  decodeDataset(JSON.parse(read('public/data/ne_10m_admin_0_countries_dissolved.topo.json'))), 'countries'
);
const fineMask = buildEarthLandMask(countries, 2880, 1440);

// --- 1. detection --------------------------------------------------------------
const detection = detectMapProjection(image, buildEarthLandMask(countries, 360, 180));
const best = detection.best;
// One entry per projection, worst first, so the demo ends on the winner.
const candidates = detection.candidates
  .filter((c, i, all) => all.findIndex((o) => o.projection === c.projection) === i)
  .slice(0, 4).reverse();
if (candidates.at(-1).projection !== best.projection) throw new Error('The winner must come last.');

// --- 2. the coastline, under every candidate and inside the region box ----------
let world = topology({ land: JSON.parse(read('data/source/ne_110m_admin_0_countries.geojson')) }, 1e5);
world = simplify(presimplify(world), 0.1);
const rings = merge(world, world.objects.land.geometries).coordinates
  .map((polygon) => polygon[0])
  .filter((ring) => ring.length > 4);

// Cut where a ring crosses the map's own seam; one cut list serves every
// candidate, so the demo can slide the same points between projections.
const lines = [];
for (const ring of rings) {
  let line = [];
  ring.forEach(([lng, lat], i) => {
    const jump = i && Math.abs(wrapLng(lng - best.centralMeridian) - wrapLng(ring[i - 1][0] - best.centralMeridian)) > 180;
    if (jump) { lines.push(line); line = []; }
    if (lat > -85) line.push([lng, lat]);
  });
  lines.push(line);
}
const coast = lines.filter((line) => line.length > 2);
const points = coast.flat();
const project = (alignment) => {
  const warped = buildWarpedProjection(alignment);
  return points.map(([lng, lat]) => {
    const [u, v] = warped.lngLatToSourceUV(lng, Math.max(alignment.minLat, Math.min(alignment.maxLat, lat)));
    return [u * W, v * H];
  });
};
const tenth = (n) => Math.round(n * 10) / 10;
const base = project(best);
const offsets = (alignment, digits) => project(alignment)
  .flatMap(([x, y], i) => [digits(x - base[i][0]), digits(y - base[i][1])]);
/** Only the points that move: [index, dx, dy, …]. */
const sparse = (flat) => {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) if (flat[i] || flat[i + 1]) out.push(i / 2, flat[i], flat[i + 1]);
  return out;
};
const withPins = (pins) => ({ ...best, regionWarps: [{ id: 'demo', bounds: EUROPE, pins }] });
const pins = createRegionBoxPins(best, EUROPE);
const middle = Math.floor(pins.length / 2);
const pulled = withPins(pins.map((pin, i) => (i === middle ? { ...pin, ...PULL } : pin)));
const fit = autoDistortRegionBox(image, withPins([]), fineMask, 'demo', { oceanColor: best.oceanColor });
const flatBase = buildWarpedProjection(best);
const { crop } = best;

// --- 3. extraction --------------------------------------------------------------
const doc = extractPolitiesFromMap(image, best, fineMask, { oceanColor: best.oceanColor });
const idAt = ([lng, lat]) => doc.labels[
  Math.floor((90 - lat) / 180 * doc.height) * doc.width + Math.floor((lng + 180) / 360 * doc.width)
];
const isAntarctic = (polity) => polity.territories[0] === 'Antarctica';
const groups = [
  ...NAMED.map(({ name, at }) => {
    const polity = doc.polities.find((p) => p.id === idAt(at));
    if (!polity || isAntarctic(polity)) throw new Error(`${name}: no polity at ${at}`);
    return { name, at, color: polity.color, areaKm2: polity.areaKm2, ids: [polity.id] };
  }),
  {
    name: 'Antarctica', color: '#bcbcbc',
    areaKm2: doc.polities.filter(isAntarctic).reduce((sum, p) => sum + p.areaKm2, 0),
    ids: doc.polities.filter(isAntarctic).map((p) => p.id)
  }
];

const regions = vectorizePolityDocument(doc);
let shapes = topology({ polities: { type: 'FeatureCollection', features: regions.map((r) => ({ ...r.feature, id: r.alteraId })) } }, 1e5);
shapes = simplify(presimplify(shapes), 0.2);

// d3 reads winding as "inside", and clips at the seam if it is right.
const rewind = (polygon) => polygon.map((ring, i) => {
  const small = geoArea({ type: 'Polygon', coordinates: [ring] }) < 2 * Math.PI;
  return small === (i === 0) ? ring : [...ring].reverse();
});
const { extent } = flatBase.base;
const raw = ALTERA_PROJECTIONS[best.projection].make().scale(1).translate([0, 0])
  .rotate([-best.centralMeridian, 0]).precision(0.002);
const toImage = geoTransform({
  point(x, y) {
    this.stream.point(
      (crop.x + (x - extent.minX) / extent.width * crop.w) * W,
      (crop.y + (y - extent.minY) / extent.height * crop.h) * H
    );
  }
});
const draw = geoPath({ stream: (out) => raw.stream(toImage.stream(out)) }).digits(1);
const polities = groups.map((group) => {
  const polygons = feature(shapes, {
    type: 'GeometryCollection',
    geometries: shapes.objects.polities.geometries.filter((g) => group.ids.includes(g.id))
  }).features.flatMap(({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates));
  // Specks below about four pixels only add weight at this size.
  const d = polygons.map((p) => rewind(p.filter((ring) => ring.length > 3)))
    .filter((p) => p.length)
    .map((p) => ({ type: 'Polygon', coordinates: p }))
    .filter((shape) => Math.abs(draw.area(shape)) > 4)
    .map((shape) => draw(shape)).join('');
  const at = group.at && flatBase.lngLatToSourceUV(...group.at);
  return {
    name: group.name, color: group.color, areaKm2: group.areaKm2,
    ...(at ? { at: [tenth(at[0] * W), tenth(at[1] * H)] } : {}), d
  };
});

const out = {
  width: W, height: H,
  meridian: best.centralMeridian,
  sphere: draw({ type: 'Sphere' }),
  candidates: candidates.map((c) => ({
    label: c.label, overlap: Math.round(c.iou * 100),
    ...(c === candidates.at(-1) ? {} : { offsets: offsets(c, Math.round) })
  })),
  coast: { lengths: coast.map((line) => line.length), points: base.flat().map(tenth) },
  region: {
    label: 'Europe',
    box: [
      tenth((crop.x + EUROPE.nx0 * crop.w) * W), tenth((crop.y + EUROPE.ny0 * crop.h) * H),
      tenth((EUROPE.nx1 - EUROPE.nx0) * crop.w * W), tenth((EUROPE.ny1 - EUROPE.ny0) * crop.h * H)
    ],
    pins: pins.map((pin) => {
      const [u, v] = flatBase.lngLatToSourceUV(...pin.targetLngLat);
      return [tenth(u * W), tenth(v * H)];
    }),
    middle,
    pull: [tenth(PULL.du * W), tenth(PULL.dv * H)],
    pulled: sparse(offsets(pulled, tenth)),
    fitted: sparse(offsets(withPins(fit.pins), tenth)),
    before: Math.round(fit.beforeIou * 100),
    after: Math.round(fit.afterIou * 100)
  },
  polities
};
const json = JSON.stringify(out);
writeFileSync(resolve(root, OUT), json);
console.log(`WROTE ${OUT}: ${points.length} coast points, ${(json.length / 1024).toFixed(1)} KB`);
console.log(out.candidates.map((c) => `${c.label} ${c.overlap}%`).join(' · '), '| region', out.region.before, '→', out.region.after);
for (const p of polities) console.log(p.name, p.color, `${(p.areaKm2 / 1e6).toFixed(1)}M km²`, `${(p.d.length / 1024).toFixed(1)} KB`);
