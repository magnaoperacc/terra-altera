// ---------------------------------------------------------------------------
// The homepage's self-running import, as a function of time.
//
// `demoFrame(data, t)` answers everything the card draws at `t` seconds into
// the loop. Nothing is accumulated between frames, so any moment can be jumped
// to, paused on, or checked by a test. The data is a recording of the app's own
// engine: see `scripts/prepare-altera-demo.mjs`.
//
// Positions are in source-image pixels. The camera maps those onto the stage,
// which shares the image's dimensions, so an unzoomed camera is the identity.
// ---------------------------------------------------------------------------

export const STAGES = [
  // `still` is the moment that best sums a stage up, shown when not playing.
  { id: 'source', tab: 'Source PNG', length: 5.6, still: 4.6 },
  { id: 'warp', tab: 'Detect & Distort', length: 13.4, still: 4.5 },
  { id: 'polities', tab: 'Extracted Polities', length: 13, still: 11.4 }
].map((stage, i, all) => ({ ...stage, start: all.slice(0, i).reduce((sum, s) => sum + s.length, 0) }));

export const DEMO_LENGTH = STAGES.reduce((sum, stage) => sum + stage.length, 0);

const clamp = (n) => Math.max(0, Math.min(1, n));
const ease = (n) => n * n * (3 - 2 * n);
const mix = (a, b, n) => a + (b - a) * n;
/** 0 before `from`, 1 after `to`, eased between. */
const ramp = (t, from, to) => ease(clamp((t - from) / (to - from)));

/** Eased travel through `[time, x, y]` stops, resting between equal ones. */
function travel(stops, t) {
  let i = 0;
  while (i < stops.length - 2 && t >= stops[i + 1][0]) i++;
  const [t0, x0, y0] = stops[i];
  const [t1, x1, y1] = stops[i + 1];
  const n = ramp(t, t0, t1);
  return [mix(x0, x1, n), mix(y0, y1, n)];
}

// --- stage 1: a file is carried in and dropped ----------------------------------
const CARRY = 0.24;
const DROP = 2.7;
const SOURCE_REST = [760, 420];

function sourceFrame(data, t) {
  const cursor = travel([[0.2, 1120, 570], [2.3, 690, 385], [3.2, 690, 385], [4.2, ...SOURCE_REST]], t);
  const open = ramp(t, DROP, DROP + 1);
  const k = mix(CARRY, 1, open);
  // The thumbnail hangs from the cursor by its lower right corner.
  const held = [cursor[0] - data.width * CARRY * 0.8, cursor[1] - data.height * CARRY * 0.8];
  return {
    camera: { k, x: mix(held[0], 0, open), y: mix(held[1], 0, open) },
    dropzone: 1 - open,
    image: ramp(t, 0, 0.5),
    cursor: { x: cursor[0], y: cursor[1], down: t < DROP, shown: ramp(t, 0, 0.4) },
    revealed: Math.floor(clamp((t - DROP - 0.7) / 1) * 4),
    note: t < DROP ? 'Drop in any flat map of Earth' : `The Years of Rice and Salt · ${data.width} × ${data.height}`
  };
}

// --- stage 2: projections are tried, then one region is bent --------------------
const TRY_EVERY = 1.2;
const ZOOM = 2.7;

function warpFrame(data, t) {
  const { candidates, region } = data;
  const [bx, by, bw, bh] = region.box;
  const pin = region.pins[region.middle];
  const last = candidates.length - 1;

  // Slides the coastline from each candidate to the next, resting on each.
  let shape = 0;
  for (let i = 0; i < last; i++) shape += ramp(t, 1.1 + i * TRY_EVERY, 1.7 + i * TRY_EVERY);
  const current = Math.round(shape);

  const drawn = ramp(t, 5.6, 6.7);
  const zoom = ramp(t, 7, 8) - ramp(t, 12.2, 13.2);
  const k = mix(1, ZOOM, zoom);
  const camera = {
    k,
    x: zoom * (data.width / 2 - ZOOM * (bx + bw / 2)),
    y: zoom * (data.height / 2 - ZOOM * (by + bh / 2))
  };
  const settle = ramp(t, 10.6, 11.4);
  const pull = ramp(t, 9, 10.2) * (1 - settle);
  const held = [pin[0] + region.pull[0], pin[1] + region.pull[1]];
  const at = travel([
    [4.5, ...SOURCE_REST], [5.4, bx, by], [5.6, bx, by], [6.7, bx + bw, by + bh], [7.9, bx + bw, by + bh],
    [8.7, ...pin], [9, ...pin], [10.2, ...held], [10.6, ...held], [12.2, ...held], [13.2, ...SOURCE_REST]
  ], t);

  let note = `Trying ${candidates[current].label}…`;
  if (t >= 4.1) note = `Best match: ${candidates[last].label}, centered on ${data.meridian}°E`;
  if (t >= 5.5) note = `Drag a box around ${region.label}`;
  if (t >= 8.4) note = 'Pull a pin and only the box bends';
  if (t >= 10.5) note = `Auto-fit: ${region.before}% → ${region.after}% overlap in the box`;

  return {
    camera,
    image: 1,
    coast: ramp(t, 0.2, 0.8),
    shape, pull, settle,
    box: t < 5.6 ? null : { w: bw * drawn, h: bh * drawn, shown: 1 - ramp(t, 12.2, 13) },
    pins: ramp(t, 7.4, 8) - ramp(t, 12.2, 12.8),
    cursor: {
      x: at[0] * k + camera.x, y: at[1] * k + camera.y,
      down: (t >= 5.5 && t < 6.8) || (t >= 8.9 && t < 10.4), shown: 1
    },
    revealed: current + 1,
    active: t >= 4.1 ? last : current,
    note
  };
}

