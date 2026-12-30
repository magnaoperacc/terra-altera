import { viewBounds, worldXToLng, worldYToLat } from './editorView.js';

// ---------------------------------------------------------------------------
// Turns the polity label grid into pixels for the editor map.
//
// Smooth mode rounds the grid's staircase into clean borders: around each
// border the nearest cells vote with B-spline weights, and the margin between
// the top two votes gives an anti-aliased distance to the border. The 5 x 5
// kernel hides grid steps best; the 3 x 3 one keeps single painted cells. Land labels are carried a few cells out to sea so the caller can clip
// the result to a real vector coastline.
//
// Pixel mode shows the exact cells, for painting.
// ---------------------------------------------------------------------------

/** Render-grid value for land no polity holds. Sea is 0. */
export const UNMAPPED = -1;

/** For each cell, the land cell it takes its label from (-1 = open sea). */
export function buildCoastSource(earthMask, reach = 3) {
  const { width: W, height: H, land } = earthMask;
  const source = new Int32Array(W * H).fill(-1);
  let ring = [];
  for (let i = 0; i < source.length; i++) {
    if (land[i]) source[i] = i;
    if (earthMask.coast[i]) ring.push(i);
  }
  const rim = [];
  for (let step = 0; step < reach; step++) {
    const next = [];
    for (const i of ring) {
      const x = i % W, y = (i - x) / W;
      for (let dy = -1; dy <= 1; dy++) {
        if (y + dy < 0 || y + dy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const n = (y + dy) * W + ((x + dx + W) % W);
          if (source[n] >= 0) continue;
          source[n] = source[i];
          next.push(n);
          rim.push(n);
        }
      }
    }
    ring = next;
  }
  return { source, rim: Int32Array.from(rim) };
}

const REFRESH_PAD = 5;

/** Recompute `grid` from `labels`, over a cell window or everywhere. */
export function refreshRenderGrid(grid, labels, earthMask, coast, window = null) {
  const { W, H, ids, edge } = grid;
  const { source } = coast;
  const c0 = window ? Math.max(0, window[0] - REFRESH_PAD) : 0;
  const r0 = window ? Math.max(0, window[1] - REFRESH_PAD) : 0;
  const c1 = window ? Math.min(W - 1, window[2] + REFRESH_PAD) : W - 1;
  const r1 = window ? Math.min(H - 1, window[3] + REFRESH_PAD) : H - 1;
  for (let y = r0; y <= r1; y++) {
    for (let x = c0, i = y * W + c0; x <= c1; x++, i++) {
      const s = source[i];
      ids[i] = s < 0 ? 0 : (labels[s] > 0 ? labels[s] : UNMAPPED);
    }
  }
  for (let y = r0; y <= r1; y++) {
    const up = y > 0 ? -W : 0, down = y + 1 < H ? W : 0;
    for (let x = c0, i = y * W + c0; x <= c1; x++, i++) {
      const id = ids[i];
      if (!id) { edge[i] = 0; continue; }
      const l = x > 0 ? -1 : W - 1, r = x + 1 < W ? 1 : 1 - W;
      const differs = (n) => n !== 0 && n !== id;
      edge[i] = differs(ids[i + l]) || differs(ids[i + r]) || differs(ids[i + up]) || differs(ids[i + down])
        || differs(ids[i + up + l]) || differs(ids[i + up + r])
        || differs(ids[i + down + l]) || differs(ids[i + down + r]) ? 1 : 0;
    }
  }
  // 1 = a border within one cell, 2 = within two (only the wide kernel cares).
  for (let y = r0; y <= r1; y++) {
    const up = y > 0 ? -W : 0, down = y + 1 < H ? W : 0;
    for (let x = c0, i = y * W + c0; x <= c1; x++, i++) {
      if (edge[i] || !ids[i]) continue;
      const l = x > 0 ? -1 : W - 1, r = x + 1 < W ? 1 : 1 - W;
      if (edge[i + l] === 1 || edge[i + r] === 1 || edge[i + up] === 1 || edge[i + down] === 1
        || edge[i + up + l] === 1 || edge[i + up + r] === 1
        || edge[i + down + l] === 1 || edge[i + down + r] === 1) edge[i] = 2;
    }
  }
  return grid;
}

export function buildRenderGrid(labels, earthMask, coast) {
  const { width: W, height: H } = earthMask;
  return refreshRenderGrid({ W, H, ids: new Int16Array(W * H), edge: new Uint8Array(W * H) }, labels, earthMask, coast);
}

