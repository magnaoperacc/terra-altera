import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateSnapshot } from '../history/schema.mjs';

export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const readInput = async (workdir, name) => JSON.parse(await readFile(join(workdir, name), 'utf8'));

/** Native data lacks canonical political status and often precise dates. A
 * dated review binds those decisions to the exact native record; adapters do
 * not guess sovereignty, translate names, or assign present-day identities.
 * Unreviewed records fail the build instead of silently disappearing.
 */
export function reviewedSnapshot(candidates, reviews, sourceId, asOf) {
  const missing = candidates.filter(c => !reviews[`${c.id}@${asOf}`]);
  if (missing.length) throw new Error(`${sourceId} ${asOf}: ${missing.length} records need dated identity/status review (${missing.slice(0, 5).map(c => c.id).join(', ')})`);
  const entities = candidates.flatMap(c => {
    const review = reviews[`${c.id}@${asOf}`];
    if (review.fingerprint !== c.fingerprint || !review.evidence?.length || !review.notes) throw new Error(`Missing evidence or stale review: ${c.id}@${asOf}`);
    if (review.exclude === true) return [];
    const credits = c.requiredCredits || [];
    if (credits.some(credit => !review.attributions?.some(a => a.credit === credit && a.source_id))) throw new Error(`Additional attribution must be registered before publishing ${c.id}: ${credits.join('; ')}`);
    return [{ id: c.id, qid: Object.hasOwn(review, 'qid') ? review.qid : c.qid ?? null, name: review.name,
      name_local: c.name, status: review.status, sovereign_qid: review.sovereign_qid,
      confidence: review.confidence, source_id: sourceId, geometry: c.geometry,
      attribution_source_ids: [...new Set(credits.map(credit => review.attributions.find(a => a.credit === credit).source_id))],
      notes: [review.notes, c.notes, `Review: ${review.evidence.join('; ')}`].filter(Boolean).join(' ') }];
  });
  return validateSnapshot({ as_of: asOf, entities }, { sourceId, asOf });
}
