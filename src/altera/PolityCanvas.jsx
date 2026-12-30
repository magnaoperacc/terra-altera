import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  assignPolityBox,
  assignPolityLasso,
  clonePolityDoc,
  computePolityStats,
  floodFillPolity,
  hexToRgb,
  paintPolityPixelStroke,
  selectPolitiesByBoxColor
} from './polityExtract.js';
import { loadBaseShapes, provinceShape, visiblePath } from './editorGeometry.js';
import { buildCoastSource, buildRenderGrid, computePolityLabels, rasterizeView, refreshRenderGrid } from './editorRaster.js';
import {
  clampView, defaultView, lngLatToScreen, screenToLngLat, viewBounds, viewZoom, worldXToLng, worldYToLat, zoomViewAt
} from './editorView.js';
import { buildWarpedProjection } from './warp.js';

// ---------------------------------------------------------------------------
// The editor's map. Two stacked canvases: the base (sea, polities, coastlines,
// province borders, names, selection outline) and a light overlay for whatever
// follows the pointer, so hovering never redraws the world.
//
// While the view is moving the base is rasterized at CSS resolution; it sharpens
// to full device resolution as soon as it settles.
// ---------------------------------------------------------------------------

const PIXEL_TOOLS = new Set(['brush', 'box', 'lasso', 'fill', 'eyedropper']);
const PIXEL_CELL = 6; // CSS px per grid cell at which painting shows exact cells
const SETTLE_MS = 140;

const THEMES = {
  light: {
    sea: '#d3e0ee', graticule: 'rgba(60, 90, 130, 0.13)', shore: 'rgba(30, 45, 66, 0.72)',
    unmapped: [[226, 224, 217], [207, 205, 197]], unmappedCss: '#d9d7cf'
  },
  dark: {
    sea: '#18232f', graticule: 'rgba(170, 200, 235, 0.09)', shore: 'rgba(4, 8, 13, 0.85)',
    unmapped: [[74, 84, 96], [60, 69, 80]], unmappedCss: '#434d59'
  }
};

function useTheme() {
  const read = () => document.documentElement.dataset.theme
    || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const update = () => setTheme(read());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', update);
    return () => { observer.disconnect(); media.removeEventListener('change', update); };
  }, []);
  return theme;
}

const sized = (canvas, w, h) => {
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return canvas;
};

/** Detected names carry "(+ others)" lists that only suit the side panel. */
const mapName = (name) => name.replace(/\s*\(\+.*\)\s*$/, '').replace(/ – /g, '\u00a0– ');

/** A name on one line, then on two broken near its middle. */
function lineBreaks(name) {
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index);
  if (!spaces.length) return [[name]];
  const cut = spaces.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
  return [[name], [name.slice(0, cut), name.slice(cut + 1)]];
}

function drawNames(ctx, polities, places, view, w, h) {
  const pxPerDeg = (view.k * Math.PI) / 180;
  const taken = [];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const p of polities) {
    const place = places.get(p.id);
    if (!place) continue;
    const [x, y] = lngLatToScreen(view, w, h, place.lng, place.lat);
    if (x < -80 || x > w + 80 || y < -20 || y > h + 20) continue;
    ctx.font = '600 100px Geist, system-ui, sans-serif';
    let size = 0, em = 0, lines = [];
    for (const option of lineBreaks(mapName(p.name))) {
      const width = Math.max(...option.map((t) => ctx.measureText(t).width)) / 100;
      const fits = Math.min(24, (place.span * pxPerDeg * 0.92) / width, (place.room * pxPerDeg * 1.6) / option.length);
      if (fits > size + 1) { size = fits; em = width; lines = option; }
    }
    if (size < 9.5) continue;
    const half = (em * size) / 2 + 3, tall = size * (0.1 + 0.55 * lines.length);
    const box = [x - half, y - tall, x + half, y + tall];
    if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
    taken.push(box);
    const [r, g, b] = hexToRgb(p.color);
    const pale = r * 0.299 + g * 0.587 + b * 0.114 > 150;
    ctx.font = `600 ${size.toFixed(1)}px Geist, system-ui, sans-serif`;
    ctx.lineWidth = Math.max(2, size * 0.2);
    ctx.strokeStyle = pale ? 'rgba(255, 255, 255, 0.5)' : 'rgba(0, 0, 0, 0.42)';
    ctx.fillStyle = pale ? '#17202b' : '#ffffff';
    const rows = lines.map((text, i) => [text, x, y + (i - (lines.length - 1) / 2) * size * 1.1]);
    for (const row of rows) ctx.strokeText(...row);
    for (const row of rows) ctx.fillText(...row);
  }
}

