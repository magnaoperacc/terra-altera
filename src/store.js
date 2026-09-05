import { useSyncExternalStore } from 'react';
import { DEFAULT_MAP_COLORS } from './palette.js';
import { focusFor, normalizeFocus } from './focus.js';

// ---------------------------------------------------------------------------
// Tiny external store with undo/redo and local persistence. Only clean,
// app-owned state is stored; renderer-mutated GeoJSON never enters this store.
// ---------------------------------------------------------------------------

const HISTORY_LIMIT = 100;

function systemTheme() {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const defaults = {
  // document (undoable)
  data: {},            // { [regionKey]: { color, fields: [{k,v}] } }
  // Timeline: one wide CSV of region × year. `values[key][year]` holds the raw
  // cell text; the active year is turned into an ordinary data field and run
  // through the very same choropleth pipeline as hand-entered data.
  // `series` holds every timeline that has been imported, keyed by its name;
  // `label`/`years`/`values` are whichever one is currently displayed. Keeping
  // the active series duplicated at the top level is deliberate: every reader —
  // timeline.js, the exporters, older share links — sees exactly the shape it
  // always saw, and only the switcher knows there is more than one.
  timeline: {
    label: 'Value', years: [], values: {}, series: {},
    secondsPerFrame: 1, lockScale: true, showValues: false, compactValues: true
  },
  choropleth: {
    field: '', kind: null, ramp: 'blues', scale: 'linear',
    min: null, max: null, midpoint: null, reverse: false, categoryColors: {},
    prefixes: {},      // per-field unit shown in front of displayed numbers ($, €, …)
    customColors: { low: '#eef3fb', mid: '', high: '#12508f' }
  },
  // view (not undoable)
  theme: systemTheme(), // resolved theme used by SVG and WebGL
  themePreference: 'system', // 'system' | 'light' | 'dark'
  view: 'globe',       // 'globe' | 'map'
  projection: 'naturalEarth',
  detail: 'countries', // 'countries' | 'provinces'
  layers: { rivers: false, lakes: true, graticule: false },
  mapColors: DEFAULT_MAP_COLORS,
  // Rotations per minute, 0 for a still globe. This is exactly the unit
  // OrbitControls' `autoRotateSpeed` is in — 2.0 is one orbit every 30 seconds
  // — so it reaches three.js without conversion.
  rotationsPerMinute: 0,
  selection: null,     // regionKey
  // Area of focus: { key, detail, name }, or null. Unlike `selection` this is
  // part of the saved document — it travels with projects, share links, and
  // exports — because it says what the map is *about*, not what is under the
  // pointer right now.
  focus: null,
  playing: false,
  frameIndex: 0,
  webglOk: true,
  // View-only is a presentation mode, not a security boundary: the data still
  // travels inside the link. It is view state, never persisted, so a visitor
  // who makes an editable copy is not stuck in it on their next visit.
  viewOnly: false,
  // A view-only link may carry its timeline without the controls; like
  // `viewOnly`, this is presentation state and never persisted.
  staticTimeline: false,
  // Where the loaded data came from, for the list in the data panel. Labels
  // only — the rows themselves are derived from the data that actually exists,
  // so a share link with no provenance still lists what it carries.
  sources: { data: null, series: {} },
  shareMeta: null,     // { title, description, source, date, author }
  onboarded: false     // dismissed the first-visit choice
};

// The three named speeds this app used before the control became a number.
// Kept only so saved projects and older share links migrate to the rate they
// were actually turning at.
const LEGACY_RPM = { slow: 0.25, normal: 0.6, fast: 1.6 };

/** Rotations per minute, from either the new field or the old boolean pair. */
export function normalizeRotation(saved) {
  if (!saved || typeof saved !== 'object') return 0;
  const direct = Number(saved.rotationsPerMinute);
  if (Number.isFinite(direct)) return Math.max(0, Math.min(60, direct));
  // A stored project predating the numeric control: off means off, and on means
  // whichever of the three speeds it was set to.
  if (!saved.autoRotate) return 0;
  return LEGACY_RPM[saved.rotateSpeed] ?? LEGACY_RPM.normal;
}

/** The rate the control offers when a still globe is switched on. */
export const DEFAULT_RPM = LEGACY_RPM.normal;

/** Accept only a well-formed timeline; anything else falls back to an empty one. */
export function normalizeTimeline(t) {
  const base = defaults.timeline;
  if (!t || typeof t !== 'object') return base;
  const years = Array.isArray(t.years) ? t.years.map(String) : [];
  const values = t.values && typeof t.values === 'object' ? t.values : {};
  const seconds = Number(t.secondsPerFrame);
  const label = typeof t.label === 'string' && t.label.trim() ? t.label : base.label;
  // A project saved before multiple series existed has only the active one;
  // adopt it as the first entry so the switcher has something to show.
  const series = {};
  const source = t.series && typeof t.series === 'object' ? t.series : {};
  for (const [name, entry] of Object.entries(source)) {
    if (!name || !entry || typeof entry !== 'object') continue;
    const entryYears = Array.isArray(entry.years) ? entry.years.map(String) : [];
    if (!entryYears.length) continue;
    series[name] = { years: entryYears, values: entry.values && typeof entry.values === 'object' ? entry.values : {} };
  }
  if (years.length && !series[label]) series[label] = { years, values };
  // Written without the duplicate (see `persist`), so rehydrate the active
  // series from the set it was stored in.
  const active = series[label];
  const activeYears = years.length ? years : (active?.years || []);
  const activeValues = years.length ? values : (active?.values || {});
  return {
    label,
    years: activeYears,
    values: activeYears.length ? activeValues : {},
    series,
    secondsPerFrame: Number.isFinite(seconds) && seconds > 0 ? Math.min(60, seconds) : base.secondsPerFrame,
    lockScale: t.lockScale !== false,
    showValues: t.showValues === true,
    compactValues: t.compactValues !== false
  };
}

/** Swap which imported series is on screen, leaving the rest in place. */
export function activateSeries(timeline, label) {
  const entry = timeline.series?.[label];
  if (!entry) return timeline;
  return { ...timeline, label, years: entry.years, values: entry.values };
}

/** Add or replace one named series and make it the active one. */
export function putSeries(timeline, label, years, values) {
  const series = { ...(timeline.series || {}), [label]: { years, values } };
  return { ...timeline, label, years, values, series };
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem('idg-state') || 'null');
    if (!saved || typeof saved !== 'object') return defaults;
    const themePreference = ['light', 'dark'].includes(saved.themePreference) ? saved.themePreference : 'system';
    return {
      ...defaults,
      ...saved,
      data: saved.data && typeof saved.data === 'object' ? saved.data : {},
      timeline: normalizeTimeline(saved.timeline),
      choropleth: {
        ...defaults.choropleth,
        ...(saved.choropleth || {}),
        prefixes: saved.choropleth?.prefixes && typeof saved.choropleth.prefixes === 'object'
          ? saved.choropleth.prefixes
          : {},
        customColors: { ...defaults.choropleth.customColors, ...(saved.choropleth?.customColors || {}) }
      },
      layers: { ...defaults.layers, ...(saved.layers || {}) },
      mapColors: { ...defaults.mapColors, ...(saved.mapColors || {}) },
      focus: normalizeFocus(saved.focus),
      sources: {
        data: saved.sources?.data || null,
        series: saved.sources?.series && typeof saved.sources.series === 'object' ? saved.sources.series : {}
      },
      themePreference,
      theme: themePreference === 'system' ? systemTheme() : themePreference,
      selection: null,
      playing: false,
      frameIndex: 0,
      webglOk: true,
      viewOnly: false,
      staticTimeline: false,
      shareMeta: saved.shareMeta && typeof saved.shareMeta === 'object' ? saved.shareMeta : null,
      rotationsPerMinute: normalizeRotation(saved),
      onboarded: saved.onboarded === true
    };
  } catch { return defaults; }
}

