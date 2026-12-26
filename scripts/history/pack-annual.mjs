import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { topology } from 'topojson-server';
import { resolve } from 'node:path';

const input = JSON.parse(await readFile(process.argv[2] || '/private/tmp/carta-annual-world.json', 'utf8'));
const events = JSON.parse(await readFile(new URL('../../data/sources/annual-events.json', import.meta.url), 'utf8'));
const modernEvents = JSON.parse(await readFile(new URL('../../data/sources/modern-events.json', import.meta.url), 'utf8'));
const objects = Object.fromEntries(input.years.map(year => [year, { type: 'MultiLineString', coordinates: input.frames[year].lines }]));
// No quantization: clipping endpoints must remain on the existing land. The
// topology shares identical historical line segments across all annual frames.
const borders = topology(objects);
const credits = [{ id: 'cliopatria', name: 'Cliopatria v0.1.3', license: 'CC BY 4.0',
  license_url: 'https://creativecommons.org/licenses/by/4.0/', attribution: 'James S. Bennett et al. — Cliopatria / Seshat Global History Databank, v0.1.3; annual border lines adapted by Terra Cognita',
  source_url: 'https://doi.org/10.5281/zenodo.14714684' },
{ id: 'natural-earth', name: 'Natural Earth', license: 'Public domain', license_url: 'https://www.naturalearthdata.com/about/terms-of-use/',
  attribution: 'Made with Natural Earth; existing Terra Cognita land geometry', source_url: 'https://www.naturalearthdata.com/' },
{ id: 'ohm', name: 'OpenHistoricalMap', license: 'CC0', license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  attribution: 'OpenHistoricalMap contributors; selected historical boundaries adapted by Terra Cognita', source_url: 'https://www.openhistoricalmap.org/copyright' }];
if (input.records.some(r => (r.source_ids || [r.source_id]).includes('ibc'))) {
  const source = JSON.parse(await readFile(new URL('../../data/sources/ibc.json', import.meta.url), 'utf8'));
  credits.push(Object.fromEntries(['id', 'name', 'license', 'license_url', 'attribution', 'source_url'].map(key => [key, source[key]])));
}
// Native patches may repeat their parent dataset's credit. Keep its original
// licence instead of mislabelling a repeated CC0 credit as a CC BY member.
const inheritedCreditIds = new Map([
  ['OpenHistoricalMap contributors, CC0', 'ohm'],
  ['Cliopatria contributors, CC BY 4.0', 'cliopatria'],
]);
for (const record of input.records) for (const credit of record.credits || []) {
  if (inheritedCreditIds.has(credit)) continue;
  const id = `ohm-credit-${credits.filter(c => c.id.startsWith('ohm-credit')).length}`;
  if (!credits.some(c => c.attribution === credit)) credits.push({ id, name: 'Boundary source attribution', license: 'CC BY 4.0',
    license_url: 'https://creativecommons.org/licenses/by/4.0/', attribution: credit, source_url: credit.split('; ')[1] });
  inheritedCreditIds.set(credit, credits.find(c => c.attribution === credit).id);
}
for (const year of input.years) {
  const frame = input.frames[year];
  frame.arcs = [...new Set(borders.objects[year].arcs.flat().map(a => a < 0 ? ~a : a))].sort((a,b) => a-b);
  delete frame.lines;
  frame.events = [...input.corrections.events[year] || [], ...events[year] || [], ...modernEvents[year] || []];
  frame.corrections = [...input.corrections.geometry, ...input.corrections.renames || [], ...input.generalizations || []].filter(c => c.from <= year && year <= c.to);
  frame.credits = ['cliopatria', 'natural-earth'];
  // Each edge now comes only from territories active in this year. Source
  // credits travel with those territories, without borrowing another year.
  for (const index of frame.entities) {
    const record = input.records[index];
    frame.credits.push(...(record.source_ids || [record.source_id]));
    for (const credit of record.credits || []) frame.credits.push(inheritedCreditIds.get(credit));
  }
  frame.credits = [...new Set(frame.credits)];
}
input.borders = { type: borders.type, arcs: borders.arcs };
// Territory polygons color and identify regions on the unchanged land. Share
// their repeated geometry; the fine quantization is separate from border arcs.
const displayName = name => { const clean = name.replace(/^\((.*)\)$/, '$1'); return input.corrections.names[clean] || clean; };
input.recordTopology = topology({ records: { type: 'FeatureCollection', features: input.records.map(r => ({ type: 'Feature',
  properties: { id: r.id, name: displayName(r.name) }, geometry: r.geometry })) } }, 1000001);
input.records.forEach(record => { delete record.geometry; });
input.attributions = credits;
const output = resolve(process.argv[3] || 'public/data/history/world-1900-2026.json');
await mkdir(resolve(output, '..'), { recursive: true });
await writeFile(output + '.tmp', JSON.stringify(input) + '\n');
await rename(output + '.tmp', output);
console.log(`Annual history: ${input.years.length} years, ${input.records.length} source records, ${borders.arcs.length} shared arcs, ${borders.arcs.reduce((n,a)=>n+a.length,0)} border positions.`);
