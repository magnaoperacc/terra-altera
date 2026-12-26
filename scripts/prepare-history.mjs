import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { normalizeSources } from './history/sources.mjs';
import { asOfYear, validateRegistry } from './history/schema.mjs';
import { buildHistory } from './history/pipeline.mjs';
import { parseCSV } from '../src/parsers.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));

export function parseYears(text) {
  const years = text.split(',').flatMap(part => {
    if (!/^\d{4}(?:-\d{4})?$/.test(part)) throw new Error('Years must be YYYY,YYYY or YYYY-YYYY');
    const [start, end = start] = part.split('-').map(Number);
    asOfYear(start); asOfYear(end);
    if (end < start) throw new Error('Reversed year range');
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });
  return [...new Set(years)].sort((a, b) => a - b);
}

export async function prepareHistory({ root = repository, years = [1900, 1914, 1920],
  registryPath = 'data/sources/registry.json', maskPath = 'data/fixtures/toy/land.geojson',
  patchesPath = 'data/patches', outputPath = 'public/data/history', workdir = '.cache/history',
  quantization = 40001, vertexBudget = 200000, maxPieces = 20000 } = {}) {
  const registry = validateRegistry(await readJSON(resolve(root, registryPath)));
  const mask = await readJSON(resolve(root, maskPath));
  if (mask.type !== 'Feature' || !['Polygon', 'MultiPolygon'].includes(mask.geometry?.type)) throw new Error('Land mask must be a polygon Feature');
  if (!Array.isArray(mask.properties?.source_ids) || !mask.properties.source_ids.length) throw new Error('Land mask requires attribution source_ids');
  const yearly = [], patches = {};
  for (const year of [...new Set(years)].sort((a, b) => a - b)) {
    const as_of = asOfYear(year);
    yearly.push({ as_of, results: await normalizeSources({ year, root, registryPath, workdir: resolve(root, workdir) }) });
    const directory = resolve(root, patchesPath, String(year));
    let files;
    try { files = await readdir(directory); } catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
    patches[as_of] = [];
    for (const file of files.filter(f => f.endsWith('.geojson')).sort()) {
      const data = await readJSON(resolve(directory, file));
      const features = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : null;
      if (!Array.isArray(features) || features.some(f => f.type !== 'Feature')) throw new Error(`Invalid patch file ${file}`);
      patches[as_of].push(...features);
    }
  }
  const result = buildHistory({ yearly, registry, land: mask.geometry, maskSourceIds: mask.properties.source_ids,
    patches, quantization, vertexBudget, maxPieces });
  const dates = yearly.map(y => y.as_of);
  const range = `${dates[0].slice(0, 4)}-${dates.at(-1).slice(0, 4)}`;
  const files = {
    [`${range}.topo.json`]: result.topology,
    'owners.json': result.owners,
    'attributions.json': result.attributions,
    'precedence-report.json': result.report
  };
  const aliasRows = parseCSV(await readFile(resolve(root, 'data/identity/aliases.csv'), 'utf8'));
  files['aliases.json'] = aliasRows.slice(1).filter(row => row.some(Boolean)).map(([qid, names, spellings, cow, gw]) => {
    if (!/^Q[1-9]\d*$/.test(qid)) throw new Error('Alias row requires a Wikidata QID');
    return { qid, names: [names, spellings].flatMap(v => (v || '').split('|').map(s => s.trim()).filter(Boolean)),
      codes: [cow && `cow:${cow}`, gw && `gw:${gw}`].filter(Boolean) };
  });
  // Validate everything before writing anything. A directory represents one
  // build range; use --out to retain multiple independent range bundles.
  await mkdir(resolve(root, outputPath), { recursive: true });
  for (const [name, data] of Object.entries(files)) await writeFile(resolve(root, outputPath, name), `${JSON.stringify(data)}\n`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: {
      years: { type: 'string', default: '1900,1914,1920' }, registry: { type: 'string', default: 'data/sources/registry.json' },
      mask: { type: 'string', default: 'data/fixtures/toy/land.geojson' }, patches: { type: 'string', default: 'data/patches' },
      out: { type: 'string', default: 'public/data/history' }, workdir: { type: 'string', default: '.cache/history' },
      quantization: { type: 'string', default: '40001' }, 'vertex-budget': { type: 'string', default: '200000' },
      'max-pieces': { type: 'string', default: '20000' }
    } });
    const result = await prepareHistory({ years: parseYears(values.years), registryPath: values.registry, maskPath: values.mask,
      patchesPath: values.patches, outputPath: values.out, workdir: values.workdir,
      quantization: Number(values.quantization), vertexBudget: Number(values['vertex-budget']), maxPieces: Number(values['max-pieces']) });
    console.log('Prepared historical border fixture:', JSON.stringify(result.report.stats));
  } catch (error) {
    console.error(`History build failed: ${error.message}`);
    process.exitCode = 1;
  }
}
