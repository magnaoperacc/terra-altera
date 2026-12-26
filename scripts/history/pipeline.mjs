import { topology } from 'topojson-server';
import { feature, quantize } from 'topojson-client';
import { presimplify, simplify } from 'topojson-simplify';
import { validateSnapshot, validateRegistry, CONFIDENCES } from './schema.mjs';
import { area, assertTiling, canonical, compare, geometry, intersect, multi, nodeVertices, rectangle, subtract, union } from './geometry.mjs';

const key = (entity) => `${entity.source_id}:${entity.id}`;
const collection = (features) => ({ type: 'FeatureCollection', features });
const asFeature = (e) => ({ type: 'Feature', id: key(e), properties: { ...e, geometry: undefined }, geometry: e.geometry });
const matches = (entity, target) => target.qid ? entity.qid === target.qid : entity.id === target.id;

export function mergeSources(results) {
  const candidates = results.flatMap(({ source, snapshot }) => snapshot.entities.map(entity => ({
    source, entity, shape: intersect(multi(entity.geometry), rectangle(source.coverage.bbox)),
    override: (source.overrides || []).some(target => matches(entity, target))
  }))).sort((a, b) => Number(b.override) - Number(a.override) || b.source.priority - a.source.priority ||
    CONFIDENCES.indexOf(a.entity.confidence) - CONFIDENCES.indexOf(b.entity.confidence) || compare(key(a.entity), key(b.entity)));
  const winners = [], report = [];
  for (const candidate of candidates) {
    let shape = candidate.shape;
    for (const winner of winners) {
      const overlap = intersect(shape, multi(winner.geometry));
      if (area(overlap) > 0) report.push({ action: 'overlap', winner: key(winner), loser: key(candidate.entity), area: area(overlap) });
      shape = subtract(shape, multi(winner.geometry));
    }
    report.push({ action: 'merge', entity: key(candidate.entity), override: candidate.override, priority: candidate.source.priority,
      confidence: candidate.entity.confidence, retained_area: area(shape) });
    if (shape.length) winners.push({ ...candidate.entity, geometry: geometry(canonical(shape)) });
  }
  return { entities: winners, report };
}

/** GeoJSON patch properties carry Entity metadata plus op and target.
 * Add/replace geometry wins its footprint over existing entities. Deletes and
 * replacements require an explicit target; ambiguous IDs fail rather than
 * accidentally removing records from multiple sources. QIDs may match parts.
 */
export function applyPatches(entities, patches, asOf, report) {
  let output = structuredClone(entities);
  for (const patch of patches) {
    const { op, target, ...entity } = patch.properties || {};
    if (!['add', 'replace', 'delete'].includes(op)) throw new Error('Patch requires add, replace or delete op');
    if (entity.source_id !== 'patch') throw new Error('Patch requires source_id patch');
    if (op !== 'add') {
      if (!target || Boolean(target.id) === Boolean(target.qid)) throw new Error('Patch target requires exactly one id or qid');
      const selected = output.filter(e => matches(e, target));
      if (!selected.length || (target.id && selected.length !== 1)) throw new Error('Patch target missing or ambiguous');
      output = output.filter(e => !matches(e, target));
    }
    if (op !== 'delete') {
      entity.geometry = patch.geometry;
      validateSnapshot({ as_of: asOf, entities: [entity] }, { sourceId: 'patch' });
      if (output.some(e => key(e) === key(entity))) throw new Error('Duplicate patch entity id');
      output = output.map(e => ({ ...e, geometry: geometry(subtract(multi(e.geometry), multi(entity.geometry))) })).filter(e => e.geometry.coordinates.length);
      output.push(entity);
    }
    report.push({ action: 'patch', op, target: target || null, entity: op === 'delete' ? null : key(entity) });
  }
  return output.sort((a, b) => compare(key(a), key(b)));
}

export function derivePieces(snapshots, land, maxPieces = 20000) {
  let pieces = canonical(land).map(polygon => ({ shape: [polygon], owners: [] }));
  for (const snapshot of snapshots) {
    const next = [];
    for (const piece of pieces) for (const entity of snapshot.entities) {
      for (const polygon of canonical(intersect(piece.shape, multi(entity.geometry)))) {
        next.push({ shape: [polygon], owners: [...piece.owners, key(entity)] });
        if (next.length > maxPieces) throw new Error(`Piece budget ${maxPieces} exceeded`);
      }
    }
    pieces = next;
    assertTiling(pieces.map(p => p.shape), land, `pieces ${snapshot.as_of}`);
  }
  return pieces.sort((a, b) => compare(JSON.stringify(a.shape), JSON.stringify(b.shape))).map((p, i) => ({ ...p, id: `piece-${String(i).padStart(6, '0')}` }));
}

function simplifyToBudget(input, vertexBudget) {
  const weighted = presimplify(input);
  const count = (t) => t.arcs.reduce((sum, arc) => sum + arc.length, 0);
  let output = simplify(weighted, 0);
  if (count(output) <= vertexBudget) return output;
  const thresholds = [...new Set(weighted.arcs.flat().map(p => p[2]))].sort((a, b) => a - b);
  let low = 0, high = thresholds.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (count(simplify(weighted, thresholds[mid])) <= vertexBudget) high = mid;
    else low = mid + 1;
  }
  output = simplify(weighted, thresholds[low]);
  if (count(output) > vertexBudget) throw new Error('Vertex budget smaller than mandatory arc endpoints');
  return output;
}