let state = restore();
let past = [];
let future = [];
const listeners = new Set();

function persist() {
  try {
    const { webglOk, selection, playing, frameIndex, viewOnly, staticTimeline, ...clean } = state;
    // The active series is deliberately duplicated in memory — at the top level
    // and inside `series` — so every reader sees the shape it always saw. In
    // storage that duplicate is pure waste against an uncompressed quota: a
    // fifty-year timeline was writing its values twice, 400 KB where 200 KB
    // would do. `normalizeTimeline` puts it back on the way in.
    const timeline = clean.timeline;
    if (timeline?.series?.[timeline.label]) {
      const { years, values, ...rest } = timeline;
      clean.timeline = rest;
    }
    localStorage.setItem('idg-state', JSON.stringify(clean));
  } catch { /* storage may be disabled or full */ }
}

function emit() { persist(); listeners.forEach((l) => l()); }

export function getState() { return state; }

export function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }

function docSlice(s) { return { data: s.data, timeline: s.timeline, choropleth: s.choropleth }; }

/** Update view-level state (no history entry). */
export function set(patch) {
  state = { ...state, ...patch };
  emit();
}

/** Update document state, pushing an undo step. */
export function commit(patch) {
  past.push(docSlice(state));
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
  state = { ...state, ...patch };
  emit();
}

export function undo() {
  if (!past.length) return;
  future.push(docSlice(state));
  state = { ...state, ...past.pop() };
  emit();
}

export function redo() {
  if (!future.length) return;
  past.push(docSlice(state));
  state = { ...state, ...future.pop() };
  emit();
}

export function canUndo() { return past.length > 0; }
export function canRedo() { return future.length > 0; }

/** Replace the whole document (share-link load, JSON import). */
export function loadDocument(doc, viewPatch = {}) {
  past.push(docSlice(state));
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
  state = { ...state, ...doc, ...viewPatch };
  emit();
}

// --- region data helpers ---------------------------------------------------

export function setRegionColor(key, color) {
  const cur = state.data[key] || { fields: [] };
  const data = { ...state.data, [key]: { ...cur, color } };
  if (!color && !(cur.fields || []).length) delete data[key];
  commit({ data });
}

export function clearRegionColor(key) {
  const cur = state.data[key];
  if (!cur?.color) return;
  const data = { ...state.data, [key]: { ...cur } };
  delete data[key].color;
  if (!(data[key].fields || []).length) delete data[key];
  commit({ data });
}

export function setRegionFields(key, fields) {
  const cur = state.data[key] || {};
  const data = { ...state.data, [key]: { ...cur, fields } };
  if (!fields.length && !cur.color) delete data[key];
  commit({ data });
}

// --- area of focus ---------------------------------------------------------
// Set through `set`, not `commit`: like the view, the projection and the detail
// level, the focus is a framing decision rather than a data edit, and it should
// not spend an undo step or land between two edits in the history.

export function setFocus(region, detail) {
  set({ focus: focusFor(region, detail) });
}

export function clearFocus() {
  if (!state.focus) return;
  set({ focus: null });
}

export function resetRegion(key) {
  if (!state.data[key]) return;
  const data = { ...state.data };
  delete data[key];
  commit({ data });
}

// --- React hook ------------------------------------------------------------

export function useStore(selector = (s) => s) {
  return useSyncExternalStore(subscribe, () => selector(state));
}
