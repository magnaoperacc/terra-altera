import { validateSnapshot } from './schema.mjs';

/** Convert reviewed canonical records to corrections without laundering their
 * source obligations into the patch registry's license. Native candidates are
 * not valid inputs: normalize/review must complete first.
 */
export function patchFromSnapshot(snapshot, id, { op = 'add', target } = {}) {
  validateSnapshot(snapshot);
  const entity = snapshot.entities.find(e => e.id === id);
  if (!entity) throw new Error('Patch source entity missing');
  if (!entity.notes?.includes('Review: ')) throw new Error('Source correction requires an evidence-backed review');
  if (!['add', 'replace'].includes(op)) throw new Error('Source correction requires add or replace');
  if (op === 'replace' && (!target || Boolean(target.qid) === Boolean(target.id))) throw new Error('Replacement requires one target');
  const { geometry, ...properties } = entity;
  return { type: 'Feature', geometry, properties: { ...properties, op, ...(target ? { target } : {}),
    id: `${entity.source_id}-${entity.id}`, source_id: 'patch',
    attribution_source_ids: [...new Set([entity.source_id, ...(entity.attribution_source_ids || [])])],
    notes: `${entity.notes} Correction derived from ${entity.source_id}:${entity.id} for ${snapshot.as_of}.` } };
}
