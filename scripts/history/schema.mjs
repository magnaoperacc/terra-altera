// Canonical, JSON-safe adapter boundary. Geometry topology is checked by the
// build pipeline; this boundary checks shape, coordinates, identity and dates.
export const STATUSES = ['sovereign', 'colony', 'protectorate', 'dominion', 'condominium', 'occupied', 'disputed', 'unrecognized'];
export const CONFIDENCES = ['high', 'medium', 'low'];
const requireValue = (ok, message) => { if (!ok) throw new Error(message); };
const nonempty = (v) => typeof v === 'string' && v.trim().length > 0;
const qid = (v) => v === null || (typeof v === 'string' && /^Q[1-9]\d*$/.test(v));

export function asOfYear(year) {
  requireValue(Number.isInteger(year) && year >= 1900 && year <= 9999, 'History year must be an integer from 1900 to 9999');
  return `${year}-07-01`;
}

export function validateSnapshot(snapshot, { sourceId, asOf } = {}) {
  requireValue(snapshot && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.as_of), 'Snapshot requires an ISO as_of date');
  const date = new Date(`${snapshot.as_of}T00:00:00Z`);
  requireValue(Number.isFinite(+date) && date.toISOString().slice(0, 10) === snapshot.as_of, 'Invalid as_of date');
  if (asOf) requireValue(snapshot.as_of === asOf, `Expected as_of ${asOf}`);
  requireValue(Array.isArray(snapshot.entities), 'Snapshot entities must be an array');
  const ids = new Set();
  for (const entity of snapshot.entities) {
    requireValue(entity && nonempty(entity.id) && !ids.has(entity.id), 'Entity id must be nonempty and unique within snapshot');
    ids.add(entity.id);
    requireValue(nonempty(entity.name), `Missing name for ${entity.id}`);
    requireValue(qid(entity.qid) && qid(entity.sovereign_qid), `Invalid or missing QID for ${entity.id}`);
    requireValue(STATUSES.includes(entity.status), `Invalid status for ${entity.id}`);
    requireValue(CONFIDENCES.includes(entity.confidence), `Invalid confidence for ${entity.id}`);
    requireValue(nonempty(entity.source_id) && (!sourceId || entity.source_id === sourceId), `Invalid source_id for ${entity.id}`);
    if (entity.attribution_source_ids !== undefined) requireValue(Array.isArray(entity.attribution_source_ids) && entity.attribution_source_ids.every(nonempty), `Invalid attribution sources for ${entity.id}`);
    for (const key of ['name_local', 'notes']) {
      requireValue(entity[key] === undefined || typeof entity[key] === 'string', `Invalid ${key} for ${entity.id}`);
    }
    const g = entity.geometry;
    requireValue(g && ['Polygon', 'MultiPolygon'].includes(g.type), `Invalid geometry for ${entity.id}`);
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    requireValue(Array.isArray(polygons) && polygons.length > 0, 'Geometry requires polygons');
    for (const polygon of polygons) {
      requireValue(Array.isArray(polygon) && polygon.length > 0, 'Polygon requires rings');
      for (const ring of polygon) {
        requireValue(Array.isArray(ring) && ring.length >= 4, 'Ring requires at least four positions');
        for (const p of ring) requireValue(Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90, 'Coordinates must be EPSG:4326 longitude/latitude');
        requireValue(ring[0].every((n, i) => n === ring.at(-1)[i]), 'Ring must be closed');
      }
    }
  }
  return snapshot;
}

export function validateRegistry(registry) {
  requireValue(Array.isArray(registry) && registry.length > 0, 'Registry must be a nonempty array');
  const ids = new Set();
  for (const source of registry) {
    requireValue(source && nonempty(source.id) && !ids.has(source.id), 'Source ids must be unique');
    ids.add(source.id);
    for (const key of ['name', 'license', 'license_url', 'attribution', 'source_url', 'adapter']) requireValue(nonempty(source[key]), `Source ${source.id} requires ${key}`);
    requireValue(['CC0', 'CC BY 4.0', 'Public domain'].includes(source.license), `Unsupported commercial-use license for ${source.id}`);
    requireValue(Number.isFinite(source.priority), 'Source priority must be finite');
    if (source.overrides !== undefined) {
      requireValue(Array.isArray(source.overrides) && source.overrides.every(target => target &&
        ((nonempty(target.id) && target.qid === undefined) || (target.id === undefined && target.qid !== null && qid(target.qid)))), 'Overrides require exactly one id or qid');
    }
    const c = source.coverage;
    requireValue(c && Array.isArray(c.years) && c.years.length === 2 && c.years.every(Number.isInteger) && c.years[0] <= c.years[1], 'Coverage requires an ordered year range');
    requireValue(Array.isArray(c.bbox) && c.bbox.length === 4 && c.bbox.every(Number.isFinite) && c.bbox[0] >= -180 && c.bbox[2] <= 180 && c.bbox[1] >= -90 && c.bbox[3] <= 90 && c.bbox[0] < c.bbox[2] && c.bbox[1] < c.bbox[3], 'Coverage requires a non-wrapping EPSG:4326 bbox');
    requireValue(Array.isArray(c.entity_types) && c.entity_types.length > 0 && c.entity_types.every(nonempty), 'Coverage requires entity_types');
  }
  return registry;
}