/** Fractional column per screen x and row per screen y; NaN beyond the world. */
function axisTables(w, h, view, W, H) {
  const [minX, minY] = viewBounds(view, w, h);
  const cols = new Float64Array(w), rows = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    const c = ((worldXToLng(minX + (x + 0.5) / view.k) + 180) / 360) * W;
    cols[x] = c >= 0 && c < W ? c : NaN;
  }
  for (let y = 0; y < h; y++) {
    const r = ((90 - worldYToLat(minY + (y + 0.5) / view.k)) / 180) * H;
    rows[y] = r >= 0 && r < H ? r : NaN;
  }
  return { cols, rows };
}

/** Quadratic (3-wide) or quartic (5-wide) B-spline weights at fraction t of a cell. */
function splineWeights(out, t, wide) {
  if (!wide) {
    out[0] = 0.5 * (1 - t) * (1 - t);
    out[2] = 0.5 * t * t;
    out[1] = 1 - out[0] - out[2];
    return;
  }
  const u = 1 - t;
  out[0] = (u * u * u * u) / 24;
  out[4] = (t * t * t * t) / 24;
  out[1] = (1 + 4 * u + 6 * u * u + 4 * u * u * u - 4 * u * u * u * u) / 24;
  out[3] = (1 + 4 * t + 6 * t * t + 4 * t * t * t - 4 * t * t * t * t) / 24;
  out[2] = 1 - out[0] - out[1] - out[3] - out[4];
}

const pack = (r, g, b) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;

/**
 * Paint `grid` into `out` (a w x h Uint32Array over RGBA bytes; sea stays
 * transparent). `selectedOut`, if given, receives an anti-aliased mask of `selectedId`.
 *
 *   colors:   Map or array of polity id -> [r, g, b]
 *   unmapped: [[r, g, b], [r, g, b]] hatch pair
 *   border:   border half-width in output pixels
 *   wide:     round borders over 5 cells rather than 3
 *   land:     pass the earth land mask to draw exact cells instead
 */
export function rasterizeView(out, w, h, view, grid, { colors, unmapped, border = 0.8, wide = false, land = null, selectedOut = null, selectedId = 0, selectedIds = null }) {
  const { W, H, ids, edge } = grid;
  const { cols, rows } = axisTables(w, h, view, W, H);
  const cellPx = (view.k * 2 * Math.PI) / W;
  let maxId = 0;
  for (const [id] of colors) if (id > maxId) maxId = id;
  if (selectedId > maxId) maxId = selectedId;
  if (selectedIds) for (const id of selectedIds) if (id > maxId) maxId = id;
  const fill = new Uint32Array(maxId + 1).fill(pack(150, 150, 150));
  const line = new Uint32Array(maxId + 1).fill(pack(60, 60, 60));
  const parts = new Uint8Array((maxId + 1) * 3).fill(150);
  const isSelected = new Uint8Array(maxId + 1);
  if (selectedIds && selectedIds.size > 0) {
    for (const id of selectedIds) if (id > 0 && id <= maxId) isSelected[id] = 1;
  } else if (selectedId > 0 && selectedId <= maxId) {
    isSelected[selectedId] = 1;
  }
  for (const [id, [r, g, b]] of colors) {
    fill[id] = pack(r, g, b);
    line[id] = pack(r * 0.34, g * 0.34, b * 0.34);
    parts.set([r, g, b], id * 3);
  }
  const hatch = [pack(...unmapped[0]), pack(...unmapped[1])];
  const flat = (id, x, y) => (id > 0 ? fill[id] : hatch[((x + y) >> 2) & 1]);

  out.fill(0);
  selectedOut?.fill(0);
  const seen = new Int32Array(25), votes = new Float64Array(25);
  const wx = new Float64Array(5), wy = new Float64Array(5);
  const reach = wide ? 2 : 1;
  // How fast the vote margin grows per cell across a straight border.
  const slope = wide ? 115 / 96 : 1.5;

  for (let y = 0; y < h; y++) {
    const fr = rows[y];
    if (Number.isNaN(fr)) continue;
    const row = Math.floor(fr), ty = fr - row;
    splineWeights(wy, ty, wide);
    for (let x = 0, o = y * w; x < w; x++, o++) {
      const fc = cols[x];
      if (Number.isNaN(fc)) continue;
      const col = Math.floor(fc), i = row * W + col;
      const id = ids[i];
      if (!id) continue;

      if (land) {
        if (!land[i]) continue;
        const tx = fc - col, t = 1 / cellPx;
        const other = (n) => ids[n] !== id && land[n];
        const onLine = edge[i] && (
          (tx < t && col > 0 && other(i - 1)) || (tx > 1 - t && col + 1 < W && other(i + 1))
          || (ty < t && row > 0 && other(i - W)) || (ty > 1 - t && row + 1 < H && other(i + W)));
        out[o] = onLine ? (id > 0 ? line[id] : line[0]) : flat(id, x, y);
        if (selectedOut && id > 0 && isSelected[id]) selectedOut[o] = 0xffffffff;
        continue;
      }

      if (!edge[i] || edge[i] > reach) {
        out[o] = flat(id, x, y);
        if (selectedOut && id > 0 && isSelected[id]) selectedOut[o] = 0xffffffff;
        continue;
      }

      const tx = fc - col;
      splineWeights(wx, tx, wide);
      let kinds = 0;
      for (let dy = -reach; dy <= reach; dy++) {
        const rr = row + dy;
        if (rr < 0 || rr >= H) continue;
        for (let dx = -reach; dx <= reach; dx++) {
          const n = ids[rr * W + ((col + dx + W) % W)];
          if (!n) continue;
          const weight = wx[dx + reach] * wy[dy + reach];
          let k = 0;
          while (k < kinds && seen[k] !== n) k++;
          if (k === kinds) { seen[k] = n; votes[k] = 0; kinds++; }
          votes[k] += weight;
        }
      }
      let a = 0, b = -1;
      for (let k = 1; k < kinds; k++) {
        if (votes[k] > votes[a]) { b = a; a = k; } else if (b < 0 || votes[k] > votes[b]) b = k;
      }
      const top = seen[a];
      const dist = b < 0 ? Infinity : ((votes[a] - votes[b]) / slope) * cellPx;
      if (selectedOut) {
        const topSel = top > 0 && isSelected[top];
        const bSel = b >= 0 && seen[b] > 0 && isSelected[seen[b]];
        const cover = topSel && bSel ? 1 : topSel ? 0.5 + dist : bSel ? 0.5 - dist : 0;
        if (cover > 0) selectedOut[o] = ((Math.min(1, cover) * 255) << 24 | 0xffffff) >>> 0;
      }
      const ink = Math.min(1, border + 0.5 - dist);
      if (ink <= 0) { out[o] = flat(top, x, y); continue; }
      const p = Math.max(0, top) * 3, q = Math.max(0, seen[b]) * 3;
      const base = flat(top, x, y);
      const mix = (shift, c) => {
        const from = (base >>> shift) & 255;
        return from + ((parts[p + c] + parts[q + c]) * 0.17 - from) * ink;
      };
      out[o] = pack(mix(0, 0), mix(8, 1), mix(16, 2));
    }
  }
}

