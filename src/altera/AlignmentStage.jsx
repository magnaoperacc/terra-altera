import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALTERA_PROJECTIONS,
  ALTERA_PROJECTION_IDS,
  buildImageProjection,
  wrapLng
} from './projections.js';
import {
  buildWarpedProjection,
  createRegionBoxPins,
  createWarpMeshPins,
  warpImageToEquirectangular
} from './warp.js';
import {
  autoDistortRegionBox,
  autoDistortToBorders
} from './autoDistort.js';
import { SearchableSelect } from '../ui/common/SearchableSelect.jsx';

// ---------------------------------------------------------------------------
// Interactive Alignment & Distortion Stage.
//
// Features:
//   - Zoom & pan at any point (wheel-to-cursor, +/-/0 shortcuts, buttons,
//     Space+drag or middle-drag pan, and globe zoom in 3D Globe Check).
//   - "Pin & Distort" (1): global Thin-Plate Spline control pins & 5×3 mesh.
//   - "Region Box" (2): drag a rectangle over any region to focus & distort
//     strictly inside that box with C1-feathered local pins; press Escape to
//     leave the box while keeping the distortion!
//   - "Crop & Frame" (3): isolate maps embedded inside posters/infographics.
//   - "3D Globe Check" (4): interactive 3D orthographic sphere fit preview.
//   - Standard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Y & Ctrl/Cmd+Shift+Z redo,
//     Escape to exit region box, Delete/Backspace to remove selected pin.
// ---------------------------------------------------------------------------

const STAGE_W = 1120;
const STAGE_H = 560;
const CYLINDRICAL_PROJECTIONS = new Set([
  'equirectangular',
  'mercator',
  'miller',
  'gall_peters',
  'cylindrical_equal_area'
]);

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function cloneAlignment(a) {
  return {
    ...a,
    crop: { ...(a.crop || { x: 0, y: 0, w: 1, h: 1 }) },
    pins: (a.pins || []).map((p) => ({
      ...p,
      targetLngLat: [...p.targetLngLat],
      sourceUV: [...p.sourceUV]
    })),
    regionWarps: (a.regionWarps || []).map((rw) => ({
      ...rw,
      bounds: { ...rw.bounds },
      pins: (rw.pins || []).map((p) => ({ ...p, targetLngLat: [...p.targetLngLat] }))
    }))
  };
}

/** Compute base projection viewport rectangle inside (STAGE_W × STAGE_H). */
function projectionViewport(base, outW, outH) {
  const pad = 16;
  const availW = outW - pad * 2;
  const availH = outH - pad * 2;
  const scale = Math.min(availW / base.extent.width, availH / base.extent.height);
  const drawW = base.extent.width * scale;
  const drawH = base.extent.height * scale;
  const offX = (outW - drawW) * 0.5;
  const offY = (outH - drawH) * 0.5;
  return { offX, offY, drawW, drawH };
}

/**
 * Render ONLY the currently visible (zoom, pan) viewport directly from full-res
 * `image.rgba` — delivering 1:1 native pixel fidelity at any zoom level (up to 24×)
 * and inside zoomed-in Region Boxes with zero blurry intermediate map buffer.
 */
function renderWarpedViewport(image, alignment, stageW, stageH, zoom, pan, renderScale = 1) {
  const warped = buildWarpedProjection(alignment);
  const { base } = warped;
  const src = image.rgba;
  const srcW = image.width;
  const srcH = image.height;
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  const outW = Math.max(64, Math.round(stageW * renderScale));
  const outH = Math.max(32, Math.round(stageH * renderScale));
  const { offX, offY, drawW, drawH } = projectionViewport(base, stageW, stageH);
  const out = new Uint8ClampedArray(outW * outH * 4);
  const raw = base.spec.make().scale(1).translate([0, 0]).rotate([0, 0]);
  const { minX, minY, width: extW, height: extH, minLat, maxLat } = base.extent;

  const invScaleX = stageW / outW;
  const invScaleY = stageH / outH;
  const halfW = stageW * 0.5;
  const halfH = stageH * 0.5;
  const invZoom = 1 / zoom;
  const panX = pan.x;
  const panY = pan.y;

  const isCyl = CYLINDRICAL_PROJECTIONS.has(alignment.projection);

  if (isCyl) {
    // Fast separable path: dLng depends only on px, lat depends only on py!
    const colLng = new Float64Array(outW);
    const colValid = new Uint8Array(outW);
    const midRy = minY + extH * 0.5;
    for (let px = 0; px < outW; px++) {
      const sx = (px + 0.5) * invScaleX;
      const wx = (sx - (halfW + panX)) * invZoom + halfW;
      const nx = (wx - offX) / drawW;
      if (nx < 0 || nx > 1) continue;
      const rx = minX + nx * extW;
      const inv = raw.invert?.([rx, midRy]);
      if (!inv || !Number.isFinite(inv[0]) || inv[0] < -180 || inv[0] > 180) continue;
      colLng[px] = wrapLng(inv[0] + base.centralMeridian);
      colValid[px] = 1;
    }

    const midRx = minX + extW * 0.5;
    for (let py = 0; py < outH; py++) {
      const sy = (py + 0.5) * invScaleY;
      const wy = (sy - (halfH + panY)) * invZoom + halfH;
      const ny = (wy - offY) / drawH;
      if (ny < 0 || ny > 1) continue;
      const ry = minY + ny * extH;
      const invY = raw.invert?.([midRx, ry]);
      if (!invY || !Number.isFinite(invY[1])) continue;
      const lat = invY[1];
      if (lat < minLat || lat > maxLat) continue;
      const rowOff = py * outW;

      for (let px = 0; px < outW; px++) {
        if (!colValid[px]) continue;
        const uv = warped.lngLatToSourceUV(colLng[px], lat);
        if (!uv) continue;
        const isx = Math.floor(uv[0] * srcW);
        const isy = Math.floor(uv[1] * srcH);
        if (isx < 0 || isx > maxX || isy < 0 || isy > maxY) continue;
        const sOff = (isy * srcW + isx) * 4;
        const dOff = (rowOff + px) * 4;
        out[dOff] = src[sOff];
        out[dOff + 1] = src[sOff + 1];
        out[dOff + 2] = src[sOff + 2];
        out[dOff + 3] = src[sOff + 3];
      }
    }
    return { out, outW, outH };
  }

  // General non-cylindrical path (Robinson, Natural Earth, Winkel, Mollweide, etc.)
  const chkTol = extW * 0.014;
  for (let py = 0; py < outH; py++) {
    const sy = (py + 0.5) * invScaleY;
    const wy = (sy - (halfH + panY)) * invZoom + halfH;
    const ny = (wy - offY) / drawH;
    if (ny < 0 || ny > 1) continue;
    const ry = minY + ny * extH;
    const rowOff = py * outW;

    for (let px = 0; px < outW; px++) {
      const sx = (px + 0.5) * invScaleX;
      const wx = (sx - (halfW + panX)) * invZoom + halfW;
      const nx = (wx - offX) / drawW;
      if (nx < 0 || nx > 1) continue;
      const rx = minX + nx * extW;
      const inv = raw.invert?.([rx, ry]);
      if (!inv || !Number.isFinite(inv[0]) || !Number.isFinite(inv[1])) continue;
      const [dLng, lat] = inv;
      if (dLng < -180 || dLng > 180 || lat < minLat || lat > maxLat) continue;
      const chk = raw([dLng, lat]);
      if (!chk || Math.hypot(chk[0] - rx, chk[1] - ry) > chkTol) continue;

      const lng = wrapLng(dLng + base.centralMeridian);
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const isx = Math.floor(uv[0] * srcW);
      const isy = Math.floor(uv[1] * srcH);
      if (isx < 0 || isx > maxX || isy < 0 || isy > maxY) continue;
      const sOff = (isy * srcW + isx) * 4;
      const dOff = (rowOff + px) * 4;
      out[dOff] = src[sOff];
      out[dOff + 1] = src[sOff + 1];
      out[dOff + 2] = src[sOff + 2];
      out[dOff + 3] = src[sOff + 3];
    }
  }

  return { out, outW, outH };
}

