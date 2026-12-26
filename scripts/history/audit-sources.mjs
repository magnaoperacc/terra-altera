import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cliopatriaCandidates } from '../sources/cliopatria.mjs';
import { ohmCandidates } from '../sources/ohm.mjs';
import { area, intersect, multi, subtract, union } from './geometry.mjs';

export async function coverageStats(shapes, land, timeoutMs = 20000) {
  const base = { count: shapes.length, landArea: area(land), missingArea: null, missingFraction: null };
  return { ...base, ...await runWorker({ shapes, land }, timeoutMs) };
}

function runWorker(data, timeoutMs) {
  return new Promise(resolve => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data });
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate().then(() => resolve(result));
    };
    const timer = setTimeout(() => finish({ error: `Geometry audit exceeded ${timeoutMs}ms budget; coverage is unverified` }), timeoutMs);
    worker.once('message', finish);
    worker.once('error', error => finish({ error: error.message }));
    worker.once('exit', code => { if (!done) finish({ error: `Coverage worker exited ${code} without a result` }); });
  });
}

if (!isMainThread) {
  try {
    if (workerData.source) {
      const input = JSON.parse(await readFile(join(workerData.workdir, workerData.source === 'cliopatria' ? 'cliopatria_polities_only.geojson' : 'ohm-europe.json')));
      const issues = [];
      const candidates = workerData.source === 'cliopatria' ? cliopatriaCandidates(input, workerData.year)
        : ohmCandidates(input, workerData.year, undefined, issue => issues.push(issue));
      parentPort.postMessage({ candidates, issues });
    } else {
      const covered = union(workerData.shapes.map(shape => intersect(shape, workerData.land)));
      const missingArea = area(subtract(workerData.land, covered));
      parentPort.postMessage({ missingArea, missingFraction: missingArea / area(workerData.land) });
    }
  } catch (error) { parentPort.postMessage({ error: error.message }); }
}

/** Diagnostic output is deliberately separate from publishable Snapshots.
 * Raw geometry coverage is not identity, historical accuracy or July 1 proof.
 */
export async function auditSources(workdir, progress = () => {}) {
  const inputs = {};
  for (const name of ['cliopatria_polities_only.geojson', 'ohm-europe.json', 'land-europe.geojson']) {
    const bytes = await readFile(join(workdir, name));
    inputs[name] = { ...(name === 'land-europe.geojson' ? { data: JSON.parse(bytes) } : {}), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  }
  const land = multi(inputs['land-europe.geojson'].data.geometry);
  const report = { publishable: false, bbox: [-12, 34, 40, 72],
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, { sha256, bytes }]) => [k, { sha256, bytes }])),
    caveat: 'Planar square degrees are geometry diagnostics, not geographic surface areas. Candidate coverage does not verify dates, status, identity, or overlapping ownership.', years: {} };
  for (const year of [1900, 1914, 1920]) {
    const issues = [];
    const sources = {};
    const stats = candidates => coverageStats(candidates.map(c => multi(c.geometry)), land);
    const sourceReports = {};
    for (const id of ['cliopatria', 'ohm']) {
      const result = await runWorker({ source: id, workdir, year }, 30000);
      if (result.error) {
        sourceReports[id] = { count: null, missingArea: null, missingFraction: null, error: result.error, records: [] };
        issues.push({ source: id, error: result.error });
        progress(`${year} ${id}: ${result.error}`);
        continue;
      }
      const candidates = result.candidates;
      sources[id] = candidates;
      issues.push(...result.issues);
      sourceReports[id] = { ...await stats(candidates), records: candidates.map(({ geometry, ...record }) => { void geometry; return record; }) };
      progress(`${year} ${id}: ${candidates.length} candidates; ${sourceReports[id].error || `missing fraction ${sourceReports[id].missingFraction}`}`);
    }
    report.years[`${year}-07-01`] = { sources: sourceReports, combined: Object.keys(sources).length === 2
      ? await stats(Object.values(sources).flat()) : { missingArea: null, missingFraction: null, error: 'Native assembly incomplete; combined coverage is unverified' }, issues };
    await writeFile(join(workdir, 'source-audit.json'), JSON.stringify(report, null, 2) + '\n');
  }
  await writeFile(join(workdir, 'source-audit.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = await auditSources(resolve(process.argv[2] || '.cache/history/europe'), console.log);
  console.log(JSON.stringify(Object.fromEntries(Object.entries(report.years).map(([date, y]) => [date, {
    cliopatria: y.sources.cliopatria.count, ohm: y.sources.ohm.count, combined: y.combined, issues: y.issues
  }])), null, 2));
}
