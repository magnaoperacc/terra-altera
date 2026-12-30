import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeDataset, toRegions } from '../src/geo.js';
import { buildEarthLandMask } from '../src/altera/landMask.js';
import {
  MAX_ZOOM, clampView, defaultView, latToWorldY, lngLatToScreen, screenToLngLat, viewBounds, viewZoom, zoomViewAt
} from '../src/altera/editorView.js';
import { assignProvinces, buildProvinceIndex, createPolityFromProvinces } from '../src/altera/provinces.js';
import { UNMAPPED, buildCoastSource, buildRenderGrid, computePolityLabels, rasterizeView, refreshRenderGrid } from '../src/altera/editorRaster.js';
import { deserializeAlteraWorld, serializeAlteraWorld } from '../src/altera/storage.js';
import { vectorizePolityDocument } from '../src/altera/vectorize.js';
import { computePolityStats, selectPolitiesByBoxColor } from '../src/altera/polityExtract.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

// 1. The pointer always names the spot drawn under it, whatever shape the frame is.
for (const [w, h] of [[1044, 678], [1600, 420], [390, 640], [700, 700]]) {
  const home = defaultView(w, h);
  const [, , , bottom] = viewBounds(home, w, h);
  assert.ok(bottom >= latToWorldY(-60) - 1e-9, 'opening view shows the inhabited world');
  for (const view of [home, zoomViewAt(home, 9, w * 0.3, h * 0.6, w, h)]) {
    for (const [sx, sy] of [[w * 0.5, h * 0.5], [w * 0.45, h * 0.4], [w * 0.6, h * 0.7]]) {
      const at = screenToLngLat(view, w, h, sx, sy);
      const [bx, by] = lngLatToScreen(view, w, h, at[0], at[1]);
      near(bx, sx, 1e-6, 'x round trip');
      near(by, sy, 1e-6, 'y round trip');
    }
  }
  // Zooming holds the point under the cursor still.
  const before = screenToLngLat(home, w, h, w * 0.55, h * 0.45);
  const zoomed = zoomViewAt(home, 6, w * 0.55, h * 0.45, w, h);
  const after = screenToLngLat(zoomed, w, h, w * 0.55, h * 0.45);
  near(after[0], before[0], 1e-6, 'zoom anchor longitude');
  near(after[1], before[1], 1e-6, 'zoom anchor latitude');
  // Neither panning nor zooming can lose the world.
  const flung = clampView({ ...zoomed, cx: 99, cy: -99 }, w, h);
  assert.ok(screenToLngLat(flung, w, h, w / 2, h / 2), 'clamped view stays on the world');
  assert.ok(viewZoom(zoomViewAt(home, 1e6, 0, 0, w, h), w, h) <= MAX_ZOOM + 1e-6);
}

// --- shared Earth fixtures -------------------------------------------------
const load = (file) => decodeDataset(JSON.parse(fs.readFileSync(new URL(`../public/data/${file}`, import.meta.url), 'utf8')));
const countries = toRegions(load('ne_10m_admin_0_countries_dissolved.topo.json'), 'countries');
const provinces = toRegions(load('ne_10m_admin_1_states_provinces_sharp.topo.json'), 'provinces');
const W = 1440, H = 720;
const mask = buildEarthLandMask(countries, W, H);
const index = buildProvinceIndex(provinces, W, H);

const countryAt = (key) => countries.findIndex((r) => r.key === key);
const provinceAt = (name, country) => provinces.findIndex((r) => (
  r.name === name && r.feature.properties.adm0_a3 === country
));
const cellsOf = (id) => {
  const out = [];
  for (let i = 0; i < index.cells.length; i++) if (index.cells[i] === id) out.push(i);
  return out;
};
const world = () => {
  const labels = new Int16Array(W * H);
  const fra = countryAt('FRA'), deu = countryAt('DEU');
  for (let i = 0; i < labels.length; i++) {
    if (mask.countryIndex[i] === fra) labels[i] = 1;
    else if (mask.countryIndex[i] === deu) labels[i] = 2;
  }
  const polity = (id, name, color) => ({ id, key: `polity_${id}`, code: `P0${id}`, name, color, autoNamed: false, territories: [] });
  const doc = { width: W, height: H, labels, nextId: 3, polities: [polity(1, 'France', '#3355aa'), polity(2, 'Germany', '#777777')] };
  doc.polities = computePolityStats(labels, doc.polities, mask);
  return doc;
};
const ringArea = (r) => {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return Math.abs(s / 2);
};
const areaOf = (region) => {
  const g = region.feature.geometry;
  return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
    .reduce((sum, poly) => sum + poly.reduce((a, r, i) => a + (i ? -1 : 1) * ringArea(r), 0), 0);
};

