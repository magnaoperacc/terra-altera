// ---------------------------------------------------------------------------
// View math for the polity editor map.
//
// The map is drawn in Miller cylindrical: x depends only on longitude and y
// only on latitude, so the equirectangular label grid still maps to the screen
// one column table and one row table at a time.
//
// World units are radians of longitude. A view is { k, cx, cy }: pixels per
// world unit, and the world point at the centre of the frame (y grows south).
// ---------------------------------------------------------------------------

const RAD = Math.PI / 180;
export const MAX_ZOOM = 40;

export const lngToWorldX = (lng) => lng * RAD;
export const latToWorldY = (lat) => -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * RAD));
export const worldXToLng = (x) => x / RAD;
export const worldYToLat = (y) => (2.5 * (Math.atan(Math.exp(-0.8 * y)) - Math.PI / 4)) / RAD;

const WORLD_TOP = latToWorldY(90);
const WORLD_BOTTOM = latToWorldY(-90);
const HOME_TOP = latToWorldY(84);
const HOME_BOTTOM = latToWorldY(-60);

/** The opening view: full width, inhabited latitudes always in frame. */
export function defaultView(w, h) {
  const k = Math.min(w / (2 * Math.PI), h / (HOME_BOTTOM - HOME_TOP));
  const visible = h / k;
  // Spare height goes to Antarctica, not to empty sea above the Arctic.
  const cy = Math.min(HOME_TOP + visible / 2, Math.max(0, WORLD_BOTTOM - visible / 2));
  return { k, cx: 0, cy };
}

const minScale = (w, h) => Math.min(defaultView(w, h).k, h / (WORLD_BOTTOM - WORLD_TOP));

export const viewZoom = (view, w, h) => view.k / defaultView(w, h).k;

const clampAxis = (centre, half, lo, hi) => (
  half * 2 >= hi - lo ? (lo + hi) / 2 : Math.max(lo + half, Math.min(hi - half, centre))
);

/** Keep the world covering the frame, or centred when it is smaller than it. */
export function clampView(view, w, h) {
  const k = Math.max(minScale(w, h), Math.min(defaultView(w, h).k * MAX_ZOOM, view.k));
  return {
    k,
    cx: clampAxis(view.cx, w / k / 2, -Math.PI, Math.PI),
    cy: clampAxis(view.cy, h / k / 2, WORLD_TOP, WORLD_BOTTOM)
  };
}

/** Scale by `factor`, holding the world point under (sx, sy) still. */
export function zoomViewAt(view, factor, sx, sy, w, h) {
  const { k } = clampView({ ...view, k: view.k * factor }, w, h);
  const wx = view.cx + (sx - w / 2) / view.k;
  const wy = view.cy + (sy - h / 2) / view.k;
  return clampView({ k, cx: wx - (sx - w / 2) / k, cy: wy - (sy - h / 2) / k }, w, h);
}

export function lngLatToScreen(view, w, h, lng, lat) {
  return [
    (lngToWorldX(lng) - view.cx) * view.k + w / 2,
    (latToWorldY(lat) - view.cy) * view.k + h / 2
  ];
}

/** [lng, lat] under a frame point, or null off the edge of the world. */
export function screenToLngLat(view, w, h, sx, sy) {
  const x = view.cx + (sx - w / 2) / view.k;
  const y = view.cy + (sy - h / 2) / view.k;
  if (x < -Math.PI || x >= Math.PI || y <= WORLD_TOP || y >= WORLD_BOTTOM) return null;
  return [worldXToLng(x), worldYToLat(y)];
}

/** World-unit bounds of the frame: [minX, minY, maxX, maxY]. */
export function viewBounds(view, w, h) {
  const hw = w / view.k / 2, hh = h / view.k / 2;
  return [view.cx - hw, view.cy - hh, view.cx + hw, view.cy + hh];
}
