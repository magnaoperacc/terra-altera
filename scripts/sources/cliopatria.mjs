import { asOfYear } from '../history/schema.mjs';
import { fingerprint, readInput, reviewedSnapshot } from './review.mjs';
import { geometry, intersect, multi, rectangle } from '../history/geometry.mjs';

export const EUROPE = [-12, 34, 40, 72];

/** Cliopatria v0.1.3 native GeoJSON uses inclusive integer FromYear/ToYear.
 * This selects candidates, not a claim that their borders apply on July 1.
 * Wikipedia titles are retained as evidence, never converted to guessed QIDs.
 */
export function cliopatriaCandidates(collection, year, bbox = EUROPE) {
  if (collection.type !== 'FeatureCollection') throw new Error('Cliopatria requires native FeatureCollection');
  return collection.features.flatMap(f => {
    const p = f.properties;
    if (!Number.isInteger(p.FromYear) || !Number.isInteger(p.ToYear)) throw new Error('Cliopatria requires integer native dates');
    if (p.Type !== 'POLITY' || year < p.FromYear || year > p.ToYear) return [];
    const clipped = intersect(multi(f.geometry), rectangle(bbox));
    if (!clipped.length) return [];
    const digest = fingerprint(f);
    return [{ id: `cliopatria-${digest}`, fingerprint: digest, name: p.Name, qid: null,
      geometry: geometry(clipped), native: p,
      notes: `Cliopatria v0.1.3: ${p.Name}; ${p.FromYear}–${p.ToYear}, inclusive year-only precision. Wikipedia: ${p.Wikipedia || 'not supplied'}. Coastline clipped during build; native interior detail is unchanged.` }];
  });
}

export async function normalize({ year, workdir }) {
  const input = await readInput(workdir, 'cliopatria_polities_only.geojson');
  const reviews = await readInput(workdir, 'cliopatria-reviews.json');
  return reviewedSnapshot(cliopatriaCandidates(input, year), reviews, 'cliopatria', asOfYear(year));
}