/** Draw Earth's reference coastlines + optional graticule in base stage coords. */
function drawProjectionReference(ctx, alignment, coastlines, outW, outH, options, invZoom = 1) {
  const base = buildImageProjection(alignment);
  const { offX, offY, drawW, drawH } = projectionViewport(base, outW, outH);

  const projectPt = (lng, lat) => {
    const nm = base.lngLatToNormalizedMap(lng, lat);
    if (!nm) return null;
    return [offX + nm[0] * drawW, offY + nm[1] * drawH];
  };

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.2 * invZoom;
  ctx.beginPath();
  const ring = base.sphereOutlineUV(64);
  for (let i = 0; i < ring.length; i++) {
    const nx = (ring[i][0] - base.crop.x) / base.crop.w;
    const ny = (ring[i][1] - base.crop.y) / base.crop.h;
    const x = offX + nx * drawW;
    const y = offY + ny * drawH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  if (options.showGraticule) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 0.8 * invZoom;
    for (let lat = -60; lat <= 60; lat += 30) {
      if (lat < base.minLat || lat > base.maxLat) continue;
      ctx.beginPath();
      let started = false;
      for (let dLng = -179.5; dLng <= 179.5; dLng += 4) {
        const pt = projectPt(wrapLng(base.centralMeridian + dLng), lat);
        if (!pt) { started = false; continue; }
        if (!started) { ctx.moveTo(pt[0], pt[1]); started = true; }
        else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();
    }
    for (let dLng = -150; dLng <= 150; dLng += 30) {
      ctx.beginPath();
      let started = false;
      for (let lat = base.minLat; lat <= base.maxLat; lat += 3) {
        const pt = projectPt(wrapLng(base.centralMeridian + dLng), lat);
        if (!pt) { started = false; continue; }
        if (!started) { ctx.moveTo(pt[0], pt[1]); started = true; }
        else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();
    }
  }

  const drawCoasts = (stroke, width) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width * invZoom;
    ctx.beginPath();
    for (let l = 0; l < coastlines.length; l++) {
      const line = coastlines[l];
      let prevX = null;
      for (let i = 0; i < line.length; i++) {
        const pt = projectPt(line[i][0], line[i][1]);
        if (!pt) { prevX = null; continue; }
        if (prevX === null || Math.abs(pt[0] - prevX) > drawW * 0.35) {
          ctx.moveTo(pt[0], pt[1]);
        } else {
          ctx.lineTo(pt[0], pt[1]);
        }
        prevX = pt[0];
      }
    }
    ctx.stroke();
  };

  drawCoasts('rgba(10, 14, 22, 0.72)', 2.2);
  drawCoasts('#38e8ff', 1.15);
  ctx.restore();

  return { offX, offY, drawW, drawH, projectPt };
}

/** Orthographic 3D globe preview rendered directly onto 2D canvas with zoom. */
function renderOrthographicGlobe(ctx, eqRgba, eqW, eqH, coastlines, outW, outH, rotLng, rotLat, globeZoom = 1) {
  const R = Math.min(outW, outH) * 0.43 * globeZoom;
  const cx = outW * 0.5;
  const cy = outH * 0.5;
  const lam0 = (rotLng * Math.PI) / 180;
  const phi0 = (rotLat * Math.PI) / 180;
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);

  ctx.clearRect(0, 0, outW, outH);
  const imgData = ctx.createImageData(outW, outH);
  const dst = imgData.data;

  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(outW - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(outH - 1, Math.ceil(cy + R));

  for (let py = y0; py <= y1; py++) {
    const ny = -(py - cy) / R;
    for (let px = x0; px <= x1; px++) {
      const nx = (px - cx) / R;
      const rho2 = nx * nx + ny * ny;
      if (rho2 > 1) continue;
      const rho = Math.sqrt(rho2);
      const c = Math.asin(rho);
      const sinC = Math.sin(c);
      const cosC = Math.cos(c);

      const phi = rho < 1e-6 ? phi0 : Math.asin(Math.max(-1, Math.min(1, cosC * sinPhi0 + (ny * sinC * cosPhi0) / rho)));
      const lam = lam0 + Math.atan2(nx * sinC, rho * cosPhi0 * cosC - ny * sinPhi0 * sinC);

      const lat = (phi * 180) / Math.PI;
      const lng = wrapLng((lam * 180) / Math.PI);
      const ex = Math.max(0, Math.min(eqW - 1, Math.floor(((lng + 180) / 360) * eqW)));
      const ey = Math.max(0, Math.min(eqH - 1, Math.floor(((90 - lat) / 180) * eqH)));
      const sOff = (ey * eqW + ex) * 4;
      const dOff = (py * outW + px) * 4;

      const shade = 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - rho2));
      if (eqRgba[sOff + 3] > 20) {
        dst[dOff] = Math.round(eqRgba[sOff] * shade);
        dst[dOff + 1] = Math.round(eqRgba[sOff + 1] * shade);
        dst[dOff + 2] = Math.round(eqRgba[sOff + 2] * shade);
        dst[dOff + 3] = 255;
      } else {
        dst[dOff] = Math.round(28 * shade);
        dst[dOff + 1] = Math.round(40 * shade);
        dst[dOff + 2] = Math.round(56 * shade);
        dst[dOff + 3] = 255;
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  const orthoPt = (lng, lat) => {
    const phi = (lat * Math.PI) / 180;
    const lam = (lng * Math.PI) / 180;
    const dLam = lam - lam0;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const cosC = sinPhi0 * sinPhi + cosPhi0 * cosPhi * Math.cos(dLam);
    if (cosC < 0) return null;
    const x = cx + R * cosPhi * Math.sin(dLam);
    const y = cy - R * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * Math.cos(dLam));
    return [x, y];
  };

  for (const [color, lw] of [['rgba(10,14,22,0.75)', 2.4], ['#38e8ff', 1.15]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const line of coastlines) {
      let open = false;
      for (let i = 0; i < line.length; i++) {
        const pt = orthoPt(line[i][0], line[i][1]);
        if (!pt) { open = false; continue; }
        if (!open) { ctx.moveTo(pt[0], pt[1]); open = true; }
        else ctx.lineTo(pt[0], pt[1]);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function AlignmentStage({
  image,
  alignment,
  onChangeAlignment,
  detection,
  coastlines,
  earthMask = null,
  onBack,
  onProceed
}) {
  const canvasRef = useRef(null);
  const [mode, setMode] = useState('distort'); // 'distort' | 'region' | 'crop' | 'globe'
  const [mapOpacity, setMapOpacity] = useState(0.88);
  const [showGraticule, setShowGraticule] = useState(true);
  const [selectedPinId, setSelectedPinId] = useState(null);
  const [activeRegionId, setActiveRegionId] = useState(null);
  const [drawingBox, setDrawingBox] = useState(null); // { nx0, ny0, nx1, ny1 } while dragging
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [globeRot, setGlobeRot] = useState({ lng: 10, lat: 20 });
  const [isDragging, setIsDragging] = useState(false);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [autoDistortBusy, setAutoDistortBusy] = useState(false);
  const [autoDistortStatus, setAutoDistortStatus] = useState('');

  const dragRef = useRef(null);
  const layoutRef = useRef(null);

  const imgElRef = useRef(null);
  const [imgReady, setImgReady] = useState(false);
  useEffect(() => {
    setImgReady(false);
    const el = new Image();
    el.onload = () => { imgElRef.current = el; setImgReady(true); };
    el.src = image.previewUrl;
  }, [image.previewUrl]);

  // Keep activeRegionId valid if undo/redo removes a region warp.
  useEffect(() => {
    if (activeRegionId && !(alignment.regionWarps || []).some((r) => r.id === activeRegionId)) {
      setActiveRegionId(null);
    }
  }, [alignment.regionWarps, activeRegionId]);

  const activeRegion = useMemo(
    () => (alignment.regionWarps || []).find((r) => r.id === activeRegionId) || null,
    [alignment.regionWarps, activeRegionId]
  );

  // --- Undo / Redo helpers --------------------------------------------------
  const pushUndo = useCallback((snapshot) => {
    setUndoStack((prev) => [...prev.slice(-39), cloneAlignment(snapshot)]);
    setRedoStack([]);
  }, []);

  const commitAlignment = useCallback((next, prevSnapshot = null) => {
    pushUndo(prevSnapshot || alignment);
    onChangeAlignment(next);
  }, [alignment, onChangeAlignment, pushUndo]);

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-39), cloneAlignment(alignment)]);
    onChangeAlignment(prev);
  }, [undoStack, alignment, onChangeAlignment]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-39), cloneAlignment(alignment)]);
    onChangeAlignment(next);
  }, [redoStack, alignment, onChangeAlignment]);

  // --- Zoom & Pan helpers ---------------------------------------------------
  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomAtPoint = useCallback((factor, sx = STAGE_W * 0.5, sy = STAGE_H * 0.5) => {
    setZoom((prevZoom) => {
      const maxZ = mode === 'globe' ? 5 : 24;
      const nextZoom = Math.max(1, Math.min(maxZ, prevZoom * factor));
      if (mode !== 'globe') {
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => {
          if (nextZoom <= 1.001) return { x: 0, y: 0 };
          return {
            x: (sx - STAGE_W * 0.5) * (1 - ratio) + prevPan.x * ratio,
            y: (sy - STAGE_H * 0.5) * (1 - ratio) + prevPan.y * ratio
          };
        });
      }
      return nextZoom;
    });
  }, [mode]);

  /** Smoothly zoom and center the stage on a normalized projection box. */
  const focusRegionBounds = useCallback((bounds) => {
    const base = buildImageProjection(alignment);
    const { offX, offY, drawW, drawH } = projectionViewport(base, STAGE_W, STAGE_H);
    const bx0 = offX + bounds.nx0 * drawW;
    const by0 = offY + bounds.ny0 * drawH;
    const bx1 = offX + bounds.nx1 * drawW;
    const by1 = offY + bounds.ny1 * drawH;
    const bw = Math.max(12, bx1 - bx0);
    const bh = Math.max(12, by1 - by0);
    const nextZoom = Math.max(1.3, Math.min(18, Math.min((STAGE_W * 0.78) / bw, (STAGE_H * 0.78) / bh)));
    const cx = (bx0 + bx1) * 0.5;
    const cy = (by0 + by1) * 0.5;
    setZoom(nextZoom);
    setPan({
      x: (STAGE_W * 0.5 - cx) * nextZoom,
      y: (STAGE_H * 0.5 - cy) * nextZoom
    });
  }, [alignment]);

  const exitRegionBox = useCallback(() => {
    setActiveRegionId(null);
    setSelectedPinId(null);
    setDrawingBox(null);
    resetView();
  }, [resetView]);

  const removeSelectedPin = useCallback(() => {
    if (!selectedPinId) return;
    if (activeRegion) {
      const nextWarps = (alignment.regionWarps || []).map((rw) => (
        rw.id === activeRegion.id
          ? { ...rw, pins: rw.pins.filter((p) => p.id !== selectedPinId) }
          : rw
      ));
      commitAlignment({ ...alignment, regionWarps: nextWarps });
    } else {
      commitAlignment({ ...alignment, pins: (alignment.pins || []).filter((p) => p.id !== selectedPinId) });
    }
    setSelectedPinId(null);
  }, [selectedPinId, activeRegion, alignment, commitAlignment]);

  // --- Standard keyboard shortcuts ------------------------------------------
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (drawingBox) { setDrawingBox(null); dragRef.current = null; e.preventDefault(); return; }
        if (activeRegionId) { exitRegionBox(); e.preventDefault(); return; }
        if (selectedPinId) { setSelectedPinId(null); e.preventDefault(); return; }
        if (mode === 'region') { setMode('distort'); e.preventDefault(); return; }
        return;
      }

      if (isTypingTarget(document.activeElement)) return;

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
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAtPoint(1.35);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtPoint(1 / 1.35);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        resetView();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedPinId) {
        e.preventDefault();
        removeSelectedPin();
        return;
      }
      if (!mod && !e.altKey) {
        if (e.key === '1') { setActiveRegionId(null); setMode('distort'); }
        else if (e.key === '2') { setMode('region'); }
        else if (e.key === '3') { setActiveRegionId(null); setMode('crop'); }
        else if (e.key === '4') { setActiveRegionId(null); setMode('globe'); resetView(); }
      }
    };

    const onKeyUp = (e) => {
      if (e.code === 'Space') setSpaceDown(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    drawingBox, activeRegionId, selectedPinId, mode,
    exitRegionBox, handleUndo, handleRedo, zoomAtPoint, resetView, removeSelectedPin
  ]);

  // Render ONLY the visible viewport directly from full-res image.rgba!
  // Cylindrical projections stay full 1:1 resolution even during drag; oval
  // projections use 0.5× while actively dragging and snap to 1:1 on release.
  const warpedViewportCanvas = useMemo(() => {
    if (mode === 'crop' || mode === 'globe') return null;
    const scale = isDragging && !CYLINDRICAL_PROJECTIONS.has(alignment.projection) ? 0.5 : 1;
    const { out, outW, outH } = renderWarpedViewport(image, alignment, STAGE_W, STAGE_H, zoom, pan, scale);
    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    c.getContext('2d').putImageData(new ImageData(out, outW, outH), 0, 0);
    return c;
  }, [mode, image, alignment, zoom, pan, isDragging]);

  // Equirectangular texture for 3D globe preview (only computed when in globe mode).
  const globeTex = useMemo(() => {
    if (mode !== 'globe') return null;
    const eqW = 960, eqH = 480;
    const rgba = warpImageToEquirectangular(image.rgba, image.width, image.height, alignment, eqW, eqH);
    return { rgba, w: eqW, h: eqH };
  }, [mode, image, alignment]);

  // Helper: convert viewport canvas pixel -> stage world coordinate (undoing zoom & pan).
  const screenToWorld = useCallback((sx, sy) => [
    (sx - (STAGE_W * 0.5 + pan.x)) / zoom + STAGE_W * 0.5,
    (sy - (STAGE_H * 0.5 + pan.y)) / zoom + STAGE_H * 0.5
  ], [zoom, pan]);

  // Render canvas whenever view, zoom/pan, alignment, or active region changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    ctx.fillStyle = '#101720';
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);

    if (mode === 'globe' && globeTex) {
      renderOrthographicGlobe(
        ctx, globeTex.rgba, globeTex.w, globeTex.h, coastlines,
        STAGE_W, STAGE_H, globeRot.lng, globeRot.lat, zoom
      );
      return;
    }

    // In 'distort' or 'region' mode, draw the viewport-direct full-res warped map
    // in screen space BEFORE applying the vector zoom/pan transform.
    if (mode !== 'crop' && warpedViewportCanvas) {
      ctx.save();
      ctx.globalAlpha = mapOpacity;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(warpedViewportCanvas, 0, 0, STAGE_W, STAGE_H);
      ctx.restore();
    }

    ctx.save();
    ctx.translate(STAGE_W * 0.5 + pan.x, STAGE_H * 0.5 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-STAGE_W * 0.5, -STAGE_H * 0.5);
    const invZoom = 1 / zoom;

    if (mode === 'crop' && imgReady && imgElRef.current) {
      const pad = 16;
      const scale = Math.min((STAGE_W - pad * 2) / image.width, (STAGE_H - pad * 2) / image.height);
      const dw = image.width * scale;
      const dh = image.height * scale;
      const ox = (STAGE_W - dw) * 0.5;
      const oy = (STAGE_H - dh) * 0.5;
      layoutRef.current = { kind: 'crop', ox, oy, dw, dh };

      ctx.save();
      ctx.globalAlpha = mapOpacity;
      ctx.imageSmoothingEnabled = zoom < 1.8;
      ctx.drawImage(imgElRef.current, ox, oy, dw, dh);
      ctx.restore();

      const c = alignment.crop;
      const rx = ox + c.x * dw;
      const ry = oy + c.y * dh;
      const rw = c.w * dw;
      const rh = c.h * dh;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(ox, oy, dw, Math.max(0, ry - oy));
      ctx.fillRect(ox, ry + rh, dw, Math.max(0, oy + dh - (ry + rh)));
      ctx.fillRect(ox, ry, Math.max(0, rx - ox), rh);
      ctx.fillRect(rx + rw, ry, Math.max(0, ox + dw - (rx + rw)), rh);

      const proj = buildImageProjection(alignment);
      const strokeCoasts = (stroke, lw) => {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw * invZoom;
        ctx.beginPath();
        for (const line of coastlines) {
          let prevU = null;
          for (let i = 0; i < line.length; i++) {
            const uv = proj.lngLatToImageUV(line[i][0], line[i][1]);
            if (!uv) { prevU = null; continue; }
            const px = ox + uv[0] * dw;
            const py = oy + uv[1] * dh;
            if (prevU === null || Math.abs(uv[0] - prevU) > c.w * 0.35) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
            prevU = uv[0];
          }
        }
        ctx.stroke();
      };
      strokeCoasts('rgba(10, 14, 22, 0.7)', 2.2);
      strokeCoasts('#38e8ff', 1.1);

      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 2 * invZoom;
      ctx.setLineDash([6 * invZoom, 4 * invZoom]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
      const corners = [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]];
      for (const [hx, hy] of corners) {
        ctx.fillStyle = '#ffb703';
        ctx.strokeStyle = '#111417';
        ctx.lineWidth = 1.5 * invZoom;
        ctx.beginPath();
        ctx.arc(hx, hy, 6 * invZoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    const ref = drawProjectionReference(ctx, alignment, coastlines, STAGE_W, STAGE_H, { showGraticule }, invZoom);
    layoutRef.current = { kind: 'distort', ...ref };
    const base = buildImageProjection(alignment);

    // Draw saved region boxes (subtle outline when not active)
    for (const rw of alignment.regionWarps || []) {
      if (rw.id === activeRegionId) continue;
      const rx = ref.offX + rw.bounds.nx0 * ref.drawW;
      const ry = ref.offY + rw.bounds.ny0 * ref.drawH;
      const rbw = (rw.bounds.nx1 - rw.bounds.nx0) * ref.drawW;
      const rbh = (rw.bounds.ny1 - rw.bounds.ny0) * ref.drawH;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 183, 3, 0.55)';
      ctx.lineWidth = 1.4 * invZoom;
      ctx.setLineDash([4 * invZoom, 4 * invZoom]);
      ctx.strokeRect(rx, ry, rbw, rbh);
      ctx.restore();
    }

    // Active region box: dim outside the box and draw gold active frame + localized pins!
    if (activeRegion) {
      const b = activeRegion.bounds;
      const rx = ref.offX + b.nx0 * ref.drawW;
      const ry = ref.offY + b.ny0 * ref.drawH;
      const rbw = (b.nx1 - b.nx0) * ref.drawW;
      const rbh = (b.ny1 - b.ny0) * ref.drawH;

      ctx.save();
      ctx.fillStyle = 'rgba(8, 12, 18, 0.56)';
      ctx.fillRect(0, 0, STAGE_W, Math.max(0, ry));
      ctx.fillRect(0, ry + rbh, STAGE_W, Math.max(0, STAGE_H - (ry + rbh)));
      ctx.fillRect(0, ry, Math.max(0, rx), rbh);
      ctx.fillRect(rx + rbw, ry, Math.max(0, STAGE_W - (rx + rbw)), rbh);

      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 2.2 * invZoom;
      ctx.setLineDash([7 * invZoom, 4 * invZoom]);
      ctx.strokeRect(rx, ry, rbw, rbh);
      ctx.setLineDash([]);

      for (const pin of activeRegion.pins || []) {
        const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
        if (!pt) continue;
        const isSelected = pin.id === selectedPinId;
        if (Math.hypot(pin.du, pin.dv) > 1e-4) {
          const vx = pt[0] - (pin.du / base.crop.w) * ref.drawW;
          const vy = pt[1] - (pin.dv / base.crop.h) * ref.drawH;
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.8 * invZoom;
          ctx.beginPath();
          ctx.moveTo(pt[0], pt[1]);
          ctx.lineTo(vx, vy);
          ctx.stroke();
        }
        ctx.fillStyle = isSelected ? '#ffffff' : '#ffb703';
        ctx.strokeStyle = isSelected ? '#ff5a5f' : '#111417';
        ctx.lineWidth = 2 * invZoom;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], (isSelected ? 7 : 5.5) * invZoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    } else if (mode === 'distort') {
      // Draw global TPS pins when not inside a specific region box
      for (const pin of alignment.pins || []) {
        const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
        if (!pt) continue;
        const baseUV = base.lngLatToImageUV(pin.targetLngLat[0], pin.targetLngLat[1]);
        const isSelected = pin.id === selectedPinId;
        ctx.save();
        if (baseUV) {
          const du = pin.sourceUV[0] - baseUV[0];
          const dv = pin.sourceUV[1] - baseUV[1];
          if (Math.hypot(du, dv) > 0.001) {
            const vx = pt[0] - (du / base.crop.w) * ref.drawW;
            const vy = pt[1] - (dv / base.crop.h) * ref.drawH;
            ctx.strokeStyle = '#ff5a5f';
            ctx.lineWidth = 1.6 * invZoom;
            ctx.beginPath();
            ctx.moveTo(pt[0], pt[1]);
            ctx.lineTo(vx, vy);
            ctx.stroke();
          }
        }
        ctx.fillStyle = isSelected ? '#ffb703' : '#ff5a5f';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * invZoom;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], (isSelected ? 7 : 5.5) * invZoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Rubber-band rectangle while dragging a new Region Box
    if (drawingBox) {
      const rx = ref.offX + Math.min(drawingBox.nx0, drawingBox.nx1) * ref.drawW;
      const ry = ref.offY + Math.min(drawingBox.ny0, drawingBox.ny1) * ref.drawH;
      const rbw = Math.abs(drawingBox.nx1 - drawingBox.nx0) * ref.drawW;
      const rbh = Math.abs(drawingBox.ny1 - drawingBox.ny0) * ref.drawH;
      ctx.save();
      ctx.fillStyle = 'rgba(255, 183, 3, 0.14)';
      ctx.fillRect(rx, ry, rbw, rbh);
      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 2 * invZoom;
      ctx.setLineDash([6 * invZoom, 4 * invZoom]);
      ctx.strokeRect(rx, ry, rbw, rbh);
      ctx.restore();
    }

    ctx.restore();
  }, [
    mode, image, alignment, coastlines, mapOpacity, showGraticule, selectedPinId,
    imgReady, globeTex, globeRot, zoom, pan, warpedViewportCanvas, activeRegion,
    activeRegionId, drawingBox
  ]);

  const canvasCoords = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * STAGE_W,
      ((e.clientY - rect.top) / rect.height) * STAGE_H
    ];
  };

  const onWheel = (e) => {
    e.preventDefault();
    const [sx, sy] = canvasCoords(e);
    const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
    zoomAtPoint(factor, sx, sy);
  };

  const onPointerDown = (e) => {
    const [sx, sy] = canvasCoords(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setIsDragging(true);

    // Middle-click, Alt+drag, or Space+drag pans at any point (non-globe).
    if (mode !== 'globe' && (e.button === 1 || e.altKey || spaceDown)) {
      dragRef.current = { kind: 'pan', startX: sx, startY: sy, startPan: { ...pan } };
      return;
    }

    if (mode === 'globe') {
      dragRef.current = { kind: 'globe', startX: sx, startY: sy, startRot: { ...globeRot } };
      return;
    }

    const [wx, wy] = screenToWorld(sx, sy);

    if (mode === 'crop' && layoutRef.current?.kind === 'crop') {
      const { ox, oy, dw, dh } = layoutRef.current;
      const c = alignment.crop;
      const rx = ox + c.x * dw, ry = oy + c.y * dh, rw = c.w * dw, rh = c.h * dh;
      const hitRadius = 14 / zoom;
      const handles = [
        { handle: 'tl', x: rx, y: ry },
        { handle: 'tr', x: rx + rw, y: ry },
        { handle: 'bl', x: rx, y: ry + rh },
        { handle: 'br', x: rx + rw, y: ry + rh }
      ];
      const hit = handles.find((h) => Math.hypot(wx - h.x, wy - h.y) <= hitRadius);
      if (hit) {
        dragRef.current = { kind: 'crop-handle', handle: hit.handle, startX: wx, startY: wy, startCrop: { ...c }, before: cloneAlignment(alignment) };
        return;
      }
      if (wx >= rx && wx <= rx + rw && wy >= ry && wy <= ry + rh) {
        dragRef.current = { kind: 'crop-move', startX: wx, startY: wy, startCrop: { ...c }, before: cloneAlignment(alignment) };
        return;
      }
      dragRef.current = { kind: 'pan', startX: sx, startY: sy, startPan: { ...pan } };
      return;
    }

    if (layoutRef.current?.kind !== 'distort') return;
    const ref = layoutRef.current;
    const hitRadius = 12 / zoom;

    // Inside an active Region Box: drag/add localized pins strictly inside the box!
    if (activeRegion) {
      for (const pin of activeRegion.pins || []) {
        const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
        if (pt && Math.hypot(wx - pt[0], wy - pt[1]) <= hitRadius) {
          setSelectedPinId(pin.id);
          dragRef.current = {
            kind: 'region-pin',
            regionId: activeRegion.id,
            pinId: pin.id,
            startX: wx,
            startY: wy,
            startDu: pin.du || 0,
            startDv: pin.dv || 0,
            before: cloneAlignment(alignment)
          };
          return;
        }
      }

      const nx = (wx - ref.offX) / ref.drawW;
      const ny = (wy - ref.offY) / ref.drawH;
      const b = activeRegion.bounds;
      if (nx > b.nx0 && nx < b.nx1 && ny > b.ny0 && ny < b.ny1) {
        const base = buildImageProjection(alignment);
        const clickUV = [base.crop.x + nx * base.crop.w, base.crop.y + ny * base.crop.h];
        const lngLat = base.imageUVToLngLat(clickUV[0], clickUV[1]);
        if (!lngLat) return;
        const newPin = {
          id: `rpin-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          targetLngLat: lngLat,
          du: 0,
          dv: 0
        };
        const before = cloneAlignment(alignment);
        const nextWarps = (alignment.regionWarps || []).map((rw) => (
          rw.id === activeRegion.id ? { ...rw, pins: [...rw.pins, newPin] } : rw
        ));
        onChangeAlignment({ ...alignment, regionWarps: nextWarps });
        setSelectedPinId(newPin.id);
        dragRef.current = {
          kind: 'region-pin',
          regionId: activeRegion.id,
          pinId: newPin.id,
          startX: wx,
          startY: wy,
          startDu: 0,
          startDv: 0,
          before
        };
      } else {
        // Dragging outside the active box pans cleanly so the user can inspect surroundings.
        dragRef.current = { kind: 'pan', startX: sx, startY: sy, startPan: { ...pan } };
      }
      return;
    }

    // Region Box selection mode (no active box yet): drag a rectangle to create one!
    if (mode === 'region') {
      const nx = Math.max(0, Math.min(1, (wx - ref.offX) / ref.drawW));
      const ny = Math.max(0, Math.min(1, (wy - ref.offY) / ref.drawH));
      // Clicking an existing saved region box re-opens & focuses it!
      const hitBox = (alignment.regionWarps || []).find((rw) => (
        nx >= rw.bounds.nx0 && nx <= rw.bounds.nx1 && ny >= rw.bounds.ny0 && ny <= rw.bounds.ny1
      ));
      dragRef.current = { kind: 'draw-box', startNx: nx, startNy: ny, startWx: wx, startWy: wy, hitBox };
      setDrawingBox({ nx0: nx, ny0: ny, nx1: nx, ny1: ny });
      return;
    }

    // Global Pin & Distort mode
    const pins = alignment.pins || [];
    for (const pin of pins) {
      const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
      if (pt && Math.hypot(wx - pt[0], wy - pt[1]) <= hitRadius) {
        setSelectedPinId(pin.id);
        dragRef.current = {
          kind: 'pin',
          pinId: pin.id,
          startX: wx,
          startY: wy,
          startSourceUV: [...pin.sourceUV],
          before: cloneAlignment(alignment)
        };
        return;
      }
    }

    const base = buildImageProjection(alignment);
    const nx = (wx - ref.offX) / ref.drawW;
    const ny = (wy - ref.offY) / ref.drawH;
    const clickUV = [base.crop.x + nx * base.crop.w, base.crop.y + ny * base.crop.h];
    const lngLat = base.imageUVToLngLat(clickUV[0], clickUV[1]);
    if (!lngLat) {
      dragRef.current = { kind: 'pan', startX: sx, startY: sy, startPan: { ...pan } };
      return;
    }
    const warped = buildWarpedProjection(alignment);
    const currentSrcUV = warped.lngLatToSourceUV(lngLat[0], lngLat[1]) || clickUV;
    const newPin = {
      id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: `${Math.round(lngLat[1])}°, ${Math.round(lngLat[0])}°`,
      targetLngLat: lngLat,
      sourceUV: currentSrcUV
    };
    const before = cloneAlignment(alignment);
    onChangeAlignment({ ...alignment, pins: [...pins, newPin] });
    setSelectedPinId(newPin.id);
    dragRef.current = {
      kind: 'pin',
      pinId: newPin.id,
      startX: wx,
      startY: wy,
      startSourceUV: [...currentSrcUV],
      before
    };
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const [sx, sy] = canvasCoords(e);

    if (drag.kind === 'pan') {
      setPan({ x: drag.startPan.x + (sx - drag.startX), y: drag.startPan.y + (sy - drag.startY) });
      return;
    }

    if (drag.kind === 'globe') {
      const dx = sx - drag.startX;
      const dy = sy - drag.startY;
      setGlobeRot({
        lng: wrapLng(drag.startRot.lng - (dx * 0.45) / zoom),
        lat: Math.max(-85, Math.min(85, drag.startRot.lat + (dy * 0.35) / zoom))
      });
      return;
    }

    const [wx, wy] = screenToWorld(sx, sy);

    if (drag.kind === 'draw-box' && layoutRef.current?.kind === 'distort') {
      const ref = layoutRef.current;
      const nx = Math.max(0, Math.min(1, (wx - ref.offX) / ref.drawW));
      const ny = Math.max(0, Math.min(1, (wy - ref.offY) / ref.drawH));
      setDrawingBox({ nx0: drag.startNx, ny0: drag.startNy, nx1: nx, ny1: ny });
      return;
    }

    if (drag.kind === 'crop-move' || drag.kind === 'crop-handle') {
      const { dw, dh } = layoutRef.current;
      const du = (wx - drag.startX) / dw;
      const dv = (wy - drag.startY) / dh;
      const sc = drag.startCrop;
      let next = { ...sc };
      if (drag.kind === 'crop-move') {
        next.x = Math.max(-0.25, Math.min(0.9, sc.x + du));
        next.y = Math.max(-0.25, Math.min(0.9, sc.y + dv));
      } else {
        if (drag.handle.includes('l')) { next.x = sc.x + du; next.w = Math.max(0.12, sc.w - du); }
        if (drag.handle.includes('r')) { next.w = Math.max(0.12, sc.w + du); }
        if (drag.handle.includes('t')) { next.y = sc.y + dv; next.h = Math.max(0.12, sc.h - dv); }
        if (drag.handle.includes('b')) { next.h = Math.max(0.12, sc.h + dv); }
      }
      drag.dirty = true;
      onChangeAlignment({ ...alignment, crop: next });
      return;
    }

    if (drag.kind === 'region-pin') {
      const ref = layoutRef.current;
      const base = buildImageProjection(alignment);
      const du = ((wx - drag.startX) / ref.drawW) * base.crop.w;
      const dv = ((wy - drag.startY) / ref.drawH) * base.crop.h;
      drag.dirty = true;
      const nextWarps = (alignment.regionWarps || []).map((rw) => (
        rw.id === drag.regionId
          ? {
            ...rw,
            pins: rw.pins.map((p) => (
              p.id === drag.pinId ? { ...p, du: drag.startDu - du, dv: drag.startDv - dv } : p
            ))
          }
          : rw
      ));
      onChangeAlignment({ ...alignment, regionWarps: nextWarps });
      return;
    }

    if (drag.kind === 'pin') {
      const ref = layoutRef.current;
      const base = buildImageProjection(alignment);
      const du = ((wx - drag.startX) / ref.drawW) * base.crop.w;
      const dv = ((wy - drag.startY) / ref.drawH) * base.crop.h;
      drag.dirty = true;
      const nextPins = (alignment.pins || []).map((p) => (
        p.id === drag.pinId
          ? { ...p, sourceUV: [drag.startSourceUV[0] - du, drag.startSourceUV[1] - dv] }
          : p
      ));
      onChangeAlignment({ ...alignment, pins: nextPins });
    }
  };

  const onPointerUp = (e) => {
    setIsDragging(false);
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.kind === 'draw-box') {
      const [sx, sy] = canvasCoords(e);
      const [wx, wy] = screenToWorld(sx, sy);
      const moved = Math.hypot(wx - drag.startWx, wy - drag.startWy);
      const box = drawingBox;
      setDrawingBox(null);

      // Click inside an existing saved region box re-enters it!
      if (moved < 8 && drag.hitBox) {
        setActiveRegionId(drag.hitBox.id);
        focusRegionBounds(drag.hitBox.bounds);
        return;
      }
      if (!box) return;
      const nx0 = Math.min(box.nx0, box.nx1);
      const nx1 = Math.max(box.nx0, box.nx1);
      const ny0 = Math.min(box.ny0, box.ny1);
      const ny1 = Math.max(box.ny0, box.ny1);
      if (nx1 - nx0 < 0.03 || ny1 - ny0 < 0.03) return;

      const bounds = { nx0, ny0, nx1, ny1 };
      const pins = createRegionBoxPins(alignment, bounds, 3, 3);
      if (!pins.length) return;
      const idx = (alignment.regionWarps || []).length + 1;
      const newRegion = {
        id: `region-${Date.now().toString(36)}`,
        label: `Region ${idx}`,
        bounds,
        pins
      };
      commitAlignment({ ...alignment, regionWarps: [...(alignment.regionWarps || []), newRegion] });
      setActiveRegionId(newRegion.id);
      setSelectedPinId(null);
      focusRegionBounds(bounds);
      return;
    }

    if (drag.before && (drag.dirty || drag.kind === 'pin' || drag.kind === 'region-pin')) {
      pushUndo(drag.before);
    }
  };

  const applyCandidate = useCallback((cand) => {
    commitAlignment({
      projection: cand.projection,
      centralMeridian: cand.centralMeridian,
      minLat: cand.minLat,
      maxLat: cand.maxLat,
      crop: { ...cand.crop },
      rotationDeg: 0,
      pins: [],
      regionWarps: [],
      warpStiffness: alignment.warpStiffness ?? 0.0005
    });
    setActiveRegionId(null);
    setSelectedPinId(null);
    resetView();
  }, [alignment.warpStiffness, commitAlignment, resetView]);

  const dropWarpGrid = () => {
    const pins = createWarpMeshPins(alignment, 5, 3);
    commitAlignment({ ...alignment, pins });
    setActiveRegionId(null);
    setSelectedPinId(null);
    setAutoDistortStatus('');
    setMode('distort');
  };

  const clearPins = () => {
    commitAlignment({ ...alignment, pins: [] });
    setSelectedPinId(null);
    setAutoDistortStatus('');
  };

  const handleAutoDistortGlobal = useCallback(() => {
    if (!image || !earthMask || autoDistortBusy) return;
    setAutoDistortBusy(true);
    setAutoDistortStatus('Auto-distorting map to selected borders…');
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          const res = autoDistortToBorders(image, alignment, earthMask, {
            oceanColor: detection?.best?.oceanColor || null
          });
          if (res.improved && res.pins.length >= 3) {
            commitAlignment({
              ...alignment,
              pins: res.pins,
              warpStiffness: res.warpStiffness
            });
            setActiveRegionId(null);
            setSelectedPinId(null);
            setMode('distort');
            setAutoDistortStatus(
              `Auto-distorted to borders: ${Math.round(res.beforeScore * 100)}% → ${Math.round(res.afterScore * 100)}% fit (${res.pinCount} pins · ${res.elapsedMs} ms)`
            );
          } else {
            setAutoDistortStatus(
              `Already closely aligned (${Math.round(res.beforeScore * 100)}% fit) — no extra global warp needed.`
            );
          }
        } catch (err) {
          setAutoDistortStatus(`Auto-distort failed: ${err.message}`);
        } finally {
          setAutoDistortBusy(false);
        }
      }, 16);
    });
  }, [image, earthMask, autoDistortBusy, alignment, detection, commitAlignment]);

  const handleAutoDistortRegion = useCallback((regionId) => {
    if (!image || !earthMask || !regionId || autoDistortBusy) return;
    const targetRegion = (alignment.regionWarps || []).find((r) => r.id === regionId);
    if (!targetRegion) return;
    setAutoDistortBusy(true);
    setAutoDistortStatus(`Auto-distorting ${targetRegion.label}…`);
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          const res = autoDistortRegionBox(image, alignment, earthMask, regionId, {
            oceanColor: detection?.best?.oceanColor || null
          });
          if (res.improved && res.pins.length > 0) {
            const nextWarps = (alignment.regionWarps || []).map((rw) => (
              rw.id === regionId ? { ...rw, pins: res.pins } : rw
            ));
            commitAlignment({ ...alignment, regionWarps: nextWarps });
            setSelectedPinId(null);
            setAutoDistortStatus(
              `Auto-distorted ${targetRegion.label}: ${Math.round(res.beforeScore * 100)}% → ${Math.round(res.afterScore * 100)}% fit (${res.pinCount} pins · ${res.elapsedMs} ms)`
            );
          } else {
            setAutoDistortStatus(
              `${targetRegion.label} is already closely aligned (${Math.round(res.beforeScore * 100)}% fit).`
            );
          }
        } catch (err) {
          setAutoDistortStatus(`Region auto-distort failed: ${err.message}`);
        } finally {
          setAutoDistortBusy(false);
        }
      }, 16);
    });
  }, [image, earthMask, autoDistortBusy, alignment, detection, commitAlignment]);

  const removeRegionWarp = (id) => {
    commitAlignment({ ...alignment, regionWarps: (alignment.regionWarps || []).filter((r) => r.id !== id) });
    if (activeRegionId === id) exitRegionBox();
  };

  const spec = ALTERA_PROJECTIONS[alignment.projection] || ALTERA_PROJECTIONS.robinson;
  const matchPct = detection?.best ? Math.round(detection.best.confidence * 100) : null;
  const cursorClass = spaceDown || mode === 'globe' ? 'grab' : mode === 'crop' ? 'move' : 'crosshair';

  return (
    <div className="altera-stage-layout">
      <div className="altera-canvas-col">
        <div className="altera-canvas-bar">
          <div className="btn-group" role="tablist" aria-label="Alignment mode">
            <button
              className={`btn ${mode === 'distort' && !activeRegion ? 'active' : ''}`}
              onClick={() => { setActiveRegionId(null); setMode('distort'); }}
              title="Global rubber-sheet pins (1)"
            >
              Pin &amp; Distort
            </button>
            <button
              className={`btn ${mode === 'region' || !!activeRegion ? 'active' : ''}`}
              onClick={() => setMode('region')}
              title="Drag a box to distort locally inside one region (2 · Esc to exit)"
            >
              Region Box
            </button>
            <button
              className={`btn ${mode === 'crop' ? 'active' : ''}`}
              onClick={() => { setActiveRegionId(null); setMode('crop'); }}
              title="Adjust map crop rectangle (3)"
            >
              Crop &amp; Frame
            </button>
            <button
              className={`btn ${mode === 'globe' ? 'active' : ''}`}
              onClick={() => { setActiveRegionId(null); setMode('globe'); resetView(); }}
              title="Check fit on a 3D sphere (4)"
            >
              3D Globe Check
            </button>
          </div>

          {earthMask && (
            <button
              className="btn primary"
              disabled={autoDistortBusy}
              onClick={activeRegion ? () => handleAutoDistortRegion(activeRegion.id) : handleAutoDistortGlobal}
              title={
                activeRegion
                  ? `Automatically distort coastlines inside ${activeRegion.label} to the selected borders`
                  : 'Automatically distort the imported map onto the selected Earth borders'
              }
            >
              {autoDistortBusy
                ? 'Auto-distorting…'
                : activeRegion
                  ? `Auto-distort ${activeRegion.label}`
                  : 'Auto-distort to borders'}
            </button>
          )}

          <label className="altera-inline-slider">
            <span>Opacity</span>
            <input type="range" min={0.15} max={1} step={0.05} value={mapOpacity}
              onChange={(e) => setMapOpacity(Number(e.target.value))} />
          </label>

          <label className="check altera-inline-check">
            <input type="checkbox" checked={showGraticule} onChange={(e) => setShowGraticule(e.target.checked)} />
            Grid
          </label>

          <div className="btn-group" aria-label="Undo, redo and zoom">
            <button className="btn" disabled={!undoStack.length} onClick={handleUndo} title="Undo (Ctrl+Z)">↶</button>
            <button className="btn" disabled={!redoStack.length} onClick={handleRedo} title="Redo (Ctrl+Y)">↷</button>
            <button className="btn" onClick={() => zoomAtPoint(1.35)} title="Zoom in (+)">＋</button>
            <button className="btn" onClick={() => zoomAtPoint(1 / 1.35)} title="Zoom out (−)">−</button>
            <button className="btn" onClick={resetView} title="Reset zoom (0)">
              {zoom > 1.02 ? `${Math.round(zoom * 100)}%` : '⟲'}
            </button>
          </div>
        </div>

        <div className="altera-canvas-frame">
          <canvas
            ref={canvasRef}
            width={STAGE_W}
            height={STAGE_H}
            className={`altera-canvas ${cursorClass}`}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
          {activeRegion && (
            <div className="altera-region-banner" role="status">
              <span><strong>{activeRegion.label}</strong> · Drag gold pins or auto-distort inside box only</span>
              <div className="altera-btn-row">
                {earthMask && (
                  <button
                    className="btn primary"
                    disabled={autoDistortBusy}
                    onClick={() => handleAutoDistortRegion(activeRegion.id)}
                    title="Automatically warp coastlines inside this box to Earth's selected borders"
                  >
                    {autoDistortBusy ? 'Auto-distorting…' : 'Auto-distort box'}
                  </button>
                )}
                <button className="btn" onClick={exitRegionBox} title="Exit region box (Esc)">Exit box (Esc)</button>
              </div>
            </div>
          )}
        </div>

        <p className="dim small altera-canvas-hint">
          {autoDistortStatus || (activeRegion
            ? 'Distorting strictly inside the selected region box (outside borders stay untouched). Scroll to zoom, Space+drag to pan, Delete to remove a pin, Esc to exit box.'
            : mode === 'region'
              ? 'Drag a rectangle over any region (e.g. Europe or East Asia) to zoom in and distort borders strictly inside that box. Press Esc to exit.'
              : mode === 'distort'
                ? 'Cyan lines show Earth coastlines. Click Auto-distort to borders or click the map to drop rubber-sheet pins. Scroll to zoom, Space+drag to pan, Ctrl+Z / Ctrl+Y undo/redo.'
                : mode === 'crop'
                  ? 'Drag the yellow corner handles or frame interior to isolate the global map inside a larger image. Scroll to zoom, Space+drag to pan.'
                  : 'Drag to spin the 3D globe preview and scroll or press +/− to zoom in on coastlines and seams.')}
        </p>
      </div>

      <aside className="altera-side-panel">
        {detection?.best && (
          <div className="panel-section altera-detect-card">
            <div className="altera-detect-head">
              <span className="cu-label">Auto-detected</span>
              <span className="altera-badge">{matchPct}% match</span>
            </div>
            <strong>{detection.best.label} · {detection.best.centralMeridian}°E</strong>
            <div className="dim small">
              Lat {detection.best.minLat}° to {detection.best.maxLat}° · {detection.elapsedMs} ms
            </div>
            {detection.candidates?.length > 1 && (
              <div className="altera-alt-candidates">
                <span className="dim small">Runner-ups:</span>
                <div className="altera-chip-row">
                  {detection.candidates.slice(0, 4).map((c) => (
                    <button
                      key={c.projection}
                      className={`btn altera-chip ${alignment.projection === c.projection ? 'active' : ''}`}
                      onClick={() => applyCandidate(c)}
                      title={`Switch to ${c.label} (${Math.round(c.confidence * 100)}% fit)`}
                    >
                      {c.label} ({Math.round(c.confidence * 100)}%)
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="panel-section">
          <h3>Projection &amp; framing</h3>
          <label className="control-label">
            Map projection
            <SearchableSelect
              aria-label="Map projection"
              searchPlaceholder="Search projections…"
              value={alignment.projection}
              onChange={(e) => {
                const nextSpec = ALTERA_PROJECTIONS[e.target.value];
                commitAlignment({
                  ...alignment,
                  projection: e.target.value,
                  minLat: Math.max(nextSpec.minLatLimit, alignment.minLat),
                  maxLat: Math.min(nextSpec.maxLatLimit, alignment.maxLat)
                });
              }}
            >
              {ALTERA_PROJECTION_IDS.map((id) => (
                <option key={id} value={id}>{ALTERA_PROJECTIONS[id].label} ({ALTERA_PROJECTIONS[id].family})</option>
              ))}
            </SearchableSelect>
          </label>

          <label className="control-label">
            Central meridian ({alignment.centralMeridian}°)
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={alignment.centralMeridian}
              onChange={(e) => onChangeAlignment({ ...alignment, centralMeridian: Number(e.target.value) })}
            />
          </label>
          <div className="altera-chip-row">
            {[[0, '0° Greenwich'], [11, '11°E Bering'], [150, '150°E Pacific'], [-95, '95°W Americas']].map(([mer, lbl]) => (
              <button
                key={mer}
                className={`btn altera-chip ${Math.abs(alignment.centralMeridian - mer) < 1 ? 'active' : ''}`}
                onClick={() => commitAlignment({ ...alignment, centralMeridian: mer })}
              >{lbl}</button>
            ))}
          </div>

          <div className="altera-two-col">
            <label className="control-label">
              South lat ({alignment.minLat}°)
              <input
                type="range"
                min={spec.minLatLimit}
                max={-30}
                step={1}
                value={alignment.minLat}
                onChange={(e) => onChangeAlignment({ ...alignment, minLat: Number(e.target.value) })}
              />
            </label>
            <label className="control-label">
              North lat ({alignment.maxLat}°)
              <input
                type="range"
                min={50}
                max={spec.maxLatLimit}
                step={1}
                value={alignment.maxLat}
                onChange={(e) => onChangeAlignment({ ...alignment, maxLat: Number(e.target.value) })}
              />
            </label>
          </div>

          <label className="control-label">
            Tilt / rotation ({alignment.rotationDeg || 0}°)
            <input
              type="range"
              min={-15}
              max={15}
              step={0.25}
              value={alignment.rotationDeg || 0}
              onChange={(e) => onChangeAlignment({ ...alignment, rotationDeg: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="panel-section">
          <h3>Distortion &amp; region boxes</h3>
          <p className="dim small">
            Auto-distort warps the imported map smoothly onto the selected projection&apos;s Earth borders. You can also fine-tune pins or use <strong>Region Box</strong> (key <code>2</code>).
          </p>
          <div className="altera-btn-row">
            {earthMask && (
              <button
                className="btn primary"
                disabled={autoDistortBusy}
                onClick={activeRegion ? () => handleAutoDistortRegion(activeRegion.id) : handleAutoDistortGlobal}
                title={
                  activeRegion
                    ? `Automatically warp coastlines inside ${activeRegion.label} to Earth's borders`
                    : 'Automatically fit rubber-sheet pins to align the imported map onto the selected Earth borders'
                }
              >
                {autoDistortBusy
                  ? 'Auto-distorting…'
                  : activeRegion
                    ? `Auto-distort ${activeRegion.label}`
                    : 'Auto-distort to borders'}
              </button>
            )}
            <button className="btn" onClick={() => setMode('region')}>＋ Draw region box</button>
            <button className="btn" onClick={dropWarpGrid}>Drop 5×3 mesh</button>
            {selectedPinId && <button className="btn" onClick={removeSelectedPin}>Delete pin</button>}
            {(alignment.pins || []).length > 0 && <button className="btn" onClick={clearPins}>Clear pins</button>}
          </div>
          {autoDistortStatus && (
            <div className="dim small" role="status" aria-live="polite" style={{ marginTop: 6 }}>
              {autoDistortStatus}
            </div>
          )}

          {(alignment.regionWarps || []).length > 0 && (
            <div className="altera-region-list">
              {(alignment.regionWarps || []).map((rw) => (
                <div key={rw.id} className={`altera-polity-row ${rw.id === activeRegionId ? 'active' : ''}`}>
                  <button
                    className="altera-region-pick"
                    onClick={() => {
                      setMode('region');
                      setActiveRegionId(rw.id);
                      focusRegionBounds(rw.bounds);
                    }}
                  >
                    <strong>{rw.label}</strong>
                    <span className="dim small"> · {rw.pins.length} pins</span>
                  </button>
                  <button className="icon-btn" onClick={() => removeRegionWarp(rw.id)} title="Remove region warp" aria-label={`Remove ${rw.label}`}>✕</button>
                </div>
              ))}
            </div>
          )}

          <label className="control-label">
            Warp smoothness
            <input
              type="range"
              min={0.00005}
              max={0.005}
              step={0.00005}
              value={alignment.warpStiffness ?? 0.0005}
              onChange={(e) => onChangeAlignment({ ...alignment, warpStiffness: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="altera-actions-footer">
          <button className="btn" onClick={onBack}>← Change map</button>
          <button className="btn primary" onClick={onProceed}>Detect polities →</button>
        </div>
      </aside>
    </div>
  );
}
