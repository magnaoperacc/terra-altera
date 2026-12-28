import { loadData, loadRegions } from '../geo.js';
import { buildEarthLandMask } from './landMask.js';
import { clonePolityDoc, computePolityStats, createEmptyPolity } from './polityExtract.js';

// ---------------------------------------------------------------------------
// Natural Earth admin-1 provinces on the editor's label grid: which province
// each land cell belongs to, and moving whole provinces between polities.
//
// Moved provinces are remembered on `doc.exactProvinces` by region key, so the
// vectorizer can use their real outlines instead of tracing grid cells.
// ---------------------------------------------------------------------------

let pending = null;

/** Load the admin-1 layer once: { regions, topology }. A failure can be retried. */
export function loadProvinces() {
  if (!pending) {
    pending = Promise.all([loadRegions('provinces'), loadData('provinces')])
      .then(([regions, topology]) => ({ regions, topology }))
      .catch((error) => { pending = null; throw error; });
  }
  return pending;
}

/** { regions, cells } — `cells[i]` indexes `regions`, or is -1 at sea. */
export function buildProvinceIndex(regions, width, height) {
  return { regions, cells: buildEarthLandMask(regions, width, height).countryIndex };
}

/**
 * Give every cell of the listed provinces to `targetId`, however an imported
 * border divided them. Returns the same doc when nothing would change hands.
 */
export function assignProvinces(doc, earthMask, index, provinceIds, targetId) {
  const wanted = new Set(provinceIds);
  if (!wanted.size || !doc.polities.some((p) => p.id === targetId)) return doc;
  const next = clonePolityDoc(doc);
  const { labels } = next;
  const moved = new Set();
  for (let i = 0; i < labels.length; i++) {
    const id = index.cells[i];
    if (id < 0 || !wanted.has(id) || !earthMask.land[i] || labels[i] === targetId) continue;
    labels[i] = targetId;
    moved.add(id);
  }
  if (!moved.size) return doc;
  const exact = new Set(next.exactProvinces);
  for (const id of moved) exact.add(index.regions[id].key);
  next.exactProvinces = [...exact];
  next.polities = computePolityStats(labels, next.polities, earthMask);
  return next;
}

/** Found a new polity on the listed provinces, named after a lone one. */
export function createPolityFromProvinces(doc, earthMask, index, provinceIds, options = {}) {
  if (!provinceIds.length) return { doc, polity: null };
  const name = options.name
    || (provinceIds.length === 1 ? index.regions[provinceIds[0]].name : `New Polity ${doc.nextId}`);
  const created = createEmptyPolity(doc, { name, color: options.color });
  const next = assignProvinces(created.doc, earthMask, index, provinceIds, created.polity.id);
  if (next === created.doc) return { doc, polity: null };
  return { doc: next, polity: next.polities.find((p) => p.id === created.polity.id) };
}
