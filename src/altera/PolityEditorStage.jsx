import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  absorbPolity,
  clonePolityDoc,
  computePolityStats,
  createEmptyPolity,
  floodFillPolity,
  hexToRgb,
  mergePolities,
  paintPolityBrush,
  splitPolityPieces
} from './polityExtract.js';
import { warpImageToEquirectangular } from './warp.js';

// ---------------------------------------------------------------------------
// Interactive Polity Editor Stage.
//
// Displays the extracted alternate-history polities on an interactive
// zoomable/pannable Earth canvas, with an optional aligned source-map overlay
// so users can spot any detection mistake and fix it immediately via:
//   - Select & rename / recolor / edit code & notes
//   - Paint brush (respecting Earth's coastlines!)
//   - Flood-fill / magic-wand territory reassignment
//   - Eyedropper to pick any territory's polity
//   - Merge (single or multi-select), Split disconnected pieces, Absorb
//   - Add new polity, plus full Undo/Redo!
// ---------------------------------------------------------------------------

const CANVAS_W = 1280;
const CANVAS_H = 640;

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
  const [tool, setTool] = useState('select'); // 'select' | 'brush' | 'fill' | 'eyedropper'
  const [brushDeg, setBrushDeg] = useState(3.5);
  const [sourceOpacity, setSourceOpacity] = useState(0);
  const [selectedId, setSelectedId] = useState(() => doc?.polities?.[0]?.id ?? null);
  const [mergeChecks, setMergeChecks] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [hoverPolity, setHoverPolity] = useState(null);

  const dragRef = useRef(null);
  const workingDocRef = useRef(null);
  const [paintTick, setPaintTick] = useState(0);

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
      const nextZoom = Math.max(1, Math.min(16, prevZoom * factor));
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
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAtPoint(1.35); return; }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAtPoint(1 / 1.35); return; }
      if (e.key === '0') { e.preventDefault(); resetView(); return; }
      if (!mod && !e.altKey) {
        if (k === 'v') setTool('select');
        else if (k === 'b') setTool('brush');
        else if (k === 'g') setTool('fill');
        else if (k === 'i') setTool('eyedropper');
        else if (e.key === '[') setBrushDeg((b) => Math.max(1, Math.round((b - 0.5) * 2) / 2));
        else if (e.key === ']') setBrushDeg((b) => Math.min(14, Math.round((b + 0.5) * 2) / 2));
      }
    };
    const onKeyUp = (e) => { if (e.code === 'Space') setSpaceDown(false); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [tool, mergeChecks.size, handleUndo, handleRedo, zoomAtPoint, resetView]);

  // Precompute aligned source-map equirectangular overlay when image & alignment exist.
  const sourceOverlayCanvas = useMemo(() => {
    if (!image || !alignment) return null;
    const w = doc.width;
    const h = doc.height;
    const rgba = warpImageToEquirectangular(image.rgba, image.width, image.height, alignment, w, h, earthMask);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
    return c;
  }, [image, alignment, doc.width, doc.height, earthMask]);

  // Track only polity ID -> color pairs so renaming a polity never triggers a full raster rebuild.
  const colorSignature = useMemo(
    () => doc.polities.map((p) => `${p.id}:${p.color}`).join('|'),
    [doc.polities]
  );

  // Rasterize current polity label grid to an offscreen canvas (very fast <15ms).
  const polityRasterCanvas = useMemo(() => {
    const activeDoc = workingDocRef.current || doc;
    const { width: W, height: H, labels, polities } = activeDoc;
    const colorMap = new Map();
    for (const p of polities) colorMap.set(p.id, hexToRgb(p.color));

    const img = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        const id = labels[idx];
        const off = idx * 4;
        if (id <= 0) {
          // Ocean backdrop
          img[off] = 24;
          img[off + 1] = 36;
          img[off + 2] = 52;
          img[off + 3] = 255;
          continue;
        }
        const rgb = colorMap.get(id) || [160, 160, 160];
        // Crisp dark border pixel where touching a different polity or ocean
        const xl = x === 0 ? W - 1 : x - 1;
        const xr = x === W - 1 ? 0 : x + 1;
        const isEdge = labels[rowOff + xl] !== id
          || labels[rowOff + xr] !== id
          || (y > 0 && labels[idx - W] !== id)
          || (y + 1 < H && labels[idx + W] !== id);
        const isSelected = id === selectedId;
        if (isEdge) {
          const factor = isSelected ? 1.35 : 0.48;
          img[off] = isSelected ? 255 : Math.round(rgb[0] * factor);
          img[off + 1] = isSelected ? 248 : Math.round(rgb[1] * factor);
          img[off + 2] = isSelected ? 220 : Math.round(rgb[2] * factor);
          img[off + 3] = 255;
        } else {
          img[off] = rgb[0];
          img[off + 1] = rgb[1];
          img[off + 2] = rgb[2];
          img[off + 3] = 255;
        }
      }
    }

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d').putImageData(new ImageData(img, W, H), 0, 0);
    return c;
    // paintTick triggers immediate repaint during brush strokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.labels, colorSignature, selectedId, paintTick]);

  // Draw viewport canvas with zoom, pan, polity layer, and optional source overlay.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#121a24';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.save();
    ctx.translate(CANVAS_W * 0.5 + pan.x, CANVAS_H * 0.5 + pan.y);
    ctx.scale(zoom, zoom);
    const drawW = CANVAS_W;
    const drawH = CANVAS_W * 0.5;
    ctx.imageSmoothingEnabled = zoom < 2.2;
    ctx.drawImage(polityRasterCanvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

    if (sourceOverlayCanvas && sourceOpacity > 0.01) {
      ctx.globalAlpha = sourceOpacity;
      ctx.drawImage(sourceOverlayCanvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    }
    ctx.restore();
  }, [polityRasterCanvas, sourceOverlayCanvas, sourceOpacity, zoom, pan]);

  const screenToLngLat = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const sy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    const drawW = CANVAS_W;
    const drawH = CANVAS_W * 0.5;
    const ux = ((sx - (CANVAS_W * 0.5 + pan.x)) / zoom + drawW * 0.5) / drawW;
    const uy = ((sy - (CANVAS_H * 0.5 + pan.y)) / zoom + drawH * 0.5) / drawH;
    if (ux < 0 || ux > 1 || uy < 0 || uy > 1) return null;
    return [-180 + ux * 360, 90 - uy * 180];
  };

  const polityAtLngLat = (lng, lat) => {
    const col = Math.max(0, Math.min(doc.width - 1, Math.floor(((lng + 180) / 360) * doc.width)));
    const row = Math.max(0, Math.min(doc.height - 1, Math.floor(((90 - lat) / 180) * doc.height)));
    const id = doc.labels[row * doc.width + col];
    if (id <= 0) return null;
    return doc.polities.find((p) => p.id === id) || null;
  };

  const onWheel = (e) => {
    e.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const sy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    zoomAtPoint(factor, sx, sy);
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Middle mouse, Alt+drag, or Space+drag always pans.
    if (e.button === 1 || e.altKey || spaceDown) {
      dragRef.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, startPan: { ...pan } };
      return;
    }

    const ll = screenToLngLat(e);
    if (!ll) return;

    if (tool === 'select') {
      const hit = polityAtLngLat(ll[0], ll[1]);
      if (hit) setSelectedId(hit.id);
      dragRef.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, startPan: { ...pan } };
      return;
    }

    if (tool === 'eyedropper') {
      const hit = polityAtLngLat(ll[0], ll[1]);
      if (hit) {
        setSelectedId(hit.id);
        setTool('brush');
      }
      return;
    }

    if (tool === 'fill' && selectedId) {
      const next = clonePolityDoc(doc);
      const changed = floodFillPolity(next, earthMask, ll[0], ll[1], selectedId);
      if (changed > 0) {
        next.polities = computePolityStats(next.labels, next.polities, earthMask);
        commitDoc(next, doc);
      }
      return;
    }

    if (tool === 'brush' && selectedId) {
      const working = clonePolityDoc(doc);
      workingDocRef.current = working;
      const changed = paintPolityBrush(working, earthMask, ll[0], ll[1], brushDeg, selectedId);
      dragRef.current = { kind: 'brush', before: doc, dirty: changed > 0 };
      if (changed > 0) setPaintTick((t) => t + 1);
    }
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    const ll = screenToLngLat(e);
    if (!drag) {
      setHoverPolity(ll ? polityAtLngLat(ll[0], ll[1]) : null);
      return;
    }

    if (drag.kind === 'pan') {
      const rect = canvasRef.current.getBoundingClientRect();
      const dx = ((e.clientX - drag.startX) / rect.width) * CANVAS_W;
      const dy = ((e.clientY - drag.startY) / rect.height) * CANVAS_H;
      setPan({ x: drag.startPan.x + dx, y: drag.startPan.y + dy });
      return;
    }

    if (drag.kind === 'brush' && workingDocRef.current && ll && selectedId) {
      const changed = paintPolityBrush(workingDocRef.current, earthMask, ll[0], ll[1], brushDeg, selectedId);
      if (changed > 0) {
        drag.dirty = true;
        setPaintTick((t) => t + 1);
      }
    }
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === 'brush' && workingDocRef.current) {
      const finished = workingDocRef.current;
      workingDocRef.current = null;
      if (drag.dirty) {
        finished.polities = computePolityStats(finished.labels, finished.polities, earthMask);
        commitDoc(finished, drag.before);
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

  const filteredPolities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return doc.polities;
    return doc.polities.filter((p) => p.name.toLowerCase().includes(q) || (p.code || '').toLowerCase().includes(q));
  }, [doc.polities, search]);

  return (
    <div className="altera-stage-layout">
      <div className="altera-canvas-col">
        <div className="altera-canvas-bar">
          <div className="btn-group" role="toolbar" aria-label="Polity editing tools">
            <button className={`btn ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="Select polity (V · Esc)">Select</button>
            <button className={`btn ${tool === 'brush' ? 'active' : ''}`} onClick={() => setTool('brush')} title="Paint brush (B · [ / ] size)">Paint Brush</button>
            <button className={`btn ${tool === 'fill' ? 'active' : ''}`} onClick={() => setTool('fill')} title="Flood fill contiguous region (G)">Flood Fill</button>
            <button className={`btn ${tool === 'eyedropper' ? 'active' : ''}`} onClick={() => setTool('eyedropper')} title="Pick polity from map (I)">Eyedropper</button>
          </div>

          {tool === 'brush' && (
            <label className="altera-inline-slider">
              <span>Brush {brushDeg.toFixed(1)}°</span>
              <input type="range" min={1} max={14} step={0.5} value={brushDeg}
                onChange={(e) => setBrushDeg(Number(e.target.value))} />
            </label>
          )}

          {sourceOverlayCanvas && (
            <label className="altera-inline-slider">
              <span>Source overlay {Math.round(sourceOpacity * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={sourceOpacity}
                onChange={(e) => setSourceOpacity(Number(e.target.value))} />
            </label>
          )}

          <div className="btn-group">
            <button className="btn" disabled={!undoStack.length} onClick={handleUndo} title="Undo (Ctrl+Z)">↶</button>
            <button className="btn" disabled={!redoStack.length} onClick={handleRedo} title="Redo (Ctrl+Y)">↷</button>
            <button className="btn" onClick={() => zoomAtPoint(1.4)} title="Zoom in (+)">＋</button>
            <button className="btn" onClick={() => zoomAtPoint(1 / 1.4)} title="Zoom out (−)">−</button>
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
          />
          {hoverPolity && (
            <div className="altera-canvas-pill">
              <span className="altera-swatch" style={{ background: hoverPolity.color }} />
              <strong>{hoverPolity.name}</strong>
              <span className="dim small">{hoverPolity.areaKm2?.toLocaleString()} km²</span>
            </div>
          )}
        </div>

        <p className="dim small altera-canvas-hint">
          {tool === 'select' && 'Click any polity to edit. Drag to pan, scroll or +/− to zoom, Ctrl+Z / Ctrl+Y undo/redo, B brush, G fill, I eyedropper.'}
          {tool === 'brush' && `Painting "${selected?.name || 'none'}" — drag over land to fix borders ([ / ] changes size, Space+drag pans, Esc returns to Select).`}
          {tool === 'fill' && `Flood Fill armed for "${selected?.name || 'none'}" — click any contiguous territory patch to reassign it (Esc returns to Select).`}
          {tool === 'eyedropper' && 'Click any territory on the map to pick its polity as your active brush (Esc returns to Select).'}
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
              <input type="checkbox" checked={extractOptions.keepWhiteSeparate !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, keepWhiteSeparate: e.target.checked })} />
              Keep white/neutral bordered countries separate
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
                <select value="" onChange={(e) => handleMergeInto(e.target.value)}>
                  <option value="">Choose destination polity…</option>
                  {doc.polities.filter((p) => p.id !== selected.id).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                  ))}
                </select>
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
            placeholder="Filter polities…"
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
