import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeSources } from '../scripts/history/sources.mjs';
import { asOfYear, validateRegistry, validateSnapshot } from '../scripts/history/schema.mjs';
import { feature } from 'topojson-client';
import { prepareHistory, parseYears } from '../scripts/prepare-history.mjs';
import { buildHistory, applyPatches, mergeSources } from '../scripts/history/pipeline.mjs';
import { area, assertTiling, geometry, intersect, multi, rectangle, subtract } from '../scripts/history/geometry.mjs';
import { toRegions } from '../src/geo.js';
import { buildSurface, buildLines, ALT } from '../src/globeLayers.js';

const workdir = await mkdtemp(join(tmpdir(), 'carta-history-'));
try {
  const snapshots = [];
  for (const year of [1900, 1914, 1920]) {
    const results = await normalizeSources({ year, workdir });
    assert.deepEqual(results.map(r => r.source.id), ['toy', 'patch']);
    assert.deepEqual(results[1].snapshot.entities, [], 'patch adapter defers geometry to the orchestrator');
    assert.ok(results[0].source.attribution);
    assert.equal(results[0].snapshot.as_of, `${year}-07-01`);
    assert.deepEqual(await normalizeSources({ year, workdir }), results, 'normalization is deterministic');
    snapshots.push(results[0].snapshot);
    // For this axis-aligned fixture, partition at every input x/y coordinate
    // and count coverage in every open cell: detects gaps and overlaps exactly.
    const rings = results[0].snapshot.entities.map(e => e.geometry.coordinates[0]);
    const xs = [...new Set(rings.flat().map(p => p[0]))].sort((a, b) => a - b);
    const ys = [...new Set(rings.flat().map(p => p[1]))].sort((a, b) => a - b);
    assert.deepEqual([xs[0], ys[0], xs.at(-1), ys.at(-1)], [0, 0, 40, 20]);
    for (let x = 1; x < xs.length; x++) for (let y = 1; y < ys.length; y++) {
      const mx = (xs[x - 1] + xs[x]) / 2, my = (ys[y - 1] + ys[y]) / 2;
      assert.equal(rings.filter(r => mx > r[0][0] && mx < r[2][0] && my > r[0][1] && my < r[2][1]).length, 1, 'fixture cells have exactly one owner');
    }
  }
  assert.deepEqual(snapshots.map(s => s.entities.length), [7, 8, 9]);
  assert.deepEqual(snapshots[0].entities.find(e => e.id === 'anchor'), snapshots[2].entities.find(e => e.id === 'anchor'));
  assert.ok(snapshots[0].entities.some(e => e.id === 'union'));
  assert.ok(!snapshots[1].entities.some(e => e.id === 'union'));
  assert.ok(snapshots[1].entities.some(e => e.id === 'successor-a'));
  assert.ok(snapshots[1].entities.some(e => e.id === 'successor-b'));
  assert.ok(snapshots.slice(0, 2).every(s => !s.entities.some(e => e.id === 'new')));
  assert.ok(snapshots[2].entities.some(e => e.id === 'new'));
  assert.throws(() => asOfYear(1899), /History year/);
  await assert.rejects(normalizeSources({ year: 1901, workdir }), /no snapshot/);
  for (const [field, value] of [['qid', 'fake'], ['status', 'unknown'], ['confidence', 'certain'], ['sovereign_qid', undefined], ['source_id', 'wrong']]) {
    const invalid = structuredClone(snapshots[0]);
    invalid.entities[0][field] = value;
    assert.throws(() => validateSnapshot(invalid, { sourceId: 'toy' }));
  }
  const duplicate = structuredClone(snapshots[0]);
  duplicate.entities.push(duplicate.entities[0]);
  assert.throws(() => validateSnapshot(duplicate), /unique/);
  assert.throws(() => validateSnapshot({ ...snapshots[0], as_of: '1900-02-30' }), /Invalid as_of/);
  validateSnapshot({ ...snapshots[0], as_of: '1900-12-31' });
  const badRing = structuredClone(snapshots[0]);
  badRing.entities[0].geometry.coordinates[0].pop();
  assert.throws(() => validateSnapshot(badRing), /closed/);

  // Extensibility acceptance: a new adapter and registry entry are the ONLY
  // additions. The same loader handles them without any core edits.
  const registry = JSON.parse(await readFile(new URL('../data/sources/registry.json', import.meta.url), 'utf8'));
  await mkdir(join(workdir, 'scripts'), { recursive: true });
  const extra = { ...registry[0], id: 'extra', adapter: 'scripts/extra.mjs' };
  const synthetic = structuredClone(snapshots[0]);
  synthetic.entities.forEach(e => { e.source_id = 'extra'; });
  await writeFile(join(workdir, 'scripts/extra.mjs'), `export async function normalize({ year, workdir }) { if (!workdir) throw new Error('Missing workdir'); return ${JSON.stringify(synthetic)}; }\n`);
  const original = { ...registry[0], adapter: new URL('../scripts/sources/toy.mjs', import.meta.url).pathname };
  await writeFile(join(workdir, 'registry.json'), JSON.stringify([original, extra]));
  const extended = await normalizeSources({ year: 1900, workdir, root: workdir, registryPath: 'registry.json' });
  assert.equal(extended.length, 2);
  assert.deepEqual(extended[0].snapshot, snapshots[0], 'additional source does not mutate existing normalization');
  assert.equal(extended[1].snapshot.entities[0].source_id, 'extra');
  await writeFile(join(workdir, 'registry.json'), JSON.stringify([original, { ...extra, coverage: { ...extra.coverage, years: [1920, 1920] } }]));
  assert.equal((await normalizeSources({ year: 1900, workdir, root: workdir, registryPath: 'registry.json' })).length, 1);
  assert.throws(() => validateRegistry([original, original]), /unique/);
  assert.throws(() => validateRegistry([{ ...original, attribution: '' }]), /attribution/);
  assert.throws(() => validateRegistry([{ ...original, license: 'unapproved' }]), /license/);
  assert.equal((await readFile(new URL('../data/identity/aliases.csv', import.meta.url), 'utf8')).trim().split('\n').length, 1);
  console.log('History phase 1: schema, registry, adapter extensibility and synthetic fixtures passed.');

  const built = await prepareHistory({ outputPath: join(workdir, 'output') });
  const dates = ['1900-07-01', '1914-07-01', '1920-07-01'];
  const land = JSON.parse(await readFile(new URL('../data/fixtures/toy/land.geojson', import.meta.url), 'utf8')).geometry;
  const shapes = feature(built.topology, built.topology.objects.pieces).features;
  assert.equal(built.report.stats.pieces, 9);
  assert.ok(built.report.stats.combined_arcs < built.report.stats.separate_year_arcs * 0.75, 'material sharing against independently built annual entity topologies');
  assert.deepEqual(built.topology.metadata.dates, dates);
  assertTiling(shapes.map(f => multi(f.geometry)), multi(land), 'decoded pieces');
  for (const date of dates) {
    const snapshot = built.snapshots.find(s => s.as_of === date);
    assertTiling(snapshot.entities.map(e => multi(e.geometry)), multi(land), date);
    const table = built.owners.years[date];
    assert.equal(table.owner_ids.length, built.owners.piece_ids.length);
    assert.equal(new Set(built.owners.piece_ids).size, shapes.length);
    assert.deepEqual([...new Set(table.owner_ids)].sort(), Object.keys(table.entities).sort(), 'every surviving entity owns pieces');
    table.owner_ids.forEach((id, i) => {
      assert.ok(table.entities[id], 'each piece resolves to exactly one entity');
      const entity = snapshot.entities.find(e => `${e.source_id}:${e.id}` === id);
      assert.equal(area(subtract(multi(shapes[i].geometry), multi(entity.geometry))), 0, 'ownership agrees with full piece geometry');
    });
    assert.deepEqual(built.attributions[date].map(s => s.id).sort(), [...new Set(['toy', ...snapshot.entities.map(e => e.source_id)])].sort());
    assert.ok(built.attributions[date].every(s => s.attribution && s.license_url && s.source_url));
    assert.equal(feature(built.topology, built.topology.objects[date]).features.length, shapes.length);
  }
  assert.equal(built.owners.years[dates[1]].entities['patch:anchor'].notes, 'Synthetic patch demonstration: corrected notes for Toy Anchor.');
  assert.ok(!built.attributions[dates[0]].some(s => s.id === 'patch'), 'unused patch attribution is omitted');
  const repeat = await prepareHistory({ years: [1920, 1900, 1914], outputPath: join(workdir, 'repeat') });
  assert.deepEqual(repeat, built, 'build is deterministic regardless of requested year ordering');
  for (const file of ['1900-1920.topo.json', 'owners.json', 'attributions.json', 'precedence-report.json']) {
    assert.equal(await readFile(join(workdir, 'output', file), 'utf8'), await readFile(join(workdir, 'repeat', file), 'utf8'), 'emission is byte-identical');
  }
  assert.deepEqual(parseYears('1914,1900-1902,1900'), [1900, 1901, 1902, 1914]);
  assert.throws(() => parseYears('1920-1900'), /Reversed/);
  assert.throws(() => parseYears('1900,nope'), /Years/);

  // Precedence: explicit regional override > priority > confidence > stable ID.
  const result = (source, entities) => ({ source, snapshot: { as_of: dates[0], entities } });
  const base = snapshots[0].entities[0];
  const rivalSource = { ...registry[0], id: 'rival', priority: 10 };
  const rival = { ...base, source_id: 'rival', confidence: 'low' };
  const originalResult = result(registry[0], [base]);
  assert.equal(mergeSources([originalResult, result(rivalSource, [rival])]).entities[0].source_id, 'rival');
  const equalPriority = { ...rivalSource, priority: registry[0].priority };
  assert.equal(mergeSources([originalResult, result(equalPriority, [rival])]).entities[0].source_id, 'toy');
  const overrideResult = result({ ...registry[0], overrides: [{ id: base.id }] }, [base]);
  assert.equal(mergeSources([overrideResult, result(rivalSource, [rival])]).entities[0].source_id, 'toy');
  const contested = [originalResult, result(rivalSource, [rival])];
  assert.deepEqual(mergeSources(contested), mergeSources([...contested].reverse()));
  assert.ok(mergeSources(contested).report.some(r => r.winner === 'rival:anchor' && r.loser === 'toy:anchor'));
  const equalConfidence = result(equalPriority, [{ ...rival, confidence: 'high' }]);
  assert.deepEqual(mergeSources([equalConfidence, originalResult]), mergeSources([originalResult, equalConfidence]), 'ties resolve by source/id, never input ordering');
  const qidBase = { ...base, qid: 'Q1' }; // format-only identity in temporary test data
  assert.equal(mergeSources([result({ ...registry[0], overrides: [{ qid: 'Q1' }] }, [qidBase]), result(rivalSource, [rival])]).entities[0].source_id, 'toy');

  const yearly = snapshots.map(s => ({ as_of: s.as_of, results: [{ source: registry[0], snapshot: s }] }));
  const baseline = buildHistory({ yearly, registry, land });
  const excluded = { ...rivalSource, coverage: { ...rivalSource.coverage, bbox: [50, 0, 60, 20] } };
  const withExcluded = buildHistory({ yearly: yearly.map(y => ({ ...y, results: [...y.results,
    { source: excluded, snapshot: { as_of: y.as_of, entities: [rival] } }] })), registry: [...registry, excluded], land });
  assert.deepEqual(withExcluded.topology, baseline.topology, 'source outside coverage cannot change region geometry');
  assert.deepEqual(withExcluded.owners, baseline.owners);
  assert.deepEqual(withExcluded.attributions, baseline.attributions);
  // Full orchestrator extensibility, including emitted CC BY attribution.
  // These are synthetic metadata, not a downloaded historical source.
  const addedSource = { ...extra, adapter: join(workdir, 'scripts/extra.mjs'), priority: 100,
    license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', attribution: 'Synthetic adapter contract credit' };
  await writeFile(join(workdir, 'registry.json'), JSON.stringify([original, addedSource]));
  const extendedBuild = await prepareHistory({ years: [1900], registryPath: join(workdir, 'registry.json'),
    patchesPath: join(workdir, 'no-patches'), outputPath: join(workdir, 'extended') });
  assert.ok(extendedBuild.owners.years[dates[0]].owner_ids.every(id => id.startsWith('extra:')));
  assert.ok(extendedBuild.attributions[dates[0]].some(s => s.license === 'CC BY 4.0' && s.attribution === addedSource.attribution));
  const partialSource = { ...rivalSource, coverage: { ...rivalSource.coverage, bbox: [0, 0, 5, 10] } };
  const partial = mergeSources([originalResult, result(partialSource, [rival])]);
  assert.equal(area(multi(partial.entities.find(e => e.source_id === 'rival').geometry)), 50);
  assert.equal(area(multi(partial.entities.find(e => e.source_id === 'toy').geometry)), 50);

  // Crossing annual borders must create four stable faces, including the
  // intersection vertex that topology() alone does not insert.
  const entity = (id, bounds) => ({ ...base, id, geometry: geometry(rectangle(bounds)) });
  const crossing = buildHistory({ registry, land: geometry(rectangle([0, 0, 20, 20])), yearly: [
    { as_of: dates[0], results: [result(registry[0], [entity('left', [0, 0, 10, 20]), entity('right', [10, 0, 20, 20])])] },
    { as_of: dates[1], results: [{ source: registry[0], snapshot: { as_of: dates[1], entities: [entity('lower', [0, 0, 20, 10]), entity('upper', [0, 10, 20, 20])] } }] }
  ] });
  assert.equal(crossing.report.stats.pieces, 4);
  assert.ok(feature(crossing.topology, crossing.topology.objects.pieces).features.every(f => multi(f.geometry).flat(2).some(p => p[0] === 10 && p[1] === 10)));
  assert.ok(crossing.topology.metadata.arc_pieces.some(a => a.length === 2));

  const added = { type: 'Feature', properties: { ...base, id: 'addition', source_id: 'patch', op: 'add' }, geometry: geometry(rectangle([0, 0, 5, 10])) };
  delete added.properties.geometry;
  const patchLog = [];
  const afterAdd = applyPatches([base], [added], dates[0], patchLog);
  assertTiling(afterAdd.map(e => multi(e.geometry)), multi(base.geometry), 'patch carving');
  assert.equal(afterAdd.length, 2);
  assert.equal(applyPatches([{ ...base, qid: 'Q1' }], [{ type: 'Feature', geometry: null, properties: { source_id: 'patch', op: 'delete', target: { qid: 'Q1' } } }], dates[0], []).length, 0);
  assert.throws(() => applyPatches([base], [{ ...added, properties: { ...added.properties, op: 'replace', target: { id: 'absent' } } }], dates[0], []), /missing/);
  assert.throws(() => buildHistory({ yearly, registry, land, patches: { [dates[0]]: [{ type: 'Feature', geometry: null, properties: { source_id: 'patch', op: 'delete', target: { id: base.id } } }] } }), /gap/);
  assert.throws(() => buildHistory({ yearly, registry, land, maxPieces: 1 }), /Piece budget/);
  assert.throws(() => buildHistory({ yearly, registry, land, vertexBudget: 2 }), /budget/);
  assert.throws(() => buildHistory({ yearly, registry, land, quantization: 2 }), /collapsed|gap|spill|changed|overlapping/);
  assert.throws(() => buildHistory({ yearly, registry: registry.filter(s => s.id !== 'patch'), land, patches: { [dates[0]]: [added] } }), /Missing attribution/);
  assert.throws(() => assertTiling([multi(base.geometry), multi(base.geometry)], multi(base.geometry), 'bad'), /overlapping/);
  assert.throws(() => assertTiling([rectangle([0, 0, 11, 10])], multi(base.geometry), 'bad'), /spill/);

  // Exercise actual merged globe triangulation, not only polygon arithmetic.
  // Sample land, shared seams, the bay, the inland hole and surrounding ocean.
  const regions = toRegions(feature(built.topology, built.topology.objects.pieces), 'history-toy');
  const surface = buildSurface(regions.map(r => r.feature), 100, ALT.land);
  assert.ok(surface && surface.ranges.every(([, count]) => count > 0));
  const pos = surface.geometry.getAttribute('position'), idx = surface.geometry.index;
  const vertex = i => [pos.getX(i), pos.getY(i), pos.getZ(i)];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const minus = (a, b) => a.map((x, i) => x - b[i]);
  const triangles = Array.from({ length: idx.count / 3 }, (_, i) => [vertex(idx.getX(i * 3)), vertex(idx.getX(i * 3 + 1)), vertex(idx.getX(i * 3 + 2))]);
  function hit(lng, lat) {
    const rad = Math.PI / 180, dir = [Math.cos(lat * rad) * Math.sin(lng * rad), Math.sin(lat * rad), Math.cos(lat * rad) * Math.cos(lng * rad)];
    return triangles.some(([a, b, c]) => {
      const e1 = minus(b, a), e2 = minus(c, a), p = cross(dir, e2), det = dot(e1, p);
      if (Math.abs(det) < 1e-12) return false;
      const t = a.map(x => -x), u = dot(t, p) / det, q = cross(t, e1), v = dot(dir, q) / det;
      return u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9 && dot(e2, q) / det > 0;
    });
  }
  const onLand = (x, y) => x >= 0 && x <= 40 && y >= 0 && y <= 20 && !(x > 36 && y > 8 && y < 12) && !(x > 2 && x < 4 && y > 2 && y < 4);
  let landSamples = 0, waterSamples = 0;
  for (let x = -0.5; x < 42; x += 1) for (let y = -0.5; y < 22; y += 1) {
    const expected = onLand(x, y);
    assert.equal(hit(x, y), expected, `history cap gap/spill at ${x},${y}`);
    if (expected) landSamples++; else waterSamples++;
  }
  for (const x of [10, 20, 25, 30]) for (const offset of [-0.001, 0, 0.001]) assert.ok(hit(x + offset, 15), 'shared seam stays watertight');
  assert.ok(landSamples > 700 && waterSamples > 150);
  const lines = buildLines(regions.map(r => r.feature.geometry), 100, ALT.borders);
  const positions = lines.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i), radius = Math.hypot(x, y, z);
    assert.ok(radius > 100, 'border vertices sit above the sphere');
    const lng = Math.atan2(x, z) * 180 / Math.PI, lat = Math.asin(y / radius) * 180 / Math.PI;
    assert.ok([-0.0001, 0, 0.0001].some(dx => [-0.0001, 0, 0.0001].some(dy => onLand(lng + dx, lat + dy))), `border lies on land or its coastline at ${lng},${lat}`);
  }
  surface.geometry.dispose(); lines.dispose();
  console.log(`History phase 2: ${built.report.stats.pieces} pieces, ${built.report.stats.combined_arcs}/${built.report.stats.separate_year_arcs} combined/separate arcs; ${landSamples} land and ${waterSamples} water mesh probes passed.`);
} finally {
  await rm(workdir, { recursive: true, force: true });
}
