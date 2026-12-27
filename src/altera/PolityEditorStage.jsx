import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  absorbPolity,
  assignNaturalEarthCountry,
  assignPolityBox,
  assignPolityLasso,
  clearPolarCutoffs,
  clonePolityDoc,
  computePolityStats,
  createEmptyPolity,
  createPolityFromNaturalEarthCountry,
  fillPolarCutoffs,
  floodFillPolity,
  hexToRgb,
  mergePolities,
  paintPolityPixelStroke,
  snapCountryToNaturalEarthBorder,
  splitPolityPieces
} from './polityExtract.js';
import { buildWarpedProjection } from './warp.js';
import { SearchableSelect } from '../ui/common/SearchableSelect.jsx';

// ---------------------------------------------------------------------------
// High-Fidelity Pixel-by-Pixel Polity Editor Stage.
//
// Operates directly on the 2880 × 1440 (0.125°) equirectangular polity label
// grid with visible-viewport direct pixel rendering (zero full-map offscreen
// rebuild lag, instant 60fps painting even with 4.1M cells!):
//   - Zoom up to 40× with automatic crisp pixel gridlines at high magnification
//   - Pixel Brush (B): 1×1 single-pixel mode (radius 0) up to 49 px with
//     Bresenham stroke interpolation so fast drags never skip pixels
//   - Box Assign (R): pixel-snapped rectangle reassignment
//   - Freehand Lasso (L): scanline polygon reassignment
//   - Flood Fill (G), Eyedropper (I), Select (V)
//   - Viewport-direct full-resolution aligned source overlay for pixel-to-pixel
//     comparison against the original uploaded map
//   - Full Undo / Redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z), Space+drag pan, Esc
// ---------------------------------------------------------------------------

const CANVAS_W = 1280;
const CANVAS_H = 640;
const MAX_ZOOM = 40;