export function PolityCanvas({
  controlRef, doc, earthMask, image, alignment, sourceOpacity,
  tool, brushPx, selectedId, selectedIds, boxSelectMode, spaceDown,
  provinces, showProvinces, collecting, picks,
  onSelect, onToggleSelect, onBoxSelect, onSample, onCommit, onAssignProvinces, onTogglePicks, onZoomChange
}) {
  const theme = useTheme();
  const frameRef = useRef(null);
  const baseRef = useRef(null);
  const overlayRef = useRef(null);
  const [shapes, setShapes] = useState(null); // null = loading, false = unavailable
  const [hover, setHover] = useState(null);
  const [dragging, setDragging] = useState(null);

  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const view = useRef(null);
  const moving = useRef(false);
  const settleTimer = useRef(0);
  const frame = useRef({ id: 0, base: false, overlay: false });
  const drag = useRef(null);
  const pointer = useRef(null); // last cell under the pointer
  const buffers = useRef(null);
  const sourceCache = useRef(null);
  const provincePaths = useRef(new Map());
  const live = useRef(null);

  const coast = useMemo(() => buildCoastSource(earthMask), [earthMask]);
  const grid = useMemo(() => buildRenderGrid(doc.labels, earthMask, coast), [doc.labels, earthMask, coast]);
  const places = useMemo(() => computePolityLabels(doc.labels, doc.width, doc.height), [doc.labels, doc.width, doc.height]);
  const colors = useMemo(() => doc.polities.map((p) => [p.id, hexToRgb(p.color)]), [doc.polities]);
  const warped = useMemo(() => (image && alignment ? buildWarpedProjection(alignment) : null), [image, alignment]);

  useEffect(() => {
    let alive = true;
    loadBaseShapes().then((s) => alive && setShapes(s), () => alive && setShapes(false));
    return () => { alive = false; };
  }, []);
  useEffect(() => { provincePaths.current.clear(); }, [provinces]);
  useEffect(() => { sourceCache.current = null; }, [warped]);

  // --- coordinates ---------------------------------------------------------
  const cellSize = () => (view.current.k * 2 * Math.PI) / doc.width;
  const cellToScreen = (col, row) => lngLatToScreen(
    view.current, size.current.w, size.current.h, -180 + (col / doc.width) * 360, 90 - (row / doc.height) * 180
  );
  const cellAt = (sx, sy) => {
    const at = view.current && screenToLngLat(view.current, size.current.w, size.current.h, sx, sy);
    if (!at) return null;
    const col = Math.min(doc.width - 1, Math.floor(((at[0] + 180) / 360) * doc.width));
    const row = Math.min(doc.height - 1, Math.floor(((90 - at[1]) / 180) * doc.height));
    const idx = row * doc.width + col;
    // The vector coast can sit just outside its cell; snap to the shore it belongs to.
    let land = coast.source[idx];
    if (land >= 0 && land !== idx) {
      const dc = Math.abs((land % doc.width) - col), dr = Math.abs(Math.floor(land / doc.width) - row);
      if (dc > 1 || dr > 1) land = -1;
    }
    return { col, row, lng: at[0], lat: at[1], land };
  };
  const eventCell = (e) => {
    const rect = overlayRef.current.getBoundingClientRect();
    return cellAt(e.clientX - rect.left, e.clientY - rect.top);
  };
  const provinceAt = (cell) => (cell && cell.land >= 0 && provinces ? provinces.index.cells[cell.land] : -1);

  // --- drawing -------------------------------------------------------------
  const inWorld = (ctx, scale) => {
    const v = view.current, { w, h } = size.current;
    ctx.setTransform(v.k * scale, 0, 0, v.k * scale, (w / 2 - v.cx * v.k) * scale, (h / 2 - v.cy * v.k) * scale);
  };

  const alignedSource = () => {
    const v = view.current, { w, h } = size.current;
    const cached = sourceCache.current;
    const fresh = cached && cached.w === w && cached.h === h
      && cached.view.k === v.k && cached.view.cx === v.cx && cached.view.cy === v.cy;
    if (fresh || (cached && moving.current)) return cached;
    if (moving.current) return null;
    const [minX, minY] = viewBounds(v, w, h);
    const out = new Uint32Array(w * h);
    const src = new Uint32Array(image.rgba.buffer, image.rgba.byteOffset, image.rgba.byteLength >> 2);
    for (let y = 0; y < h; y++) {
      const lat = worldYToLat(minY + (y + 0.5) / v.k);
      if (!(lat > -90 && lat < 90)) continue;
      for (let x = 0; x < w; x++) {
        const lng = worldXToLng(minX + (x + 0.5) / v.k);
        if (lng < -180 || lng >= 180) continue;
        const uv = warped.lngLatToSourceUV(lng, lat);
        if (!uv) continue;
        const sx = Math.floor(uv[0] * image.width), sy = Math.floor(uv[1] * image.height);
        if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue;
        out[y * w + x] = src[sy * image.width + sx];
      }
    }
    const canvas = sized(document.createElement('canvas'), w, h);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(out.buffer), w, h), 0, 0);
    return (sourceCache.current = { canvas, view: { ...v }, w, h });
  };

  const drawBase = () => {
    const canvas = baseRef.current;
    const { w, h, dpr } = size.current;
    if (!canvas || !w || shapes === null) return;
    const v = view.current;
    const colorsOf = THEMES[theme];
    const ctx = sized(canvas, Math.round(w * dpr), Math.round(h * dpr)).getContext('2d');
    const bounds = viewBounds(v, w, h);
    const exact = !shapes || (PIXEL_TOOLS.has(tool) && cellSize() >= PIXEL_CELL);
    const scale = moving.current ? 1 : dpr;
    const rw = Math.round(w * scale), rh = Math.round(h * scale);

    // 1. Polities and the selection mask, from the label grid.
    let buf = buffers.current;
    if (!buf || buf.w !== rw || buf.h !== rh) {
      const make = () => sized(document.createElement('canvas'), rw, rh);
      buf = buffers.current = {
        w: rw, h: rh, fill: new ImageData(rw, rh), mask: new ImageData(rw, rh), fillCanvas: make(), maskCanvas: make(), ring: make()
      };
    }
    rasterizeView(new Uint32Array(buf.fill.data.buffer), rw, rh, { ...v, k: v.k * scale }, grid, {
      colors,
      unmapped: colorsOf.unmapped,
      border: 0.55 * scale,
      wide: !PIXEL_TOOLS.has(tool),
      land: exact ? earthMask.land : null,
      selectedOut: new Uint32Array(buf.mask.data.buffer),
      selectedId,
      selectedIds
    });
    buf.fillCanvas.getContext('2d').putImageData(buf.fill, 0, 0);
    const maskCtx = buf.maskCanvas.getContext('2d');
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.globalCompositeOperation = 'source-over';
    maskCtx.putImageData(buf.mask, 0, 0);

    // 2. Sea and graticule.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colorsOf.sea;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = colorsOf.graticule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const step = v.k * Math.PI > 6000 ? 5 : v.k * Math.PI > 1800 ? 10 : 30;
    for (let lng = -180; lng <= 180; lng += step) {
      const [x] = lngLatToScreen(v, w, h, lng, 0);
      if (x >= 0 && x <= w) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    }
    for (let lat = -90 + step; lat < 90; lat += step) {
      const [, y] = lngLatToScreen(v, w, h, 0, lat);
      if (y >= 0 && y <= h) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    }
    ctx.stroke();

    // 3. Land, clipped to the real coastline.
    const landPath = shapes ? visiblePath(shapes.land, bounds, v.k * dpr) : null;
    ctx.save();
    if (!exact) {
      inWorld(ctx, dpr);
      ctx.clip(landPath);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = colorsOf.unmappedCss;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      maskCtx.globalCompositeOperation = 'destination-in';
      inWorld(maskCtx, scale);
      // Outlining islets a few pixels wide only adds noise.
      maskCtx.fill(visiblePath(shapes.land, bounds, v.k * scale, 5 * scale));
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = !exact;
    ctx.drawImage(buf.fillCanvas, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    if (sourceOpacity > 0.01 && warped && image) {
      const src = alignedSource();
      if (src) {
        ctx.save();
        if (landPath) { inWorld(ctx, dpr); ctx.clip(landPath); }
        const r = v.k / src.view.k;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = sourceOpacity;
        ctx.drawImage(src.canvas,
          w / 2 + (src.view.cx - v.cx) * v.k - (src.w / 2) * r,
          h / 2 + (src.view.cy - v.cy) * v.k - (src.h / 2) * r,
          src.w * r, src.h * r);
        ctx.restore();
      }
    }

    // 4. Province borders, then lakes and coast over them.
    if (showProvinces && provinces) {
      inWorld(ctx, dpr);
      const closeness = Math.min(1, 0.35 + (viewZoom(v, w, h) - 1) * 0.16);
      for (const [lines, width] of [[provinces.lines.internal, 0.8], [provinces.lines.national, 1.3]]) {
        const path = visiblePath(lines, bounds, v.k * dpr);
        ctx.strokeStyle = `rgba(0, 0, 0, ${0.32 * closeness})`;
        ctx.lineWidth = (width + 1) / v.k;
        ctx.stroke(path);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.78 * closeness})`;
        ctx.lineWidth = width / v.k;
        ctx.stroke(path);
      }
    }
    if (shapes) {
      inWorld(ctx, dpr);
      ctx.lineJoin = 'round';
      if (!exact) {
        const lakes = visiblePath(shapes.lakes, bounds, v.k * dpr);
        ctx.fillStyle = colorsOf.sea;
        ctx.fill(lakes);
        ctx.strokeStyle = colorsOf.shore;
        ctx.lineWidth = 0.5 / v.k;
        ctx.stroke(lakes);
      }
      ctx.strokeStyle = colorsOf.shore;
      ctx.lineWidth = 0.75 / v.k;
      ctx.stroke(landPath);
    }

    // 5. Selection: a dark ring under a white one, just outside the polity.
    const ringCtx = buf.ring.getContext('2d');
    for (const [radius, tint] of [[2.8, 'rgba(8, 14, 22, 0.75)'], [1.7, '#ffffff']]) {
      ringCtx.globalCompositeOperation = 'source-over';
      ringCtx.clearRect(0, 0, rw, rh);
      const turns = moving.current ? 8 : 12;
      for (let i = 0; i < turns; i++) {
        const a = (i / turns) * 2 * Math.PI;
        ringCtx.drawImage(buf.maskCanvas, Math.cos(a) * radius * scale, Math.sin(a) * radius * scale);
      }
      ringCtx.globalCompositeOperation = 'source-in';
      ringCtx.fillStyle = tint;
      ringCtx.fillRect(0, 0, rw, rh);
      ringCtx.globalCompositeOperation = 'destination-out';
      ringCtx.drawImage(buf.maskCanvas, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(buf.ring, 0, 0, canvas.width, canvas.height);
    }

    // 6. Cell gridlines for painting, or names for everything else.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (exact && cellSize() >= PIXEL_CELL) {
      const first = cellAt(0.5, 0.5) || { col: 0, row: 0 };
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1 / dpr;
      ctx.beginPath();
      for (let c = first.col; c <= doc.width; c++) {
        const [x] = cellToScreen(c, 0);
        if (x > w) break;
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      for (let r = first.row; r < doc.height; r++) {
        const [, y] = cellToScreen(0, r);
        if (y > h) break;
        ctx.moveTo(0, y); ctx.lineTo(w, y);
      }
      ctx.stroke();
    } else if (!drag.current?.working) {
      drawNames(ctx, doc.polities, places, v, w, h);
    }
  };

  const drawOverlay = () => {
    const canvas = overlayRef.current;
    const { w, h, dpr } = size.current;
    if (!canvas || !w || !view.current) return;
    const ctx = sized(canvas, Math.round(w * dpr), Math.round(h * dpr)).getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const k = view.current.k;
    const target = doc.polities.find((p) => p.id === selectedId)?.color || '#ffffff';
    const d = drag.current;
    const at = pointer.current;

    const outline = (path, fill, alpha, width) => {
      if (fill) { ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.fill(path); ctx.globalAlpha = 1; }
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(8, 14, 22, 0.8)'; ctx.lineWidth = (width + 1.8) / k; ctx.stroke(path);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = width / k; ctx.stroke(path);
    };
    if (tool === 'provinces' && provinces) {
      inWorld(ctx, dpr);
      const path = (id) => {
        let shape = provincePaths.current.get(id);
        if (!shape) provincePaths.current.set(id, (shape = provinceShape(provinces.index.regions[id])));
        return visiblePath([shape], viewBounds(view.current, w, h), k * dpr);
      };
      for (const id of picks) outline(path(id), target, 0.55, 1.4);
      for (const id of d?.ids || []) if (!picks.has(id)) outline(path(id), target, 0.8, 1.4);
      const hovered = d ? -1 : provinceAt(at);
      if (hovered >= 0 && !picks.has(hovered)) outline(path(hovered), target, 0.4, 2);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dual = (draw, width = 1.5) => {
      ctx.strokeStyle = 'rgba(8, 14, 22, 0.75)'; ctx.lineWidth = width + 2; draw(); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = width; draw(); ctx.stroke();
    };
    if (tool === 'brush' && at) {
      const [x0, y0] = cellToScreen(at.col - brushPx, at.row - brushPx);
      const [x1, y1] = cellToScreen(at.col + brushPx + 1, at.row + brushPx + 1);
      dual(() => {
        ctx.beginPath();
        if (brushPx === 0) ctx.rect(x0, y0, Math.max(3, x1 - x0), Math.max(3, y1 - y0));
        else ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.max(2, (x1 - x0) / 2), Math.max(2, (y1 - y0) / 2), 0, 0, Math.PI * 2);
      });
    }
    if (d?.kind === 'box' || d?.kind === 'lasso' || (d?.kind === 'selectBox' && d.moved)) {
      const points = d.kind === 'lasso'
        ? d.points.map(([c, r]) => cellToScreen(c + 0.5, r + 0.5))
        : (() => {
          const c0 = Math.min(d.from.col, d.to.col), c1 = Math.max(d.from.col, d.to.col) + 1;
          const r0 = Math.min(d.from.row, d.to.row), r1 = Math.max(d.from.row, d.to.row) + 1;
          return [cellToScreen(c0, r0), cellToScreen(c1, r0), cellToScreen(c1, r1), cellToScreen(c0, r1)];
        })();
      const trace = () => {
        ctx.beginPath();
        points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      };
      trace();
      const fillCol = d.kind === 'selectBox' ? (d.anchor?.color || '#38bdf8') : target;
      ctx.globalAlpha = d.kind === 'selectBox' ? 0.22 : 0.35;
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (d.kind === 'selectBox') {
        ctx.save();
        ctx.setLineDash([6, 4]);
        dual(trace);
        ctx.restore();
      } else {
        dual(trace);
      }
    }
  };

  const request = useCallback((what) => {
    const f = frame.current;
    f[what] = true;
    if (what === 'base') f.overlay = true;
    if (f.id) return;
    f.id = requestAnimationFrame(() => {
      const { base, overlay } = f;
      f.id = 0; f.base = false; f.overlay = false;
      if (base) live.current.drawBase();
      if (overlay) live.current.drawOverlay();
    });
  }, []);

  const setView = useCallback((next) => {
    const { w, h } = size.current;
    view.current = next;
    moving.current = true;
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => { moving.current = false; request('base'); }, SETTLE_MS);
    live.current.onZoomChange(viewZoom(next, w, h));
    request('base');
  }, [request]);

  useLayoutEffect(() => { live.current = { drawBase, drawOverlay, onZoomChange }; });

  // Anything the base map shows has changed.
  useEffect(() => { request('base'); }, [
    request, grid, colors, places, shapes, theme, tool, selectedId, selectedIds, showProvinces, provinces, sourceOpacity, warped, doc.polities
  ]);
  useEffect(() => { request('overlay'); }, [request, brushPx, picks]);

  // Follow the frame's size and the screen's pixel density.
  useLayoutEffect(() => {
    const measure = () => {
      const rect = frameRef.current.getBoundingClientRect();
      const w = Math.floor(rect.width), h = Math.floor(rect.height);
      if (!w || !h) return;
      const old = size.current;
      const zoom = view.current ? viewZoom(view.current, old.w, old.h) : 1;
      const home = defaultView(w, h);
      size.current = { w, h, dpr: Math.min(2, window.devicePixelRatio || 1) };
      view.current = view.current && zoom > 1.001
        ? clampView({ ...view.current, k: home.k * zoom }, w, h)
        : home;
      request('base');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frameRef.current);
    const f = frame.current;
    return () => {
      observer.disconnect();
      clearTimeout(settleTimer.current);
      cancelAnimationFrame(f.id);
      f.id = 0;
    };
  }, [request]);

  // Names are drawn on canvas, so redraw once the typeface is ready.
  useEffect(() => { document.fonts?.load('600 16px Geist').then(() => request('base'), () => {}); }, [request]);

  // React attaches wheel listeners as passive; zooming must stop page scroll.
  useEffect(() => {
    const canvas = overlayRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const { w, h } = size.current;
      const notch = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
      const factor = Math.exp(-Math.max(-120, Math.min(120, notch)) * 0.0021);
      setView(zoomViewAt(view.current, factor, e.clientX - rect.left, e.clientY - rect.top, w, h));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [setView]);

  const endDrag = () => {
    if (drag.current?.working) moving.current = false;
    drag.current = null;
    setDragging(null);
  };

  useImperativeHandle(controlRef, () => ({
    zoom: (factor) => {
      const { w, h } = size.current;
      setView(zoomViewAt(view.current, factor, w / 2, h / 2, w, h));
    },
    reset: () => setView(defaultView(size.current.w, size.current.h)),
    /** Abandon the gesture in progress; false if there was none. */
    cancel: () => {
      const d = drag.current;
      if (!d || d.kind === 'pan') return false;
      endDrag();
      if (d.working) refreshRenderGrid(grid, doc.labels, earthMask, coast);
      request('base');
      return true;
    }
  }));

  // --- gestures ------------------------------------------------------------
  const commit = (next) => {
    next.polities = computePolityStats(next.labels, next.polities, earthMask);
    onCommit(next);
  };
  const edit = (change) => {
    const next = clonePolityDoc(doc);
    if (change(next) > 0) commit(next);
  };
  const polityAt = (cell) => (cell && cell.land >= 0 ? doc.polities.find((p) => p.id === doc.labels[cell.land]) : null);

  const stroke = (d, to) => {
    const changed = paintPolityPixelStroke(d.working, earthMask, d.last.col, d.last.row, to.col, to.row, brushPx, selectedId);
    if (changed > 0) {
      d.dirty = true;
      refreshRenderGrid(grid, d.working.labels, earthMask, coast, [
        Math.min(d.last.col, to.col) - brushPx, Math.min(d.last.row, to.row) - brushPx,
        Math.max(d.last.col, to.col) + brushPx, Math.max(d.last.row, to.row) + brushPx
      ]);
      moving.current = true;
      request('base');
    }
    d.last = to;
  };

  /** Collect every province between two cells, so fast drags skip none. */
  const sweep = (d, to) => {
    const steps = Math.max(1, Math.abs(to.col - d.last.col), Math.abs(to.row - d.last.row));
    for (let s = 0; s <= steps; s++) {
      const col = Math.round(d.last.col + ((to.col - d.last.col) * s) / steps);
      const row = Math.round(d.last.row + ((to.row - d.last.row) * s) / steps);
      const id = provinces.index.cells[row * doc.width + col];
      if (id >= 0) d.ids.add(id);
    }
    const id = provinceAt(to);
    if (id >= 0) d.ids.add(id);
    d.last = to;
  };

  const onPointerDown = (e) => {
    if (e.button === 2 || drag.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const cell = eventCell(e);
    pointer.current = cell;
    const start = (d) => { drag.current = d; setDragging(d.kind); request('overlay'); };
    const pan = () => start({ kind: 'pan', x: e.clientX, y: e.clientY, view: view.current });
    if (e.button === 1 || e.altKey || spaceDown) { pan(); return; }
    if (tool === 'select') {
      const isToggle = e.ctrlKey || e.metaKey;
      const wantsBox = boxSelectMode || e.shiftKey || isToggle;
      if (wantsBox && cell) {
        start({
          kind: 'selectBox',
          startX: e.clientX,
          startY: e.clientY,
          from: cell,
          to: cell,
          anchor: polityAt(cell),
          isToggle,
          additive: isToggle || e.shiftKey,
          moved: false
        });
        return;
      }
      const hit = polityAt(cell);
      if (hit) onSelect(hit.id);
      pan();
      return;
    }
    if (!cell) return;
    if (tool === 'eyedropper') {
      const hit = polityAt(cell);
      if (hit) onSample(hit.id);
    } else if (!selectedId) {
      return;
    } else if (tool === 'fill') {
      const land = cell.land >= 0 ? cell.land : cell.row * doc.width + cell.col;
      const col = land % doc.width, row = Math.floor(land / doc.width);
      edit((next) => floodFillPolity(next, earthMask,
        -180 + ((col + 0.5) / doc.width) * 360, 90 - ((row + 0.5) / doc.height) * 180, selectedId));
    } else if (tool === 'box') {
      start({ kind: 'box', from: cell, to: cell });
    } else if (tool === 'lasso') {
      start({ kind: 'lasso', points: [[cell.col, cell.row]] });
    } else if (tool === 'brush') {
      const d = { kind: 'brush', working: clonePolityDoc(doc), last: cell, dirty: false };
      start(d);
      stroke(d, cell);
    } else if (tool === 'provinces' && provinces) {
      const d = { kind: 'provinces', ids: new Set(), last: cell, collect: e.shiftKey || collecting };
      sweep(d, cell);
      start(d);
    }
  };

  const onPointerMove = (e) => {
    const cell = eventCell(e);
    pointer.current = cell;
    const d = drag.current;
    if (d?.kind === 'pan') {
      const { w, h } = size.current;
      setView(clampView({
        k: view.current.k,
        cx: d.view.cx - (e.clientX - d.x) / view.current.k,
        cy: d.view.cy - (e.clientY - d.y) / view.current.k
      }, w, h));
      return;
    }
    if (cell && d) {
      if (d.kind === 'selectBox') {
        if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) >= 4) d.moved = true;
        if (d.moved) d.to = cell;
      } else if (d.kind === 'box') d.to = cell;
      else if (d.kind === 'brush') stroke(d, cell);
      else if (d.kind === 'provinces') sweep(d, cell);
      else if (d.kind === 'lasso') {
        const last = d.points[d.points.length - 1];
        if (cell.col !== last[0] || cell.row !== last[1]) d.points.push([cell.col, cell.row]);
      }
    }
    setHover(cell);
    request('overlay');
  };

  const onPointerUp = () => {
    const d = drag.current;
    if (!d) return;
    endDrag();
    request('overlay');
    if (d.kind === 'selectBox') {
      if (!d.moved) {
        if (d.anchor) {
          if (d.isToggle) onToggleSelect?.(d.anchor.id);
          else onSelect(d.anchor.id);
        }
      } else {
        const matched = selectPolitiesByBoxColor(
          doc, earthMask, d.from.col, d.from.row, d.to.col, d.to.row,
          { anchorId: d.anchor?.id }
        );
        if (matched.length) onBoxSelect?.(matched, { additive: d.additive });
      }
    } else if (d.kind === 'brush') {
      if (d.dirty) commit(d.working);
    } else if (d.kind === 'box') {
      edit((next) => assignPolityBox(next, earthMask, d.from.col, d.from.row, d.to.col, d.to.row, selectedId));
    } else if (d.kind === 'lasso' && d.points.length >= 3) {
      edit((next) => assignPolityLasso(next, earthMask, d.points, selectedId));
    } else if (d.kind === 'provinces' && d.ids.size) {
      if (d.collect) onTogglePicks([...d.ids]);
      else onAssignProvinces([...d.ids]);
    }
  };

  const onPointerCancel = () => {
    if (drag.current?.kind === 'pan') { endDrag(); return; }
    const d = drag.current;
    endDrag();
    if (d?.working) refreshRenderGrid(grid, doc.labels, earthMask, coast);
    request('base');
  };

  const info = hover && {
    polity: polityAt(hover),
    province: provinceAt(hover) >= 0 ? provinces.index.regions[provinceAt(hover)].name : '',
    country: hover.land >= 0 && earthMask.countryIndex[hover.land] >= 0 ? earthMask.names[earthMask.countryIndex[hover.land]] : ''
  };
  const grabbing = dragging === 'pan';
  const cursor = grabbing ? 'grabbing' : spaceDown ? 'grab' : tool === 'select' ? (boxSelectMode ? 'crosshair' : 'grab') : 'crosshair';

  return (
    <div className="altera-map" ref={frameRef}>
      <canvas ref={baseRef} aria-hidden="true" />
      <canvas
        ref={overlayRef}
        className={`altera-map-input ${cursor}`}
        role="img"
        aria-label={`Editable map of ${doc.polities.length} polities`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => {
          if (drag.current) return;
          pointer.current = null;
          setHover(null);
          request('overlay');
        }}
      />
      {shapes === null && <div className="altera-map-loading" role="status">Drawing map…</div>}
      {info && (
        <div className="altera-canvas-pill">
          {info.polity ? (
            <><span className="altera-swatch" style={{ background: info.polity.color }} /><strong>{info.polity.name}</strong></>
          ) : (
            <span className="dim">{hover.land >= 0 ? 'Unmapped land' : 'Sea'}</span>
          )}
          {(info.province || info.country) && (
            <span className="dim small">{[info.province, info.country].filter((n, i, all) => n && all.indexOf(n) === i).join(', ')}</span>
          )}
          <span className="dim small altera-mono altera-coords">
            {Math.abs(hover.lat).toFixed(1)}°{hover.lat < 0 ? 'S' : 'N'} {Math.abs(hover.lng).toFixed(1)}°{hover.lng < 0 ? 'W' : 'E'}
          </span>
        </div>
      )}
    </div>
  );
}