// --- stage 3: the cursor reads each polity in turn ------------------------------
const VISIT_FROM = 1.2;
const VISIT = 2.4;
const MOVE = 0.9;

function politiesFrame(data, t) {
  const visits = data.polities.filter((polity) => polity.at);
  const stops = [[VISIT_FROM, ...SOURCE_REST]];
  visits.forEach(({ at }, i) => {
    stops.push([VISIT_FROM + i * VISIT + MOVE, ...at], [VISIT_FROM + (i + 1) * VISIT, ...at]);
  });
  const end = VISIT_FROM + visits.length * VISIT;
  stops.push([end + 1, ...SOURCE_REST]);
  const [x, y] = travel(stops, t);

  // A polity is read from just before the cursor settles until it moves off.
  const since = t - VISIT_FROM - MOVE + 0.15;
  const index = Math.floor(since / VISIT);
  const reading = since >= 0 && index < visits.length && since - index * VISIT < VISIT - MOVE + 0.3;
  const active = reading ? index : null;

  let note = 'Ocean, frame and legend removed';
  if (since >= 0) note = `Found ${visits[Math.min(index, visits.length - 1)].name}`;
  if (t >= end) note = `${visits.length} powers and Antarctica, ready to edit in 2D and 3D`;

  return {
    camera: { k: 1, x: 0, y: 0 },
    image: 1 - ramp(t, 0.1, 1.2),
    coast: 1 - ramp(t, 0, 0.7),
    shape: data.candidates.length - 1, pull: 0, settle: 1,
    polities: ramp(t, 0.1, 1.2),
    cursor: { x, y, down: false, shown: 1 - ramp(t, 12.4, 12.9) },
    revealed: since < 0 ? 0 : Math.min(index + 1, visits.length),
    active,
    fade: 1 - ramp(t, 12.4, 12.95),
    note
  };
}

const FRAMES = { source: sourceFrame, warp: warpFrame, polities: politiesFrame };
const REST = {
  dropzone: 0, coast: 0, shape: 0, pull: 0, settle: 0, box: null, pins: 0,
  polities: 0, active: null, fade: 1
};

export function demoFrame(data, time) {
  const t = ((time % DEMO_LENGTH) + DEMO_LENGTH) % DEMO_LENGTH;
  const stage = STAGES.findLast((s) => t >= s.start);
  const local = t - stage.start;
  return { ...REST, stage: stage.id, progress: local / stage.length, ...FRAMES[stage.id](data, local) };
}

/**
 * The coastline as an SVG path. `shape` runs along the candidates (2.5 is
 * halfway between the third and fourth); `pull` and `settle` blend in the
 * region box's bent and fitted coastlines.
 */
export function coastPath(data, { shape = 0, pull = 0, settle = 0 }) {
  const { points, lengths } = data.coast;
  const xy = Float64Array.from(points);
  const from = Math.floor(shape);
  const share = shape - from;
  for (const [candidate, weight] of [[from, 1 - share], [from + 1, share]]) {
    // The winning candidate is the base the others are measured from.
    const offsets = weight && data.candidates[candidate]?.offsets;
    if (offsets) for (let i = 0; i < xy.length; i++) xy[i] += offsets[i] * weight;
  }
  for (const [moved, weight] of [[data.region.pulled, pull], [data.region.fitted, settle]]) {
    if (!weight) continue;
    for (let i = 0; i < moved.length; i += 3) {
      xy[moved[i] * 2] += moved[i + 1] * weight;
      xy[moved[i] * 2 + 1] += moved[i + 2] * weight;
    }
  }
  let d = '';
  let i = 0;
  for (const length of lengths) {
    for (let j = 0; j < length; j++, i += 2) d += `${j ? 'L' : 'M'}${xy[i].toFixed(1)} ${xy[i + 1].toFixed(1)}`;
  }
  return d;
}

export const formatArea = (km2) => `${(km2 / 1e6).toFixed(1)}M km²`;