export function PolityEditorStage({
  image,
  alignment,
  earthMask,
  doc,
  onChangeDoc,
  extractOptions,
  onChangeExtractOptions,
  onReExtract,
  worldName,
  onChangeWorldName,
  onBack,
  onImportWorld
}) {
  const canvasRef = useRef(null);
  const vpImgDataRef = useRef(null);
  const [tool, setTool] = useState('select'); // 'select' | 'brush' | 'box' | 'lasso' | 'fill' | 'eyedropper'
  const [brushPx, setBrushPx] = useState(2); // 0 = exact 1×1 pixel, 1 = 3px, 2 = 5px ... up to 24
  const [sourceOpacity, setSourceOpacity] = useState(0);
  const [selectedId, setSelectedId] = useState(() => doc?.polities?.[0]?.id ?? null);
  const [mergeChecks, setMergeChecks] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [hoverInfo, setHoverInfo] = useState(null); // { col, row, lng, lat, polity, earthName, isUnmappedLand }
  const [boxSel, setBoxSel] = useState(null); // { col0, row0, col1, row1 }
  const [lassoPts, setLassoPts] = useState(null); // [[col, row], ...]
  const [northCutoffLat, setNorthCutoffLat] = useState(() => {
    const raw = doc?.coverage?.maxLat ?? alignment?.maxLat ?? 75;
    return Math.max(45, Math.min(88, Math.round(raw >= 85 ? 75 : raw)));
  });
  const [southCutoffLat, setSouthCutoffLat] = useState(() => {
    const raw = doc?.coverage?.minLat ?? alignment?.minLat ?? -60;
    return Math.max(-88, Math.min(-40, Math.round(raw <= -85 ? -60 : raw)));
  });
  const [neCountryIdx, setNeCountryIdx] = useState('');
  const [lastSmoothLevel, setLastSmoothLevel] = useState('gentle');

  const dragRef = useRef(null);
  const workingDocRef = useRef(null);
  const [paintTick, setPaintTick] = useState(0);

  const naturalEarthCountryOptions = useMemo(() => {
    if (!earthMask?.names?.length) return [];
    return earthMask.names
      .map((name, idx) => ({ value: String(idx), label: name }))
      .filter((o) => o.label)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [earthMask]);

  const unassignedLandCells = useMemo(() => {
    if (!earthMask?.land || !doc?.labels) return 0;
    const { land } = earthMask;
    const { labels } = doc;
    let cnt = 0;
    const n = Math.min(land.length, labels.length);
    for (let i = 0; i < n; i++) if (land[i] && labels[i] === 0) cnt++;
    return cnt;
  }, [doc, earthMask]);

  // Keep selectedId valid if polities change.
  useEffect(() => {
    if (!doc?.polities?.length) { setSelectedId(null); return; }
    if (!doc.polities.some((p) => p.id === selectedId)) {
      setSelectedId(doc.polities[0].id);
    }
  }, [doc, selectedId]);

  const pushUndo = useCallback((snapshot) => {
    setUndoStack((prev) => [...prev.slice(-24), clonePolityDoc(snapshot)]);
    setRedoStack([]);
  }, []);

  const commitDoc = useCallback((nextDoc, prevSnapshot = null) => {
    if (prevSnapshot) pushUndo(prevSnapshot);
    onChangeDoc(nextDoc);
  }, [onChangeDoc, pushUndo]);

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-24), clonePolityDoc(doc)]);
    onChangeDoc(prev);
  }, [undoStack, doc, onChangeDoc]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-24), clonePolityDoc(doc)]);
    onChangeDoc(next);
  }, [redoStack, doc, onChangeDoc]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomAtPoint = useCallback((factor, sx = CANVAS_W * 0.5, sy = CANVAS_H * 0.5) => {
    setZoom((prevZoom) => {
      const nextZoom = Math.max(1, Math.min(MAX_ZOOM, prevZoom * factor));
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => {
        if (nextZoom <= 1.001) return { x: 0, y: 0 };
        return {
          x: (sx - CANVAS_W * 0.5) * (1 - ratio) + prevPan.x * ratio,
          y: (sy - CANVAS_H * 0.5) * (1 - ratio) + prevPan.y * ratio
        };
      });
      return nextZoom;
    });
  }, []);

  // Standard keyboard shortcuts inside Polity Editor
  useEffect(() => {
    const isTyping = (el) => {
      if (!el) return false;
      const t = el.tagName;
      return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (isTyping(document.activeElement)) { document.activeElement.blur(); return; }
        if (boxSel || lassoPts) {
          setBoxSel(null);
          setLassoPts(null);
          dragRef.current = null;
          e.preventDefault();
          return;
        }
        if (tool !== 'select') { setTool('select'); e.preventDefault(); return; }
        if (mergeChecks.size) { setMergeChecks(new Set()); e.preventDefault(); return; }
        return;
      }
      if (isTyping(document.activeElement)) return;

      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAtPoint(1.38); return; }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAtPoint(1 / 1.38); return; }
      if (e.key === '0') { e.preventDefault(); resetView(); return; }
      if (!mod && !e.altKey) {
        if (k === 'v') setTool('select');
        else if (k === 'b') setTool('brush');
        else if (k === 'r') setTool('box');
        else if (k === 'l') setTool('lasso');
        else if (k === 'g') setTool('fill');
        else if (k === 'i') setTool('eyedropper');
        else if (e.key === '[') setBrushPx((b) => Math.max(0, b - 1));
        else if (e.key === ']') setBrushPx((b) => Math.min(24, b + 1));
      }
    };
    const onKeyUp = (e) => { if (e.code === 'Space') setSpaceDown(false); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [tool, boxSel, lassoPts, mergeChecks.size, handleUndo, handleRedo, zoomAtPoint, resetView]);

  // Cached warped projection for crisp viewport-direct aligned source overlay.
  const warpedProj = useMemo(
    () => (image && alignment ? buildWarpedProjection(alignment) : null),
    [image, alignment]
  );

  // Render ONLY the visible viewport of the aligned full-resolution uploaded map
  // when Source overlay > 0 (never re-computed during brush strokes!).
  const showSourceOverlay = sourceOpacity > 0.01 && !!warpedProj && !!image;
  const sourceViewportCanvas = useMemo(() => {
    if (!showSourceOverlay) return null;
    const src = image.rgba;
    const srcW = image.width;
    const srcH = image.height;
    const maxX = srcW - 1;
    const maxY = srcH - 1;
    const out = new Uint8ClampedArray(CANVAS_W * CANVAS_H * 4);
    const halfW = CANVAS_W * 0.5;
    const halfH = CANVAS_H * 0.5;
    const invZoom = 1 / zoom;
    const panX = pan.x;
    const panY = pan.y;
    const land = earthMask?.land;
    const maskW = earthMask?.width || 0;
    const maskH = earthMask?.height || 0;

    for (let sy = 0; sy < CANVAS_H; sy++) {
      const uy = ((sy + 0.5 - (halfH + panY)) * invZoom + halfH) / CANVAS_H;
      if (uy < 0 || uy >= 1) continue;
      const lat = 90 - uy * 180;
      const mRow = Math.min(maskH - 1, Math.floor(uy * maskH));
      const rowOff = sy * CANVAS_W;

      for (let sx = 0; sx < CANVAS_W; sx++) {
        const ux = ((sx + 0.5 - (halfW + panX)) * invZoom + halfW) / CANVAS_W;
        if (ux < 0 || ux >= 1) continue;
        if (land) {
          const mCol = Math.min(maskW - 1, Math.floor(ux * maskW));
          if (!land[mRow * maskW + mCol]) continue;
        }
        const lng = -180 + ux * 360;
        const uv = warpedProj.lngLatToSourceUV(lng, lat);
        if (!uv) continue;
        const isx = Math.floor(uv[0] * srcW);
        const isy = Math.floor(uv[1] * srcH);
        if (isx < 0 || isx > maxX || isy < 0 || isy > maxY) continue;
        const sOff = (isy * srcW + isx) * 4;
        const dOff = (rowOff + sx) * 4;
        out[dOff] = src[sOff];
        out[dOff + 1] = src[sOff + 1];
        out[dOff + 2] = src[sOff + 2];
        out[dOff + 3] = 255;
      }
    }

    const c = document.createElement('canvas');
    c.width = CANVAS_W;
    c.height = CANVAS_H;
    c.getContext('2d').putImageData(new ImageData(out, CANVAS_W, CANVAS_H), 0, 0);
    return c;
  }, [showSourceOverlay, warpedProj, image, zoom, pan, earthMask]);

  // Track polity ID -> RGB lookup table (ignoring text-only name/note edits!).
  const colorSignature = useMemo(
    () => doc.polities.map((p) => `${p.id}:${p.color}`).join('|'),
    [doc.polities]
  );

  const colorLookup = useMemo(() => {
    let maxId = 0;
    for (const p of doc.polities) if (p.id > maxId) maxId = p.id;
    const lut = new Uint8Array((maxId + 1) * 3);
    for (const p of doc.polities) {
      const rgb = hexToRgb(p.color);
      lut[p.id * 3] = rgb[0];
      lut[p.id * 3 + 1] = rgb[1];
      lut[p.id * 3 + 2] = rgb[2];
    }
    return { lut, maxId };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorSignature]);

  // Coordinate helpers: screen <-> grid cell (col, row) <-> lng/lat.
  const gridToScreen = useCallback((col, row) => {
    const ux = col / doc.width;
    const uy = row / doc.height;
    return [
      (ux * CANVAS_W - CANVAS_W * 0.5) * zoom + CANVAS_W * 0.5 + pan.x,
      (uy * CANVAS_H - CANVAS_H * 0.5) * zoom + CANVAS_H * 0.5 + pan.y
    ];
  }, [doc.width, doc.height, zoom, pan]);

  const screenToGrid = useCallback((e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const sy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    const ux = ((sx - (CANVAS_W * 0.5 + pan.x)) / zoom + CANVAS_W * 0.5) / CANVAS_W;
    const uy = ((sy - (CANVAS_H * 0.5 + pan.y)) / zoom + CANVAS_H * 0.5) / CANVAS_H;
    if (ux < 0 || ux >= 1 || uy < 0 || uy >= 1) return null;
    const col = Math.max(0, Math.min(doc.width - 1, Math.floor(ux * doc.width)));
    const row = Math.max(0, Math.min(doc.height - 1, Math.floor(uy * doc.height)));
    const lng = -180 + ((col + 0.5) / doc.width) * 360;
    const lat = 90 - ((row + 0.5) / doc.height) * 180;
    return { col, row, lng, lat, sx, sy };
  }, [doc.width, doc.height, zoom, pan]);

  // Direct visible-viewport pixel rasterizer + pixel gridlines + tool previews.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const activeDoc = workingDocRef.current || doc;
    const { width: W, height: H, labels } = activeDoc;
    const { lut, maxId } = colorLookup;

    if (!vpImgDataRef.current) {
      vpImgDataRef.current = ctx.createImageData(CANVAS_W, CANVAS_H);
    }
    const dst = vpImgDataRef.current.data;
    const halfW = CANVAS_W * 0.5;
    const halfH = CANVAS_H * 0.5;
    const invZoom = 1 / zoom;
    const panX = pan.x;
    const panY = pan.y;

    // Precompute screen-x -> grid-col mapping once per frame.
    const colMap = new Int32Array(CANVAS_W);
    for (let sx = 0; sx < CANVAS_W; sx++) {
      const ux = ((sx + 0.5 - (halfW + panX)) * invZoom + halfW) / CANVAS_W;
      colMap[sx] = ux >= 0 && ux < 1 ? Math.floor(ux * W) : -1;
    }

    for (let sy = 0; sy < CANVAS_H; sy++) {
      const uy = ((sy + 0.5 - (halfH + panY)) * invZoom + halfH) / CANVAS_H;
      const rowOffDst = sy * CANVAS_W;
      if (uy < 0 || uy >= 1) {
        for (let sx = 0; sx < CANVAS_W; sx++) {
          const dOff = (rowOffDst + sx) * 4;
          dst[dOff] = 18; dst[dOff + 1] = 26; dst[dOff + 2] = 36; dst[dOff + 3] = 255;
        }
        continue;
      }
      const gy = Math.floor(uy * H);
      const rowOffSrc = gy * W;
      const hasUp = gy > 0;
      const hasDown = gy + 1 < H;

      for (let sx = 0; sx < CANVAS_W; sx++) {
        const gx = colMap[sx];
        const dOff = (rowOffDst + sx) * 4;
        if (gx < 0) {
          dst[dOff] = 18; dst[dOff + 1] = 26; dst[dOff + 2] = 36; dst[dOff + 3] = 255;
          continue;
        }
        const idx = rowOffSrc + gx;
        const id = labels[idx];
        if (id <= 0) {
          if (earthMask?.land && earthMask.land[idx]) {
            const stripe = ((sx + sy) & 7) < 4;
            dst[dOff] = stripe ? 88 : 66;
            dst[dOff + 1] = stripe ? 100 : 76;
            dst[dOff + 2] = stripe ? 116 : 92;
            dst[dOff + 3] = 255;
          } else {
            dst[dOff] = 24; dst[dOff + 1] = 36; dst[dOff + 2] = 52; dst[dOff + 3] = 255;
          }
          continue;
        }

        const r = id <= maxId ? lut[id * 3] : 160;
        const g = id <= maxId ? lut[id * 3 + 1] : 160;
        const b = id <= maxId ? lut[id * 3 + 2] : 160;

        const xl = gx === 0 ? W - 1 : gx - 1;
        const xr = gx === W - 1 ? 0 : gx + 1;
        const isEdge = labels[rowOffSrc + xl] !== id
          || labels[rowOffSrc + xr] !== id
          || (hasUp && labels[idx - W] !== id)
          || (hasDown && labels[idx + W] !== id);

        if (isEdge) {
          if (id === selectedId) {
            dst[dOff] = 255; dst[dOff + 1] = 244; dst[dOff + 2] = 176; dst[dOff + 3] = 255;
          } else {
            dst[dOff] = (r * 118) >> 8;
            dst[dOff + 1] = (g * 118) >> 8;
            dst[dOff + 2] = (b * 118) >> 8;
            dst[dOff + 3] = 255;
          }
        } else {
          dst[dOff] = r; dst[dOff + 1] = g; dst[dOff + 2] = b; dst[dOff + 3] = 255;
        }
      }
    }

    ctx.putImageData(vpImgDataRef.current, 0, 0);

    // Optional full-res aligned source-map overlay
    if (sourceViewportCanvas && sourceOpacity > 0.01) {
      ctx.save();
      ctx.globalAlpha = sourceOpacity;
      ctx.drawImage(sourceViewportCanvas, 0, 0);
      ctx.restore();
    }

    // Automatic crisp pixel gridlines when zoomed in tightly enough to inspect individual cells!
    const pxPerCellX = (CANVAS_W * zoom) / W;
    const pxPerCellY = (CANVAS_H * zoom) / H;
    if (pxPerCellX >= 5.5) {
      const colStart = Math.max(0, Math.floor((((0 - (halfW + panX)) * invZoom + halfW) / CANVAS_W) * W));
      const colEnd = Math.min(W, Math.ceil((((CANVAS_W - (halfW + panX)) * invZoom + halfW) / CANVAS_W) * W));
      const rowStart = Math.max(0, Math.floor((((0 - (halfH + panY)) * invZoom + halfH) / CANVAS_H) * H));
      const rowEnd = Math.min(H, Math.ceil((((CANVAS_H - (halfH + panY)) * invZoom + halfH) / CANVAS_H) * H));
      ctx.save();
      ctx.strokeStyle = pxPerCellX >= 11 ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = colStart; c <= colEnd; c++) {
        const [x] = gridToScreen(c, 0);
        const rx = Math.round(x) + 0.5;
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx, CANVAS_H);
      }
      for (let r = rowStart; r <= rowEnd; r++) {
        const [, y] = gridToScreen(0, r);
        const ry = Math.round(y) + 0.5;
        ctx.moveTo(0, ry);
        ctx.lineTo(CANVAS_W, ry);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Live pixel brush footprint preview on hover
    if (tool === 'brush' && hoverInfo && !dragRef.current) {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      if (brushPx === 0) {
        const [x0, y0] = gridToScreen(hoverInfo.col, hoverInfo.row);
        ctx.strokeRect(x0, y0, Math.max(2, pxPerCellX), Math.max(2, pxPerCellY));
      } else {
        const [cx, cy] = gridToScreen(hoverInfo.col + 0.5, hoverInfo.row + 0.5);
        ctx.beginPath();
        ctx.arc(cx, cy, (brushPx + 0.5) * pxPerCellX, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Live Box Assign rubber-band preview (snapped to exact grid pixels!)
    if (boxSel) {
      const c0 = Math.min(boxSel.col0, boxSel.col1);
      const c1 = Math.max(boxSel.col0, boxSel.col1) + 1;
      const r0 = Math.min(boxSel.row0, boxSel.row1);
      const r1 = Math.max(boxSel.row0, boxSel.row1) + 1;
      const [x0, y0] = gridToScreen(c0, r0);
      const [x1, y1] = gridToScreen(c1, r1);
      ctx.save();
      ctx.fillStyle = 'rgba(255, 183, 3, 0.2)';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }

    // Live Freehand Lasso polygon preview
    if (lassoPts && lassoPts.length >= 2) {
      ctx.save();
      ctx.fillStyle = 'rgba(56, 232, 255, 0.2)';
      ctx.strokeStyle = '#38e8ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      for (let i = 0; i < lassoPts.length; i++) {
        const [px, py] = gridToScreen(lassoPts[i][0] + 0.5, lassoPts[i][1] + 0.5);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // paintTick repaints live strokes without waiting for state commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doc.labels, colorLookup, selectedId, paintTick, earthMask,
    zoom, pan, sourceViewportCanvas, sourceOpacity,
    tool, brushPx, hoverInfo, boxSel, lassoPts, gridToScreen
  ]);

  const inspectGridCell = useCallback((pt) => {
    if (!pt) return null;
    const idx = pt.row * doc.width + pt.col;
    const id = doc.labels[idx];
    const polity = id > 0 ? (doc.polities.find((p) => p.id === id) || null) : null;
    const isUnmappedLand = id <= 0 && !!(earthMask?.land && earthMask.land[idx]);
    let earthName = '';
    if (earthMask?.countryIndex && earthMask.width === doc.width && earthMask.height === doc.height) {
      const cIdx = earthMask.countryIndex[idx];
      if (cIdx >= 0) earthName = earthMask.names[cIdx] || '';
    }
    return { ...pt, polity, isUnmappedLand, earthName };
  }, [doc.labels, doc.polities, doc.width, doc.height, earthMask]);

  const onWheel = (e) => {
    e.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const sy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
    zoomAtPoint(factor, sx, sy);
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Middle mouse, Alt+drag, or Space+drag always pans.
    if (e.button === 1 || e.altKey || spaceDown) {
      dragRef.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, startPan: { ...pan } };
      return;
    }

    const pt = screenToGrid(e);
    if (!pt) return;

    if (tool === 'select') {
      const info = inspectGridCell(pt);
      if (info?.polity) setSelectedId(info.polity.id);
      dragRef.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, startPan: { ...pan } };
      return;
    }

    if (tool === 'eyedropper') {
      const info = inspectGridCell(pt);
      if (info?.polity) {
        setSelectedId(info.polity.id);
        setTool('brush');
      }
      return;
    }

    if (tool === 'fill' && selectedId) {
      const next = clonePolityDoc(doc);
      const changed = floodFillPolity(next, earthMask, pt.lng, pt.lat, selectedId);
      if (changed > 0) {
        next.polities = computePolityStats(next.labels, next.polities, earthMask);
        commitDoc(next, doc);
      }
      return;
    }

    if (tool === 'box' && selectedId) {
      dragRef.current = { kind: 'box', col0: pt.col, row0: pt.row };
      setBoxSel({ col0: pt.col, row0: pt.row, col1: pt.col, row1: pt.row });
      return;
    }

    if (tool === 'lasso' && selectedId) {
      dragRef.current = { kind: 'lasso', pts: [[pt.col, pt.row]] };
      setLassoPts([[pt.col, pt.row]]);
      return;
    }

    if (tool === 'brush' && selectedId) {
      const working = clonePolityDoc(doc);
      workingDocRef.current = working;
      const changed = paintPolityPixelStroke(working, earthMask, pt.col, pt.row, pt.col, pt.row, brushPx, selectedId);
      dragRef.current = { kind: 'brush', before: doc, prevCol: pt.col, prevRow: pt.row, dirty: changed > 0 };
      if (changed > 0) setPaintTick((t) => t + 1);
    }
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    const pt = screenToGrid(e);
    if (!drag) {
      setHoverInfo(pt ? inspectGridCell(pt) : null);
      return;
    }

    if (drag.kind === 'pan') {
      const rect = canvasRef.current.getBoundingClientRect();
      const dx = ((e.clientX - drag.startX) / rect.width) * CANVAS_W;
      const dy = ((e.clientY - drag.startY) / rect.height) * CANVAS_H;
      setPan({ x: drag.startPan.x + dx, y: drag.startPan.y + dy });
      return;
    }

    if (!pt) return;

    if (drag.kind === 'box') {
      setBoxSel({ col0: drag.col0, row0: drag.row0, col1: pt.col, row1: pt.row });
      return;
    }

    if (drag.kind === 'lasso') {
      const last = drag.pts[drag.pts.length - 1];
      if (!last || Math.hypot(pt.col - last[0], pt.row - last[1]) >= 1) {
        drag.pts.push([pt.col, pt.row]);
        setLassoPts([...drag.pts]);
      }
      return;
    }

    if (drag.kind === 'brush' && workingDocRef.current && selectedId) {
      const changed = paintPolityPixelStroke(
        workingDocRef.current, earthMask,
        drag.prevCol, drag.prevRow, pt.col, pt.row,
        brushPx, selectedId
      );
      drag.prevCol = pt.col;
      drag.prevRow = pt.row;
      if (changed > 0) {
        drag.dirty = true;
        setPaintTick((t) => t + 1);
      }
    }
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.kind === 'brush' && workingDocRef.current) {
      const finished = workingDocRef.current;
      workingDocRef.current = null;
      if (drag.dirty) {
        finished.polities = computePolityStats(finished.labels, finished.polities, earthMask);
        commitDoc(finished, drag.before);
      }
      return;
    }

    if (drag.kind === 'box' && boxSel && selectedId) {
      const sel = boxSel;
      setBoxSel(null);
      const next = clonePolityDoc(doc);
      const changed = assignPolityBox(next, earthMask, sel.col0, sel.row0, sel.col1, sel.row1, selectedId);
      if (changed > 0) {
        next.polities = computePolityStats(next.labels, next.polities, earthMask);
        commitDoc(next, doc);
      }
      return;
    }

    if (drag.kind === 'lasso' && drag.pts && selectedId) {
      const pts = drag.pts;
      setLassoPts(null);
      if (pts.length >= 3) {
        const next = clonePolityDoc(doc);
        const changed = assignPolityLasso(next, earthMask, pts, selectedId);
        if (changed > 0) {
          next.polities = computePolityStats(next.labels, next.polities, earthMask);
          commitDoc(next, doc);
        }
      }
    }
  };

  const selected = useMemo(
    () => doc.polities.find((p) => p.id === selectedId) || null,
    [doc.polities, selectedId]
  );

  const updateSelected = (patch) => {
    if (!selected) return;
    const next = {
      ...doc,
      polities: doc.polities.map((p) => (
        p.id === selected.id ? { ...p, ...patch, autoNamed: patch.name !== undefined ? false : p.autoNamed } : p
      ))
    };
    onChangeDoc(next);
  };

  const handleAddPolity = () => {
    const palette = ['#e63946', '#2a9d8f', '#e9c46a', '#457b9d', '#9b5de5', '#f77f00', '#06d6a0', '#ef476f'];
    const color = palette[doc.polities.length % palette.length];
    const { doc: next, polity } = createEmptyPolity(doc, { name: `New Polity ${doc.nextId}`, color });
    commitDoc(next, doc);
    setSelectedId(polity.id);
    setTool('brush');
  };

  const handleMergeInto = (targetId) => {
    if (!selected || !targetId || targetId === selected.id) return;
    const next = mergePolities(doc, earthMask, [selected.id], Number(targetId));
    commitDoc(next, doc);
    setSelectedId(Number(targetId));
  };

  const handleBatchMerge = () => {
    const ids = [...mergeChecks];
    if (ids.length < 2) return;
    const target = selected && mergeChecks.has(selected.id) ? selected.id : ids[0];
    const next = mergePolities(doc, earthMask, ids, target);
    commitDoc(next, doc);
    setSelectedId(target);
    setMergeChecks(new Set());
  };

  const handleSplitSelected = () => {
    if (!selected) return;
    const next = splitPolityPieces(doc, earthMask, selected.id, 14);
    if (next.polities.length > doc.polities.length) commitDoc(next, doc);
  };

  const handleAbsorbSelected = () => {
    if (!selected || doc.polities.length <= 1) return;
    const next = absorbPolity(doc, earthMask, selected.id);
    commitDoc(next, doc);
    setSelectedId(next.polities[0]?.id ?? null);
  };

  const handleFillUnmappedOnly = () => {
    if (!unassignedLandCells) return;
    const next = fillPolarCutoffs(doc, earthMask, { fillNorth: true, fillSouth: true });
    if (next !== doc) commitDoc(next, doc);
  };

  const handleFillPolar = ({ fillNorth, fillSouth }) => {
    const next = fillPolarCutoffs(doc, earthMask, {
      fillNorth,
      fillSouth,
      northLat: fillNorth ? northCutoffLat : null,
      southLat: fillSouth ? southCutoffLat : null
    });
    if (next !== doc) commitDoc(next, doc);
  };

  const handleClearPolar = () => {
    const next = clearPolarCutoffs(doc, earthMask, {
      northLat: northCutoffLat,
      southLat: southCutoffLat
    });
    if (next !== doc) commitDoc(next, doc);
  };

  const selectedNeIdx = neCountryIdx === '' ? -1 : Number(neCountryIdx);
  const selectedNeName = selectedNeIdx >= 0 ? (earthMask?.names?.[selectedNeIdx] || '') : '';

  const handleAssignNeToSelected = () => {
    if (selectedNeIdx < 0 || !selected) return;
    const next = assignNaturalEarthCountry(doc, earthMask, selectedNeIdx, selected.id);
    if (next !== doc) commitDoc(next, doc);
  };

  const handleAddNeAsPolity = () => {
    if (selectedNeIdx < 0) return;
    const { doc: next, polity } = createPolityFromNaturalEarthCountry(doc, earthMask, selectedNeIdx);
    if (polity && next !== doc) {
      commitDoc(next, doc);
      setSelectedId(polity.id);
    }
  };

  const handleSnapNeCountry = () => {
    if (selectedNeIdx < 0) return;
    const next = snapCountryToNaturalEarthBorder(doc, earthMask, selectedNeIdx);
    if (next !== doc) commitDoc(next, doc);
  };

  const selectTerritoryForNe = (name) => {
    const idx = earthMask?.names?.indexOf(name) ?? -1;
    if (idx >= 0) setNeCountryIdx(String(idx));
  };

  const borderSmoothing = extractOptions?.borderSmoothing ?? 'gentle';
  const smoothingEnabled = borderSmoothing !== 'off';
  const setBorderSmoothing = (mode) => {
    if (mode !== 'off') setLastSmoothLevel(mode);
    onChangeExtractOptions({ ...extractOptions, borderSmoothing: mode });
  };

  const filteredPolities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return doc.polities;
    return doc.polities.filter((p) => (
      p.name.toLowerCase().includes(q)
      || (p.code || '').toLowerCase().includes(q)
      || (p.territories || []).some((t) => t.toLowerCase().includes(q))
    ));
  }, [doc.polities, search]);

  const brushDiameterLabel = brushPx === 0 ? '1 px (single)' : `${brushPx * 2 + 1} px`;

  return (
    <div className="altera-stage-layout">
      <div className="altera-canvas-col">
        <div className="altera-canvas-bar">
          <div className="btn-group" role="toolbar" aria-label="Polity editing tools">
            <button className={`btn ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="Select polity & pan (V · Esc)">Select</button>
            <button className={`btn ${tool === 'brush' ? 'active' : ''}`} onClick={() => setTool('brush')} title="Pixel-by-pixel brush (B · [ / ] size down to 1 px)">Pixel Brush</button>
            <button className={`btn ${tool === 'box' ? 'active' : ''}`} onClick={() => setTool('box')} title="Drag rectangle to assign pixels (R · Esc cancels)">Box</button>
            <button className={`btn ${tool === 'lasso' ? 'active' : ''}`} onClick={() => setTool('lasso')} title="Freehand lasso polygon assign (L · Esc cancels)">Lasso</button>
            <button className={`btn ${tool === 'fill' ? 'active' : ''}`} onClick={() => setTool('fill')} title="Flood fill contiguous region (G)">Fill</button>
            <button className={`btn ${tool === 'eyedropper' ? 'active' : ''}`} onClick={() => setTool('eyedropper')} title="Pick polity from pixel (I)">Pick</button>
          </div>

          {tool === 'brush' && (
            <label className="altera-inline-slider">
              <span>Size {brushDiameterLabel}</span>
              <input type="range" min={0} max={24} step={1} value={brushPx}
                onChange={(e) => setBrushPx(Number(e.target.value))} />
            </label>
          )}

          {warpedProj && (
            <label className="altera-inline-slider">
              <span>Source overlay {Math.round(sourceOpacity * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={sourceOpacity}
                onChange={(e) => setSourceOpacity(Number(e.target.value))} />
            </label>
          )}

          <div className="btn-group">
            <button className="btn" disabled={!undoStack.length} onClick={handleUndo} title="Undo (Ctrl+Z)">↶</button>
            <button className="btn" disabled={!redoStack.length} onClick={handleRedo} title="Redo (Ctrl+Y)">↷</button>
            <button className="btn" onClick={() => zoomAtPoint(1.5)} title="Zoom in (+)">＋</button>
            <button className="btn" onClick={() => zoomAtPoint(1 / 1.5)} title="Zoom out (−)">−</button>
            <button className="btn" onClick={resetView} title="Reset zoom (0)">
              {zoom > 1.02 ? `${Math.round(zoom * 100)}%` : '⟲'}
            </button>
          </div>
        </div>

        <div className="altera-canvas-frame">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className={`altera-canvas ${spaceDown || tool === 'select' ? 'grab' : 'crosshair'}`}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => { if (!dragRef.current) setHoverInfo(null); }}
          />
          {hoverInfo && (
            <div className="altera-canvas-pill">
              {hoverInfo.polity ? (
                <>
                  <span className="altera-swatch" style={{ background: hoverInfo.polity.color }} />
                  <strong>{hoverInfo.polity.name}</strong>
                </>
              ) : hoverInfo.isUnmappedLand ? (
                <span className="dim">Unmapped land (cut off)</span>
              ) : (
                <span className="dim">Ocean</span>
              )}
              {hoverInfo.earthName && (
                <span className="dim small">· {hoverInfo.earthName}</span>
              )}
              <span className="dim small altera-mono">
                px ({hoverInfo.col}, {hoverInfo.row}) · {hoverInfo.lat.toFixed(2)}°, {hoverInfo.lng.toFixed(2)}°
              </span>
            </div>
          )}
        </div>

        <p className="dim small altera-canvas-hint">
          {tool === 'select' && `Grid ${doc.width}×${doc.height} (0.125°/px). Click any polity to inspect, scroll up to 4000% to see pixel gridlines, or press B (Pixel Brush), R (Box), L (Lasso), G (Fill), I (Pick).`}
          {tool === 'brush' && `Pixel Brush (${brushDiameterLabel}) painting "${selected?.name || 'none'}" — zoom in to paint exact single pixels ([ / ] changes size, Space+drag pans, Esc returns to Select).`}
          {tool === 'box' && `Box Assign armed for "${selected?.name || 'none'}" — drag a pixel-snapped rectangle to reassign all land inside (Space+drag pans, Esc cancels).`}
          {tool === 'lasso' && `Freehand Lasso armed for "${selected?.name || 'none'}" — trace around any border, island, or peninsula to reassign it (Space+drag pans, Esc cancels).`}
          {tool === 'fill' && `Flood Fill armed for "${selected?.name || 'none'}" — click any contiguous territory patch to reassign it (Esc returns to Select).`}
          {tool === 'eyedropper' && 'Click any land pixel on the map to sample its polity and switch to Pixel Brush (Esc returns to Select).'}
        </p>
      </div>

      <aside className="altera-side-panel">
        <div className="panel-section">
          <label className="control-label">
            World title
            <input type="text" value={worldName} onChange={(e) => onChangeWorldName(e.target.value)}
              placeholder="Name your alternate history world" />
          </label>
        </div>

        {onReExtract && (
          <details className="panel-section">
            <summary>Re-run automatic detection</summary>
            <label className="control-label">
              Color merge sensitivity (ΔE {extractOptions.colorTolerance})
              <input type="range" min={8} max={44} step={1} value={extractOptions.colorTolerance}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, colorTolerance: Number(e.target.value) })} />
            </label>
            <label className="control-label">
              Min territory size ({extractOptions.minAreaPct}%)
              <input type="range" min={0.005} max={1.0} step={0.005} value={extractOptions.minAreaPct}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, minAreaPct: Number(e.target.value) })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.snapNaturalBorders !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, snapNaturalBorders: e.target.checked })} />
              Snap natural borders to Natural Earth 10m
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.separateBorderedPolities !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, separateBorderedPolities: e.target.checked })} />
              Separate same-color countries across drawn borders
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.keepWhiteSeparate !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, keepWhiteSeparate: e.target.checked })} />
              Keep white/neutral bordered countries separate
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.fillCutoffPoles !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, fillCutoffPoles: e.target.checked })} />
              Auto-fill cut-off north &amp; south land
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.cleanTextAndBorders !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, cleanTextAndBorders: e.target.checked })} />
              Erase thin text labels &amp; border lines
            </label>
            <label className="check">
              <input type="checkbox" checked={!!extractOptions.splitDisconnected}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, splitDisconnected: e.target.checked })} />
              Split disconnected territories into separate polities
            </label>
            <button className="btn wide" onClick={onReExtract}>Re-detect polities</button>
          </details>
        )}

        <details className="panel-section" open={unassignedLandCells > 0}>
          <summary>Fill cut-off north &amp; south land</summary>
          <p className="dim small">
            For maps cropped near the poles, extend whatever land is colored in across the cut-off north and south regions (keeping Greenland, Canada, and Russia continuous before nearest-neighbor fill).
          </p>
          {unassignedLandCells > 0 && (
            <button className="btn primary wide" onClick={handleFillUnmappedOnly}>
              Fill unmapped land ({unassignedLandCells.toLocaleString()} px)
            </button>
          )}
          <label className="control-label">
            North cutoff latitude ({northCutoffLat}°N)
            <input type="range" min={45} max={88} step={1} value={northCutoffLat}
              onChange={(e) => setNorthCutoffLat(Number(e.target.value))} />
          </label>
          <label className="control-label">
            South cutoff latitude ({Math.abs(southCutoffLat)}°S)
            <input type="range" min={-88} max={-40} step={1} value={southCutoffLat}
              onChange={(e) => setSouthCutoffLat(Number(e.target.value))} />
          </label>
          <div className="altera-btn-row">
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: true, fillSouth: true })}
              title="Extend colored territories northward above the North cutoff and southward below the South cutoff">
              Fill N &amp; S
            </button>
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: true, fillSouth: false })}
              title="Extend colored territories northward above the North cutoff">
              Fill North
            </button>
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: false, fillSouth: true })}
              title="Extend colored territories southward below the South cutoff">
              Fill South
            </button>
            <button className="btn" onClick={handleClearPolar}
              title="Clear land outside the North and South cutoffs back to unmapped">
              Clear N/S
            </button>
          </div>
        </details>

        {naturalEarthCountryOptions.length > 0 && (
          <details className="panel-section">
            <summary>Natural Earth borders</summary>
            <p className="dim small">
              Replace custom or blocky borders with verbatim Natural Earth 10m country borders. Choose any country below to assign its real borders to the selected polity, add it as a new polity, or snap it cleanly.
            </p>
            <label className="control-label">
              Country (Natural Earth 10m)
              <SearchableSelect
                aria-label="Natural Earth country"
                value={neCountryIdx}
                onChange={(e) => setNeCountryIdx(e.target.value)}
                options={naturalEarthCountryOptions}
                placeholder="Choose a country…"
                searchPlaceholder="Search countries…"
              />
            </label>
            <div className="altera-btn-row">
              <button
                className="btn"
                disabled={selectedNeIdx < 0 || !selected}
                onClick={handleAssignNeToSelected}
                title={selectedNeName && selected ? `Assign ${selectedNeName}'s exact Natural Earth borders to ${selected.name}` : 'Select a country and polity'}
              >
                Use borders for selected
              </button>
              <button
                className="btn"
                disabled={selectedNeIdx < 0}
                onClick={handleAddNeAsPolity}
                title={selectedNeName ? `Add ${selectedNeName} as a new polity with Natural Earth borders` : 'Select a country'}
              >
                Add as new polity
              </button>
              <button
                className="btn"
                disabled={selectedNeIdx < 0}
                onClick={handleSnapNeCountry}
                title={selectedNeName ? `Snap ${selectedNeName} to its dominant polity using verbatim Natural Earth borders` : 'Select a country'}
              >
                Snap original borders
              </button>
            </div>
          </details>
        )}

        <div className="panel-section">
          <label className="check">
            <input
              type="checkbox"
              checked={smoothingEnabled}
              onChange={(e) => setBorderSmoothing(e.target.checked ? lastSmoothLevel : 'off')}
            />
            Smooth custom borders
          </label>
          {smoothingEnabled ? (
            <div className="btn-group wide" role="group" aria-label="Border smoothing strength">
              {[['gentle', 'Gentle'], ['medium', 'Medium'], ['strong', 'Strong']].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`btn ${borderSmoothing === id ? 'active' : ''}`}
                  onClick={() => setBorderSmoothing(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="dim small">Custom borders keep exact unsmoothed grid edges; coastlines still use Natural Earth 10m.</div>
          )}
        </div>

        {selected && (
          <div className="panel-section altera-selected-card">
            <div className="altera-selected-head">
              <h3>Selected polity</h3>
              <span className="dim small">{selected.areaKm2?.toLocaleString()} km²</span>
            </div>
            <div className="altera-polity-inputs">
              <input
                type="color"
                aria-label="Polity color"
                value={selected.color}
                onChange={(e) => updateSelected({ color: e.target.value })}
              />
              <input
                type="text"
                aria-label="Polity name"
                value={selected.name}
                onChange={(e) => updateSelected({ name: e.target.value })}
                placeholder="Polity name"
              />
              <input
                type="text"
                className="altera-code-input"
                aria-label="Polity code"
                value={selected.code || ''}
                onChange={(e) => updateSelected({ code: e.target.value.toUpperCase().slice(0, 6) })}
                placeholder="CODE"
              />
            </div>
            {selected.territories?.length > 0 && (
              <div className="altera-territory-chips" aria-label="Identified geographic territories">
                {selected.territories.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="altera-territory-tag"
                    title={`Select ${t} in Natural Earth borders tool`}
                    onClick={() => selectTerritoryForNe(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              aria-label="Polity notes"
              value={selected.notes || ''}
              onChange={(e) => updateSelected({ notes: e.target.value })}
              placeholder="Optional notes, alliance, ideology…"
            />
            <div className="altera-btn-row">
              <button className="btn" onClick={handleSplitSelected} title="Separate disconnected continents or colonies into individual polities">
                Split pieces
              </button>
              <button
                className="btn"
                disabled={doc.polities.length <= 1}
                onClick={handleAbsorbSelected}
                title="Delete this polity and absorb its territory into surrounding neighbors"
              >
                Absorb
              </button>
            </div>
            {doc.polities.length > 1 && (
              <label className="control-label">
                Merge into another polity
                <SearchableSelect
                  aria-label="Merge into another polity"
                  value=""
                  onChange={(e) => handleMergeInto(e.target.value)}
                  placeholder="Choose destination polity…"
                  searchPlaceholder="Search polities…"
                  options={doc.polities.filter((p) => p.id !== selected.id).map((p) => ({
                    value: String(p.id),
                    label: `${p.name} (${p.code})`,
                    keywords: (p.territories || []).join(' ')
                  }))}
                />
              </label>
            )}
          </div>
        )}

        <div className="panel-section altera-polity-list-section">
          <div className="altera-selected-head">
            <h3>Polities ({doc.polities.length})</h3>
            <button className="btn" onClick={handleAddPolity}>＋ New</button>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter polities or territories…"
          />
          {mergeChecks.size >= 2 && (
            <button className="btn primary wide" onClick={handleBatchMerge}>
              Merge {mergeChecks.size} selected polities
            </button>
          )}
          <div className="altera-polity-list" role="list">
            {filteredPolities.map((p) => (
              <div
                key={p.id}
                role="listitem"
                className={`altera-polity-row ${p.id === selectedId ? 'active' : ''}`}
                onClick={() => setSelectedId(p.id)}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${p.name} for batch merge`}
                  checked={mergeChecks.has(p.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    setMergeChecks((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                      return next;
                    });
                  }}
                />
                <span className="altera-swatch" style={{ background: p.color }} />
                <span className="altera-polity-name">{p.name}</span>
                <span className="dim small altera-polity-code">{p.code}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="altera-actions-footer">
          {onBack && <button className="btn" onClick={onBack}>← Re-align</button>}
          <button className="btn primary" onClick={onImportWorld}>
            Open in Studio →
          </button>
        </div>
      </aside>
    </div>
  );
}