const bavaria = provinceAt('Bayern', 'DEU');
const saxony = provinceAt('Sachsen', 'DEU');
assert.ok(bavaria >= 0 && saxony >= 0, 'fixture provinces exist');

// 2. A province moves whole, even when an imported border runs through it.
{
  const doc = world();
  const cells = cellsOf(bavaria);
  for (const i of cells.slice(0, 20)) doc.labels[i] = 1;
  const next = assignProvinces(doc, mask, index, [bavaria], 1);
  assert.ok(cells.every((i) => next.labels[i] === 1), 'every cell of the province moved');
  assert.equal(doc.labels[cells.at(-1)], 2, 'the previous doc is untouched, for undo');
  assert.deepEqual(next.exactProvinces, [provinces[bavaria].key]);
  const outside = next.labels.reduce((n, id, i) => n + (id !== doc.labels[i] && index.cells[i] !== bavaria ? 1 : 0), 0);
  assert.equal(outside, 0, 'nothing outside the province changed');
  // 3. Moving it again is not an edit, so it cannot add an empty undo step.
  assert.equal(assignProvinces(next, mask, index, [bavaria], 1), next);
  assert.equal(assignProvinces(next, mask, index, [], 1), next);
  assert.equal(assignProvinces(next, mask, index, [bavaria], 999), next, 'unknown target is ignored');
}

// 4. Collected provinces can become a polity of their own.
{
  const { doc, polity } = createPolityFromProvinces(world(), mask, index, [bavaria, saxony], { color: '#118833' });
  const owned = doc.labels.reduce((n, id) => n + (id === polity.id ? 1 : 0), 0);
  assert.equal(owned, cellsOf(bavaria).length + cellsOf(saxony).length);
  assert.equal(polity.color, '#118833');
  const single = createPolityFromProvinces(world(), mask, index, [bavaria]);
  assert.equal(single.polity.name, 'Bayern');
}

// 5. In Studio a moved province has its real outline, and no land is lost.
{
  const opts = { baseCountries: countries, earthMask: mask, provinceRegions: provinces };
  const { doc, polity } = createPolityFromProvinces(world(), mask, index, [bavaria]);
  const regions = vectorizePolityDocument(doc, opts);
  const get = (id) => regions.find((r) => r.alteraId === id);
  const real = areaOf(provinces[bavaria]);
  near(areaOf(get(polity.id)), real, real * 1e-4, 'province keeps its real area');
  // Compared with the untouched world, which also picks up sub-cell neighbours such as Liechtenstein.
  const total = (list) => list.reduce((sum, r) => sum + areaOf(r), 0);
  const untouched = total(vectorizePolityDocument(world(), opts));
  near(total(regions), untouched, 1e-3, 'no land lost or doubled');

  // 6. Saving and reopening gives the same borders.
  const raw = JSON.parse(JSON.stringify(serializeAlteraWorld({ name: 'T', doc })));
  const restored = deserializeAlteraWorld(raw, countries, provinces);
  near(areaOf(restored.regions.find((r) => r.alteraId === polity.id)), real, real * 1e-4, 'reopened province');
  assert.equal(serializeAlteraWorld({ doc: world() }).exactProvinces, undefined, 'untouched worlds save as before');

  // 7. Painting into it afterwards wins over the remembered outline.
  const cells = cellsOf(bavaria);
  for (const i of cells.slice(0, cells.length >> 1)) doc.labels[i] = 2;
  const painted = vectorizePolityDocument(doc, opts).find((r) => r.alteraId === polity.id);
  assert.ok(areaOf(painted) < real * 0.75, 'a repainted province follows the painted border');

  // 8. A whole country moved province by province leaves no scraps behind.
  const all = provinces.map((r, i) => (r.feature.properties.adm0_a3 === 'DEU' ? i : -1)).filter((i) => i >= 0);
  const merged = vectorizePolityDocument(assignProvinces(world(), mask, index, all, 1), opts);
  assert.equal(merged.length, 1);
  near(total(merged), untouched, 1e-3, 'annexation keeps every scrap of land');
}