/** Pure build core: no adapters, IO or source-specific dispatch. The supplied
 * mask is synthetic for phases 1-6; a prepared Natural Earth land polygon can
 * replace it later. Coastline LineStrings alone are not a clipping operand.
 */
export function buildHistory({ yearly, registry, land, patches = {}, quantization = 40001, vertexBudget = 200000, maxPieces = 20000, maskSourceIds = [] }) {
  validateRegistry(registry);
  if (!Number.isInteger(quantization) || quantization < 2) throw new Error('Invalid quantization');
  if (!Number.isInteger(vertexBudget) || vertexBudget < 2) throw new Error('Invalid vertex budget');
  if (!Number.isInteger(maxPieces) || maxPieces < 1) throw new Error('Invalid piece budget');
  const mask = union([multi(land)]);
  if (!area(mask)) throw new Error('Empty land mask');
  const reports = {}, snapshots = [];
  const ordered = [...yearly].sort((a, b) => compare(a.as_of, b.as_of));
  if (!ordered.length || new Set(ordered.map(y => y.as_of)).size !== ordered.length) throw new Error('Years must be nonempty and unique');
  for (const year of ordered) {
    for (const result of year.results) validateSnapshot(result.snapshot, { sourceId: result.source.id, asOf: year.as_of });
    const merged = mergeSources(year.results);
    const entities = applyPatches(merged.entities, patches[year.as_of] || [], year.as_of, merged.report)
      .map(e => ({ ...e, geometry: geometry(canonical(intersect(multi(e.geometry), mask))) }))
      .filter(e => e.geometry.coordinates.length);
    if (new Set(entities.map(key)).size !== entities.length) throw new Error('Duplicate owner identity');
    assertTiling(entities.map(e => multi(e.geometry)), mask, year.as_of);
    merged.report.push(...entities.map(e => ({ action: 'owner', entity: key(e), source_id: e.source_id, clipped_area: area(multi(e.geometry)) })));
    reports[year.as_of] = merged.report;
    snapshots.push({ as_of: year.as_of, entities });
  }
  const pieces = derivePieces(snapshots, mask, maxPieces);
  const features = nodeVertices(pieces.map(p => ({ type: 'Feature', id: p.id, properties: { piece_id: p.id }, geometry: geometry(p.shape) })));
  const objects = { pieces: collection(features) };
  for (let y = 0; y < snapshots.length; y++) objects[snapshots[y].as_of] = collection(features.map((f, i) => ({ ...f, properties: { piece_id: f.id, owner_id: pieces[i].owners[y] } })));
  // Overlay BEFORE topology: every year's polygons are assembled from the
  // same faces, so crossings and partially shared boundaries are truly noded.
  const combined = topology(objects, quantization);
  const simplified = quantize(simplifyToBudget(combined, vertexBudget), combined.transform);
  const decoded = feature(simplified, simplified.objects.pieces).features;
  // Quantization may slightly move coordinates; simplification must not change
  // ownership/coastlines beyond this numerical tolerance. Fail instead of
  // emitting a smaller but geographically invalid artifact.
  const tolerance = 1e-8;
  assertTiling(decoded.map(f => multi(f.geometry)), mask, 'emitted pieces', tolerance);
  decoded.forEach((f, i) => {
    if (area(subtract(multi(f.geometry), pieces[i].shape)) + area(subtract(pieces[i].shape, multi(f.geometry))) > tolerance) throw new Error('Quantization/simplification changed a piece; increase resolution or vertex budget');
  });
  const adjacency = simplified.arcs.map(() => []);
  simplified.objects.pieces.geometries.forEach((g, i) => {
    for (const arc of new Set(g.arcs.flat(g.type === 'MultiPolygon' ? 2 : 1).map(a => a < 0 ? ~a : a))) adjacency[arc].push(pieces[i].id);
  });
  if (adjacency.some(a => a.length < 1 || a.length > 2)) throw new Error('Non-manifold arc adjacency');
  simplified.metadata = { version: 1, dates: snapshots.map(s => s.as_of), arc_pieces: adjacency };
  const owners = { version: 1, piece_ids: pieces.map(p => p.id), years: {} }, attributions = {};
  for (let y = 0; y < snapshots.length; y++) {
    const snapshot = snapshots[y];
    const entities = Object.fromEntries(snapshot.entities.map(e => { const { geometry: _geometry, ...metadata } = e; return [key(e), metadata]; }));
    owners.years[snapshot.as_of] = { owner_ids: pieces.map(p => p.owners[y]), entities };
    const sourceIds = [...new Set([...snapshot.entities.flatMap(e => [e.source_id, ...(e.attribution_source_ids || [])]), ...maskSourceIds])].sort(compare);
    attributions[snapshot.as_of] = sourceIds.map(id => {
      const source = registry.find(s => s.id === id);
      if (!source) throw new Error(`Missing attribution source ${id}`);
      return Object.fromEntries(['id', 'name', 'license', 'license_url', 'attribution', 'source_url'].map(k => [k, source[k]]));
    });
    if (!attributions[snapshot.as_of].length) throw new Error('Empty attribution set');
  }
  const separateArcs = snapshots.reduce((sum, s) => sum + topology({ year: collection(nodeVertices(s.entities.map(asFeature))) }, quantization).arcs.length, 0);
  return { topology: simplified, owners, attributions, report: { version: 1, years: reports, stats: {
    pieces: pieces.length, combined_arcs: simplified.arcs.length, separate_year_arcs: separateArcs,
    vertices: simplified.arcs.reduce((sum, arc) => sum + arc.length, 0)
  } }, snapshots };
}
