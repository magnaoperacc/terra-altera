import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { asOfYear, validateRegistry, validateSnapshot } from './schema.mjs';

/** Registry paths are relative to the repository root, never the caller's cwd.
 * Adapters export async normalize({ year, workdir }) and return a Snapshot.
 * They may read/cache inputs in workdir but must never write public artifacts.
 * Selection here uses year coverage; spatial clipping/precedence belong to the
 * build orchestrator. No source-specific dispatch belongs in this module.
 */
export async function normalizeSources({ year, workdir, root = new URL('../../', import.meta.url), registryPath = 'data/sources/registry.json' }) {
  const rootPath = root instanceof URL ? fileURLToPath(root) : resolve(root);
  const asOf = asOfYear(year);
  const registry = validateRegistry(JSON.parse(await readFile(resolve(rootPath, registryPath), 'utf8')));
  const results = [];
  for (const source of registry) {
    if (year < source.coverage.years[0] || year > source.coverage.years[1]) continue;
    const adapter = await import(pathToFileURL(resolve(rootPath, source.adapter)).href);
    if (typeof adapter.normalize !== 'function') throw new Error(`Adapter ${source.id} must export normalize`);
    const snapshot = validateSnapshot(await adapter.normalize({ year, workdir }), { sourceId: source.id, asOf });
    results.push({ source, snapshot });
  }
  return results;
}