// 9. The renderer draws the cell under each point, in both modes.
{
  const doc = world();
  const coast = buildCoastSource(mask);
  const grid = buildRenderGrid(doc.labels, mask, coast);
  const [w, h] = [900, 600];
  const colors = [[1, [10, 20, 200]], [2, [200, 20, 10]]];
  const unmapped = [[90, 90, 90], [100, 100, 100]];
  const rgb = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
  const home = defaultView(w, h);
  const [ax, ay] = lngLatToScreen(home, w, h, 6, 48.5);
  const view = zoomViewAt(home, 8, ax, ay, w, h);
  for (const mode of [{}, { wide: true }, { land: mask.land }]) {
    const out = new Uint32Array(w * h), picked = new Uint32Array(w * h);
    rasterizeView(out, w, h, view, grid, { colors, unmapped, ...mode, selectedOut: picked, selectedId: 1 });
    const sample = (buf, lng, lat) => {
      const [x, y] = lngLatToScreen(view, w, h, lng, lat);
      return buf[Math.floor(y) * w + Math.floor(x)];
    };
    assert.deepEqual(rgb(sample(out, 2.5, 47)), [10, 20, 200], 'central France');
    assert.deepEqual(rgb(sample(out, 10, 51)), [200, 20, 10], 'central Germany');
    assert.ok(rgb(sample(out, -4, 40.5))[0] >= 90, 'Spain is unmapped');
    assert.equal(sample(out, 5.5, 41.5), 0, 'open sea is transparent');
    assert.ok(sample(picked, 2.5, 47) && !sample(picked, 10, 51), 'selection mask covers only France');
  }
  // Labels reach past the coast so a vector coastline has colour to clip.
  const rim = coast.rim.find((i) => doc.labels[coast.source[i]] === 1);
  assert.equal(grid.ids[rim], 1);
  assert.ok(grid.ids.includes(UNMAPPED));

  // A windowed refresh during a brush stroke matches a full rebuild.
  const cell = cellsOf(bavaria)[40], cx = cell % W, cy = (cell - cx) / W;
  doc.labels[cell] = 1;
  refreshRenderGrid(grid, doc.labels, mask, coast, [cx, cy, cx, cy]);
  const full = buildRenderGrid(doc.labels, mask, coast);
  assert.deepEqual(grid.ids, full.ids);
  assert.deepEqual(grid.edge, full.edge);

  // Names sit on their own land.
  for (const [id, at] of computePolityLabels(doc.labels, W, H)) {
    const i = Math.floor(((90 - at.lat) / 180) * H) * W + Math.floor(((at.lng + 180) / 360) * W);
    assert.equal(doc.labels[i], id, 'label point is inside its polity');
    assert.ok(at.span > 1 && at.room > 0);
  }

  // 10. Multi-select outlines cover every selected polity, and same-color box
  //     selection picks only polities matching the anchor's color inside the box.
  const multiOut = new Uint32Array(w * h);
  const multiPicked = new Uint32Array(w * h);
  rasterizeView(multiOut, w, h, view, grid, {
    colors, unmapped, wide: true, selectedOut: multiPicked, selectedIds: new Set([1, 2])
  });
  const sampleMulti = (lng, lat) => {
    const [x, y] = lngLatToScreen(view, w, h, lng, lat);
    return multiPicked[Math.floor(y) * w + Math.floor(x)];
  };
  assert.ok(sampleMulti(2.5, 47) > 0 && sampleMulti(10, 51) > 0, 'multi-select mask covers both France and Germany');
  assert.equal(sampleMulti(-4, 40.5), 0, 'unselected Spain stays unmasked');

  // Build a 3-polity doc: France (#3355aa), Germany (#777777), Spain (#3659ae, same blue as France).
  const boxDoc = world();
  const esp = countryAt('ESP');
  for (let i = 0; i < boxDoc.labels.length; i++) if (mask.countryIndex[i] === esp) boxDoc.labels[i] = 3;
  boxDoc.polities.push({ id: 3, key: 'polity_3', code: 'P03', name: 'Spain', color: '#3659ae', autoNamed: false, territories: [] });
  boxDoc.nextId = 4;
  const colOf = (lng) => Math.floor(((lng + 180) / 360) * W);
  const rowOf = (lat) => Math.floor(((90 - lat) / 180) * H);
  const blueMatched = selectPolitiesByBoxColor(boxDoc, mask, colOf(-8), rowOf(54), colOf(15), rowOf(38), { anchorId: 1 });
  assert.deepEqual(blueMatched.sort((a, b) => a - b), [1, 3], 'same-color box select picks France and Spain, excluding grey Germany');
  const greyMatched = selectPolitiesByBoxColor(boxDoc, mask, colOf(-8), rowOf(54), colOf(15), rowOf(38), { anchorId: 2 });
  assert.deepEqual(greyMatched, [2], 'anchoring on grey Germany selects only Germany');
}

console.log('PASS polity editor view math, province transfers, and exact province borders');
