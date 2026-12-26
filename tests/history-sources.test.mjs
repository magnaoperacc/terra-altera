import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliopatriaCandidates, normalize as cliopatria } from '../scripts/sources/cliopatria.mjs';
import { activeAt, joinRings, ohmCandidates, normalize as ohm } from '../scripts/sources/ohm.mjs';
import { reviewedSnapshot } from '../scripts/sources/review.mjs';
import { area, multi } from '../scripts/history/geometry.mjs';
import { patchFromSnapshot } from '../scripts/history/patch-from-snapshot.mjs';
import { buildHistory } from '../scripts/history/pipeline.mjs';
import { readFile } from 'node:fs/promises';
import { coverageStats } from '../scripts/history/audit-sources.mjs';

const ring = [[0,40],[4,40],[4,44],[0,44],[0,40]];
const native = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {
  Name: 'Synthetic native record', FromYear: 1900, ToYear: 1914, Type: 'POLITY', Wikipedia: 'Synthetic'
}, geometry: { type: 'Polygon', coordinates: [ring] } }] };
const candidates = cliopatriaCandidates(native, 1900);
assert.equal(candidates.length, 1);
assert.equal(cliopatriaCandidates(native, 1914).length, 1);
assert.equal(cliopatriaCandidates(native, 1920).length, 0);
assert.equal(candidates[0].qid, null);
assert.match(candidates[0].notes, /year-only/);
assert.throws(() => reviewedSnapshot(candidates, {}, 'cliopatria', '1900-07-01'), /review/);
const review = c => ({ fingerprint: c.fingerprint, name: 'Synthetic test polity', status: 'sovereign',
  sovereign_qid: null, confidence: 'low', notes: 'Synthetic test review, not historical evidence.', evidence: ['data/fixtures/toy/README.md'] });
const reviews = { [`${candidates[0].id}@1900-07-01`]: review(candidates[0]) };
assert.throws(() => reviewedSnapshot(candidates, { [Object.keys(reviews)[0]]: { ...review(candidates[0]), fingerprint: 'stale' } }, 'cliopatria', '1900-07-01'), /stale/);
assert.equal(activeAt({ start_date: '1900-07-01', end_date: '1914-07-01' }, '1900-07-01'), true);
assert.equal(activeAt({ start_date: '1900-07-01', end_date: '1914-07-01' }, '1914-07-01'), false);
assert.equal(activeAt({ start_date: '1920' }, '1920-07-01'), true);
assert.throws(() => activeAt({ start_date: 'circa 1900' }, '1900-07-01'), /Unsupported/);
assert.deepEqual(joinRings([[1,2],[3,2],[3,4],[1,4]]), [[1,2,3,4,1]]);
assert.throws(() => joinRings([[1,2],[3,4]]), /open/);
const input = { elements: [
  ...ring.slice(0,4).map(([lon,lat], i) => ({ type: 'node', id: i+1, lon, lat })),
  { type: 'way', id: 10, nodes: [1,2,3] }, { type: 'way', id: 11, nodes: [1,4,3] },
  { type: 'relation', id: 20, tags: { boundary: 'administrative', admin_level: '2', name: 'Synthetic', start_date: '1900-01-01', wikidata: 'invalid' },
    members: [{ type: 'way', ref: 10, role: 'outer' }, { type: 'way', ref: 11, role: 'outer' }] }
] };
const ohmRecords = ohmCandidates(input, 1900);
assert.equal(area(multi(ohmRecords[0].geometry)), 16);
assert.equal(ohmRecords[0].qid, null);
const withHole = structuredClone(input);
for (const [base, coords, role] of [[100, [[1,41],[3,41],[3,43],[1,43]], 'inner'], [200, [[1.5,41.5],[2.5,41.5],[2.5,42.5],[1.5,42.5]], 'outer']]) {
  withHole.elements.push(...coords.map(([lon, lat], i) => ({ type: 'node', id: base+i, lon, lat })),
    { type: 'way', id: base, nodes: [base,base+1,base+2,base+3,base] });
  withHole.elements.find(e => e.type === 'relation').members.push({ type: 'way', ref: base, role });
}
assert.equal(area(multi(ohmCandidates(withHole, 1900)[0].geometry)), 13, 'outer island inside a hole survives');
const exactCoverage = await coverageStats([multi(ohmRecords[0].geometry)], multi(ohmRecords[0].geometry));
assert.equal(exactCoverage.missingArea, 0);
const timedOut = await coverageStats([multi(ohmRecords[0].geometry)], multi(ohmRecords[0].geometry), 0);
assert.equal(timedOut.missingArea, null);
assert.match(timedOut.error, /unverified/);
const badLicense = structuredClone(input);
badLicense.elements[0].tags = { license: 'unsupported' };
assert.throws(() => ohmCandidates(badLicense, 1900), /Unsupported OHM license/);
const credited = structuredClone(input);
credited.elements[4].tags = { license: 'CC-BY 4.0', attribution: 'Synthetic surveyor', source: 'https://example.org/survey' };
const creditedRecord = ohmCandidates(credited, 1900)[0];
assert.equal(creditedRecord.requiredCredits.length, 1);
assert.throws(() => reviewedSnapshot([creditedRecord], { 'relation-20@1900-07-01': review(creditedRecord) }, 'ohm', '1900-07-01'), /attribution/);
const withCredit = { ...review(creditedRecord), attributions: [{ credit: creditedRecord.requiredCredits[0], source_id: 'survey' }] };
const snapshot = reviewedSnapshot([creditedRecord], { 'relation-20@1900-07-01': withCredit }, 'ohm', '1900-07-01');
assert.deepEqual(snapshot.entities[0].attribution_source_ids, ['survey']);
const patch = patchFromSnapshot(snapshot, 'relation-20');
assert.deepEqual(patch.properties.attribution_source_ids, ['ohm', 'survey']);
assert.equal(patch.properties.source_id, 'patch');
const registry = JSON.parse(await readFile(new URL('../data/sources/europe.registry.json', import.meta.url)));
const source = registry.find(s => s.id === 'ohm');
assert.throws(() => buildHistory({ registry, yearly: [{ as_of: snapshot.as_of, results: [{ source, snapshot }] }], land: snapshot.entities[0].geometry, quantization: 5 }), /Missing attribution source survey/);
const survey = { ...source, id: 'survey', attribution: 'Synthetic surveyor', license: 'CC BY 4.0' };
const built = buildHistory({ registry: [...registry, survey], yearly: [{ as_of: snapshot.as_of, results: [{ source, snapshot }] }], land: snapshot.entities[0].geometry, quantization: 5 });
assert.deepEqual(built.attributions[snapshot.as_of].map(s => s.id), ['ohm', 'survey']);
const workdir = await mkdtemp(join(tmpdir(), 'history-native-'));
try {
  for (const [name, data] of Object.entries({ 'cliopatria_polities_only.geojson': native, 'cliopatria-reviews.json': reviews,
    'ohm-europe.json': input, 'ohm-reviews.json': { 'relation-20@1900-07-01': review(ohmRecords[0]) } })) await writeFile(join(workdir, name), JSON.stringify(data));
  assert.equal((await cliopatria({ year: 1900, workdir })).entities.length, 1);
  assert.equal((await ohm({ year: 1900, workdir })).entities.length, 1);
} finally { await rm(workdir, { recursive: true, force: true }); }
console.log('Historical native adapters: dates, review, ring assembly, licenses, inherited credits, patches, and IO passed.');
