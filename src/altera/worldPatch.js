import { serializeAlteraWorld } from './storage.js';

const EMPTY_TIMELINE = { years: [], values: {}, series: {} };

/** Colour, area and notes for each polity, keeping values the person added themselves. */
export function polityData(world, previous = {}) {
  return Object.fromEntries(world.doc.polities.map((p) => [p.key, {
    color: p.color,
    fields: [
      { k: 'Area (km²)', v: Number(p.areaKm2 || 0).toLocaleString() },
      ...(p.notes ? [{ k: 'Notes', v: p.notes }] : []),
      ...(previous[p.key]?.fields || []).filter((f) => f.k !== 'Area (km²)' && f.k !== 'Notes')
    ]
  }]));
}

const sourceOf = (world) => ({ kind: 'altera', name: world.name });

/** Border edits: the same polities, so their values stay. */
export const editedWorld = (state, world, serialized = serializeAlteraWorld(world)) => ({
  alteraWorld: serialized, showAlteraWorld: true, focus: null,
  data: polityData(world, state.data),
  sources: { ...state.sources, data: sourceOf(world) }
});

/**
 * Another picture in place of this one. Polities are numbered from one in every
 * picture, so values, timeline and styling made for the old ones would land on
 * strangers; they go. Points are placed on the Earth itself and stay.
 */
export const replacedWorld = (state, world, serialized = serializeAlteraWorld(world)) => ({
  alteraWorld: serialized, showAlteraWorld: true, focus: null,
  data: polityData(world), derived: [], points: state.points,
  timeline: { ...state.timeline, ...EMPTY_TIMELINE, label: 'Value' },
  choropleth: { ...state.choropleth, field: '', kind: null, min: null, max: null, midpoint: null, categoryColors: {}, prefixes: {} },
  sources: { data: sourceOf(world), series: {} }
});

/** The document of a world that has just been imported. `projections` are those the 2D map can draw. */
export const importedDocument = (world, projections = {}, serialized = serializeAlteraWorld(world)) => ({
  v: 1, destination: 'create', alteraWorld: serialized, data: polityData(world),
  ...(projections[world.alignment?.projection] ? { projection: world.alignment.projection } : {}),
  sources: { data: sourceOf(world), series: {} }
});
