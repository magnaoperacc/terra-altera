import { parseNumeric } from './choropleth.js';

// ---------------------------------------------------------------------------
// The timeline is one wide CSV: region code down the first column, year across
// the top row. Rather than a second colouring path, the active year is folded
// into the ordinary region-data shape under `timeline.label`, so every existing
// choropleth control — ramp, scale, clamps, custom range, legend — applies to
// it unchanged. Only the year being folded in differs between frames.
// ---------------------------------------------------------------------------

export function hasTimeline(timeline) {
  return !!timeline && Array.isArray(timeline.years) && timeline.years.length > 0;
}

/** Clamp an index into the timeline's own range. */
export function clampIndex(timeline, index) {
  if (!hasTimeline(timeline)) return 0;
  const i = Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.max(0, Math.min(timeline.years.length - 1, i));
}

export function yearAt(timeline, index) {
  return hasTimeline(timeline) ? timeline.years[clampIndex(timeline, index)] : null;
}

/**
 * Region data with the chosen year's values merged in as a normal field.
 * A region carrying its own manual field of the same name keeps the manual one
 * only when the timeline has nothing for it that year.
 */
export function timelineFrame(data, timeline, index) {
  if (!hasTimeline(timeline)) return data;
  const year = yearAt(timeline, index);
  const label = timeline.label || 'Value';
  const merged = { ...data };
  for (const [key, byYear] of Object.entries(timeline.values || {})) {
    const v = byYear?.[year];
    if (v == null || v === '') continue;
    const entry = merged[key] || {};
    const fields = (entry.fields || []).filter((f) => f.k !== label);
    merged[key] = { ...entry, fields: [...fields, { k: label, v }] };
  }
  return merged;
}

/**
 * Minimum and maximum across *every* year. Without this the ramp would be
 * re-fitted each frame and the animation would show noise rather than change.
 */
export function timelineExtent(timeline) {
  if (!hasTimeline(timeline)) return null;
  let min = Infinity, max = -Infinity, count = 0;
  for (const byYear of Object.values(timeline.values || {})) {
    for (const year of timeline.years) {
      const n = parseNumeric(byYear?.[year]);
      if (n == null) continue;
      if (n < min) min = n;
      if (n > max) max = n;
      count++;
    }
  }
  return count ? { min, max, count } : null;
}

/** How many regions carry a value in the given year. */
export function coverageAt(timeline, index) {
  if (!hasTimeline(timeline)) return 0;
  const year = yearAt(timeline, index);
  let n = 0;
  for (const byYear of Object.values(timeline.values || {})) {
    const v = byYear?.[year];
    if (v != null && v !== '') n++;
  }
  return n;
}

/**
 * The fields the on-map switch may offer.
 *
 * Empty in two cases, and the switch hides itself in both. A timeline owns the
 * choice of measure — it is picked in the dock, beside the controls that play
 * it — so offering it here as well listed a timeline's placeholder name next to
 * a real column and read as a bug. And a single field is not a choice.
 */
export function switchableFields(fields, timeline) {
  if (hasTimeline(timeline)) return [];
  const usable = (fields || []).filter((f) => f && f.field && f.coverage > 0);
  return usable.length > 1 ? usable : [];
}