/**
 * Where to write each polity's name: the roomiest inland point of its largest
 * body of land. Returns Map id -> { lng, lat, room, span }, where `room` is
 * degrees to the nearest border and `span` the clear width in degrees.
 */
export function computePolityLabels(labels, W, H) {
  const step = Math.max(1, Math.round(W / 720));
  const w = Math.floor(W / step), h = Math.floor(H / step);
  const small = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) small[y * w + x] = labels[(y * step + (step >> 1)) * W + x * step + (step >> 1)];
  }
  const dist = new Uint16Array(w * h);
  const relax = (i, id, ns) => {
    let d = 65535;
    for (const n of ns) d = Math.min(d, n < 0 || small[n] !== id ? 0 : dist[n]);
    return d + 1;
  };
  const at = (x, y) => (x < 0 || x >= w || y < 0 || y >= h ? -1 : y * w + x);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (small[i] > 0) dist[i] = relax(i, small[i], [at(x - 1, y), at(x, y - 1), at(x - 1, y - 1), at(x + 1, y - 1)]);
    }
  }
  const best = new Map();
  for (let y = h - 1; y >= 0; y--) {
    const weight = Math.cos(((90 - ((y + 0.5) / h) * 180) * Math.PI) / 180);
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x, id = small[i];
      if (id <= 0) continue;
      dist[i] = Math.min(dist[i], relax(i, id, [at(x + 1, y), at(x, y + 1), at(x + 1, y + 1), at(x - 1, y + 1)]));
      const score = dist[i] * weight;
      if (score > (best.get(id)?.score ?? 0)) best.set(id, { score, x, y, d: dist[i] });
    }
  }
  const out = new Map();
  for (const [id, { x, y, d }] of best) {
    let x0 = x, x1 = x;
    while (x0 > 0 && small[y * w + x0 - 1] === id) x0--;
    while (x1 + 1 < w && small[y * w + x1 + 1] === id) x1++;
    // Centre along the row, but never leave the roomy part for a thin arm.
    const mid = Math.max(x - d, Math.min(x + d, (x0 + x1) / 2));
    out.set(id, {
      lng: -180 + ((mid + 0.5) / w) * 360,
      lat: 90 - ((y + 0.5) / h) * 180,
      room: (d * 360) / w,
      span: (2 * Math.min(mid - x0 + 0.5, x1 - mid + 0.5) * 360) / w
    });
  }
  return out;
}
