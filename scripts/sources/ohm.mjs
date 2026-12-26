import { asOfYear } from '../history/schema.mjs';
import { area, geometry, intersect, rectangle, subtract, union } from '../history/geometry.mjs';
import { fingerprint, readInput, reviewedSnapshot } from './review.mjs';
import { EUROPE } from './cliopatria.mjs';

// An imprecise boundary date is an interval. Include possible July 1 records
// for explicit review; never silently turn an uncertain year into January 1.
function bounds(value, end = false) {
  if (!value) return end ? ['9999-12-31', '9999-12-31'] : null;
  if (/^\d{4}$/.test(value)) return [`${value}-01-01`, `${value}-12-31`];
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split('-').map(Number);
    if (month < 1 || month > 12) throw new Error(`Unsupported OHM date ${value}`);
    return [`${value}-01`, `${value}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`];
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value) return [value, value];
  throw new Error(`Unsupported OHM date ${value}`);
}
export function activeAt(tags, date) {
  const start = bounds(tags.start_date), end = bounds(tags.end_date, true);
  if (!start) throw new Error('OHM boundary requires start_date');
  return start[0] <= date && date < end[1]; // OHM end_date is exclusive.
}

export function joinRings(segments) {
  const pending = segments.map(s => [...s]), rings = [];
  while (pending.length) {
    const ring = pending.shift();
    if (ring.length < 2) throw new Error('OHM way has fewer than two nodes');
    while (ring[0] !== ring.at(-1)) {
      const matches = pending.map((s, i) => ({ s, i })).filter(({ s }) => s[0] === ring.at(-1) || s.at(-1) === ring.at(-1));
      if (matches.length !== 1) throw new Error('OHM boundary has an open or branching ring');
      const { s, i } = matches[0];
      pending.splice(i, 1);
      if (s[0] !== ring.at(-1)) s.reverse();
      ring.push(...s.slice(1));
    }
    if (ring.length < 4) throw new Error('OHM ring has fewer than four nodes');
    rings.push(ring);
  }
  return rings;
}

/** Inspect every geometry member, including nodes. Attribution on a child
 * cannot be lost when its parent relation is nominally CC0. Unsupported
 * licenses and incomplete geometry fail closed. Extra CC BY obligations are
 * returned for audit and blocked by the publication review boundary.
 */
export function relationGeometry(relation, elements) {
  const visited = new Map(), requiredCredits = new Set();
  function inspect(element) {
    if (!element) throw new Error('OHM missing relation member');
    visited.set(`${element.type}/${element.id}`, element);
    const tags = element.tags || {}, license = (tags.license || 'CC0').replace(/[\s_-]/g, '').toUpperCase();
    if (!['CC0', 'CC01.0', 'CCBY4.0'].includes(license)) throw new Error(`Unsupported OHM license ${tags.license} on ${element.type}/${element.id}`);
    if (license === 'CCBY4.0' && !tags.attribution) throw new Error(`OHM CC BY member lacks attribution: ${element.type}/${element.id}`);
    if (tags.attribution || license === 'CCBY4.0') requiredCredits.add(`${tags.attribution}; ${tags.source || `https://www.openhistoricalmap.org/${element.type}/${element.id}`}; ${tags.license || 'CC0'}`);
  }
  function assemble(r, ancestors = new Set()) {
    if (ancestors.has(r.id)) throw new Error('OHM cyclic relation');
    inspect(r);
    const next = new Set([...ancestors, r.id]), ways = { outer: [], inner: [] }, nested = { outer: [], inner: [] };
    for (const member of r.members) {
      if (['label', 'admin_centre', 'subarea'].includes(member.role)) continue;
      const role = member.role || 'outer';
      if (!ways[role]) throw new Error(`Unsupported OHM member role ${role}`);
      const child = elements.get(`${member.type}/${member.ref}`);
      inspect(child);
      if (member.type === 'way') ways[role].push(child.nodes);
      else if (member.type === 'relation') nested[role].push(assemble(child, next));
      else throw new Error('Unexpected boundary node member');
    }
    const shapes = role => [...nested[role], ...joinRings(ways[role]).map(ring => [[ring.map(id => {
      const node = elements.get(`node/${id}`); inspect(node);
      if (!Number.isFinite(node.lon) || !Number.isFinite(node.lat)) throw new Error('OHM missing node coordinates');
      return [node.lon, node.lat];
    })]])];
    const outer = shapes('outer'), inner = shapes('inner');
    if (!outer.length) throw new Error('OHM relation has no outer geometry');
    // Attach each hole to its enclosing outer before union. Subtracting all
    // holes after union would erase an outer island inside a hole.
    const holes = outer.map(() => []);
    for (const hole of inner) {
      const containers = outer.map((shape, index) => ({ shape, index, area: area(shape) }))
        .filter(({ shape }) => area(subtract(hole, shape)) < 1e-10).sort((a, b) => a.area - b.area);
      if (!containers.length) throw new Error('OHM inner ring has no containing outer');
      holes[containers[0].index].push(hole);
    }
    return union(outer.map((shape, i) => subtract(shape, union(holes[i]))));
  }
  const shape = assemble(relation);
  const native = [...visited].sort(([a], [b]) => a.localeCompare(b)).map(([, e]) => e);
  return { shape, fingerprint: fingerprint(native), requiredCredits: [...requiredCredits].sort() };
}

export function ohmCandidates(input, year, bbox = EUROPE, onIssue) {
  const date = asOfYear(year), elements = new Map(input.elements.map(e => [`${e.type}/${e.id}`, e]));
  const candidates = [];
  for (const relation of input.elements.filter(e => e.type === 'relation' && e.tags?.boundary === 'administrative' && e.tags.admin_level === '2')) {
    try {
      if (!activeAt(relation.tags, date)) continue;
      const result = relationGeometry(relation, elements), clipped = intersect(result.shape, rectangle(bbox));
      if (!clipped.length) continue;
      candidates.push({ id: `relation-${relation.id}`, fingerprint: result.fingerprint,
        name: relation.tags.name, qid: /^Q[1-9]\d*$/.test(relation.tags.wikidata) ? relation.tags.wikidata : null,
        geometry: geometry(clipped), native: relation.tags, requiredCredits: result.requiredCredits,
        notes: `OpenHistoricalMap relation ${relation.id}; start ${relation.tags.start_date}, end ${relation.tags.end_date || 'unspecified'} (exclusive). Source dates may have year/month precision. ${Object.entries(relation.tags).filter(([k]) => k.startsWith('fixme')).map(([k, v]) => `${k}: ${v}`).join('; ')}` });
    } catch (error) {
      if (!onIssue) throw new Error(`OHM relation ${relation.id}: ${error.message}`);
      onIssue({ id: relation.id, error: error.message }); // Audit only; normalize never skips failures.
    }
  }
  return candidates;
}

export async function normalize({ year, workdir }) {
  const input = await readInput(workdir, 'ohm-europe.json');
  const reviews = await readInput(workdir, 'ohm-reviews.json');
  return reviewedSnapshot(ohmCandidates(input, year), reviews, 'ohm', asOfYear(year));
}
