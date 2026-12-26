import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALTERA_PROJECTIONS,
  ALTERA_PROJECTION_IDS,
  buildImageProjection,
  wrapLng
} from './projections.js';
import { buildWarpedProjection, createWarpMeshPins, warpImageToEquirectangular } from './warp.js';

// ---------------------------------------------------------------------------
// Interactive Alignment & Distortion Stage.
//
// Lets the user inspect and refine how their uploaded map reverse-engineers
// onto Earth under ANY global projection or 3D globe preview:
//   - "Distort / Pins" mode: displays the warped uploaded map rendered into
//     the selected projection with Earth's exact coastlines overlaid. Clicking
//     adds a Thin-Plate Spline control pin; dragging any pin smoothly warps
//     the map underneath until borders and coastlines line up pixel-for-pixel.
//   - "Crop Frame" mode: displays the original uploaded image with a draggable
//     bounding box and projected sphere frame (ideal for maps embedded inside
//     larger infographics or posters).
//   - "3D Globe Check" mode: projects the warped map onto an orthographic
//     interactive 3D sphere with Earth's coastlines drawn right on top so the
//     user can spin the globe and check polar & antimeridian alignment.
// ---------------------------------------------------------------------------

const STAGE_W = 840;
const STAGE_H = 440;
const REMAP_W = 480;
const REMAP_H = 252;

/** Render the warped uploaded image into the target projection's viewport. */
function renderWarpedProjectionBuffer(image, alignment, outW, outH) {
  const warped = buildWarpedProjection(alignment);
  const { base } = warped;
  const src = image.rgba;
  const srcW = image.width;
  const srcH = image.height;
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  // Fit the projection extent centered inside (outW × outH) with small padding.
  const pad = 14;
  const availW = outW - pad * 2;
  const availH = outH - pad * 2;
  const scale = Math.min(availW / base.extent.width, availH / base.extent.height);
  const drawW = base.extent.width * scale;
  const drawH = base.extent.height * scale;
  const offX = (outW - drawW) * 0.5;
  const offY = (outH - drawH) * 0.5;

  const out = new Uint8ClampedArray(outW * outH * 4);
  const raw = base.spec.make().scale(1).translate([0, 0]).rotate([0, 0]);
  const { minX, minY, width: extW, height: extH, minLat, maxLat } = base.extent;

  for (let py = 0; py < outH; py++) {
    const ny = (py - offY) / drawH;
    if (ny < 0 || ny > 1) continue;
    const ry = minY + ny * extH;
    const rowOff = py * outW;

    for (let px = 0; px < outW; px++) {
      const nx = (px - offX) / drawW;
      if (nx < 0 || nx > 1) continue;
      const rx = minX + nx * extW;
      const inv = raw.invert?.([rx, ry]);
      if (!inv || !Number.isFinite(inv[0]) || !Number.isFinite(inv[1])) continue;
      const [dLng, lat] = inv;
      if (dLng < -180 || dLng > 180 || lat < minLat || lat > maxLat) continue;
      // Reject points outside oval/circular flanks.
      const chk = raw([dLng, lat]);
      if (!chk || Math.hypot(chk[0] - rx, chk[1] - ry) > extW * 0.014) continue;

      const lng = wrapLng(dLng + base.centralMeridian);
      const uv = warped.lngLatToSourceUV(lng, lat);
      if (!uv) continue;
      const sx = Math.round(uv[0] * maxX);
      const sy = Math.round(uv[1] * maxY);
      if (sx < 0 || sx > maxX || sy < 0 || sy > maxY) continue;
      const sOff = (sy * srcW + sx) * 4;
      const dOff = (rowOff + px) * 4;
      out[dOff] = src[sOff];
      out[dOff + 1] = src[sOff + 1];
      out[dOff + 2] = src[sOff + 2];
      out[dOff + 3] = src[sOff + 3];
    }
  }

  return { out, offX, offY, drawW, drawH };
}

/** Draw Earth's reference coastlines + optional graticule in the target projection. */
function drawProjectionReference(ctx, alignment, coastlines, outW, outH, options) {
  const base = buildImageProjection(alignment);
  const pad = 14;
  const availW = outW - pad * 2;
  const availH = outH - pad * 2;
  const scale = Math.min(availW / base.extent.width, availH / base.extent.height);
  const drawW = base.extent.width * scale;
  const drawH = base.extent.height * scale;
  const offX = (outW - drawW) * 0.5;
  const offY = (outH - drawH) * 0.5;

  const projectPt = (lng, lat) => {
    const nm = base.lngLatToNormalizedMap(lng, lat);
    if (!nm) return null;
    return [offX + nm[0] * drawW, offY + nm[1] * drawH];
  };

  // Projection frame outline
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  const ring = base.sphereOutlineUV(64);
  // Convert UV outline back to normalized map space via base crop inverse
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

  // Graticule lines every 30°
  if (options.showGraticule) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 0.8;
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

  // Earth reference coastlines (high-contrast double stroke: dark halo + vivid cyan/coral)
  const drawCoasts = (stroke, width) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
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

  drawCoasts('rgba(10, 14, 22, 0.72)', 2.4);
  drawCoasts('#38e8ff', 1.15);
  ctx.restore();

  return { offX, offY, drawW, drawH, projectPt };
}

/** Orthographic 3D globe preview rendered directly onto 2D canvas (works even without WebGL!). */
function renderOrthographicGlobe(ctx, eqRgba, eqW, eqH, coastlines, outW, outH, rotLng, rotLat) {
  const R = Math.min(outW, outH) * 0.43;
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

      // Subtle limb shading so it reads immediately as a 3D sphere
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

  // Globe rim + Earth reference coastlines on the visible hemisphere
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
  onBack,
  onProceed
}) {
  const canvasRef = useRef(null);
  const [mode, setMode] = useState('distort'); // 'distort' | 'crop' | 'globe'
  const [mapOpacity, setMapOpacity] = useState(0.88);
  const [showGraticule, setShowGraticule] = useState(true);
  const [selectedPinId, setSelectedPinId] = useState(null);
  const [globeRot, setGlobeRot] = useState({ lng: 10, lat: 20 });
  const dragRef = useRef(null);
  const layoutRef = useRef(null);

  // Build cached offscreen original image element for Crop mode.
  const imgElRef = useRef(null);
  const [imgReady, setImgReady] = useState(false);
  useEffect(() => {
    setImgReady(false);
    const el = new Image();
    el.onload = () => { imgElRef.current = el; setImgReady(true); };
    el.src = image.previewUrl;
  }, [image.previewUrl]);

  // Equirectangular texture for 3D globe preview (only computed when in globe mode).
  const globeTex = useMemo(() => {
    if (mode !== 'globe') return null;
    const eqW = 540, eqH = 270;
    const rgba = warpImageToEquirectangular(image.rgba, image.width, image.height, alignment, eqW, eqH);
    return { rgba, w: eqW, h: eqH };
  }, [mode, image, alignment]);

  // Render canvas whenever state changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);

    if (mode === 'globe' && globeTex) {
      renderOrthographicGlobe(ctx, globeTex.rgba, globeTex.w, globeTex.h, coastlines, STAGE_W, STAGE_H, globeRot.lng, globeRot.lat);
      return;
    }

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
      ctx.drawImage(imgElRef.current, ox, oy, dw, dh);
      ctx.restore();

      // Dim outside crop rectangle
      const c = alignment.crop;
      const rx = ox + c.x * dw;
      const ry = oy + c.y * dh;
      const rw = c.w * dw;
      const rh = c.h * dh;

      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(ox, oy, dw, Math.max(0, ry - oy));
      ctx.fillRect(ox, ry + rh, dw, Math.max(0, oy + dh - (ry + rh)));
      ctx.fillRect(ox, ry, Math.max(0, rx - ox), rh);
      ctx.fillRect(rx + rw, ry, Math.max(0, ox + dw - (rx + rw)), rh);

      // Draw Earth reference coastlines inside the current crop & projection
      const proj = buildImageProjection(alignment);
      ctx.strokeStyle = 'rgba(10, 14, 22, 0.7)';
      ctx.lineWidth = 2.2;
      const strokeCoasts = () => {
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
      strokeCoasts();
      ctx.strokeStyle = '#38e8ff';
      ctx.lineWidth = 1.1;
      strokeCoasts();

      // Crop box border + 4 corner handles
      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
      const corners = [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]];
      for (const [hx, hy] of corners) {
        ctx.fillStyle = '#ffb703';
        ctx.strokeStyle = '#111417';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // Default 'distort' mode: render warped uploaded map into target projection + Earth coastlines + pins
    const { out, offX, offY, drawW, drawH } = renderWarpedProjectionBuffer(image, alignment, REMAP_W, REMAP_H);
    const tmp = document.createElement('canvas');
    tmp.width = REMAP_W;
    tmp.height = REMAP_H;
    tmp.getContext('2d').putImageData(new ImageData(out, REMAP_W, REMAP_H), 0, 0);

    ctx.save();
    ctx.globalAlpha = mapOpacity;
    ctx.drawImage(tmp, 0, 0, STAGE_W, STAGE_H);
    ctx.restore();

    const ref = drawProjectionReference(ctx, alignment, coastlines, STAGE_W, STAGE_H, { showGraticule });
    layoutRef.current = { kind: 'distort', ...ref, remapScaleX: STAGE_W / REMAP_W, remapScaleY: STAGE_H / REMAP_H, offX, offY, drawW, drawH };

    // Draw Thin-Plate Spline control pins
    const base = buildImageProjection(alignment);
    const pins = alignment.pins || [];
    for (const pin of pins) {
      const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
      if (!pt) continue;
      const baseUV = base.lngLatToImageUV(pin.targetLngLat[0], pin.targetLngLat[1]);
      const isSelected = pin.id === selectedPinId;
      ctx.save();
      if (baseUV) {
        const du = pin.sourceUV[0] - baseUV[0];
        const dv = pin.sourceUV[1] - baseUV[1];
        if (Math.hypot(du, dv) > 0.001) {
          // Visual displacement arrow showing pull applied at this anchor
          const vx = pt[0] - (du / base.crop.w) * ref.drawW;
          const vy = pt[1] - (dv / base.crop.h) * ref.drawH;
          ctx.strokeStyle = '#ff5a5f';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(pt[0], pt[1]);
          ctx.lineTo(vx, vy);
          ctx.stroke();
        }
      }
      ctx.fillStyle = isSelected ? '#ffb703' : '#ff5a5f';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], isSelected ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }, [mode, image, alignment, coastlines, mapOpacity, showGraticule, selectedPinId, imgReady, globeTex, globeRot]);

  const canvasCoords = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * STAGE_W,
      ((e.clientY - rect.top) / rect.height) * STAGE_H
    ];
  };

  const onPointerDown = (e) => {
    const [cx, cy] = canvasCoords(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);

    if (mode === 'globe') {
      dragRef.current = { kind: 'globe', startX: cx, startY: cy, startRot: { ...globeRot } };
      return;
    }

    if (mode === 'crop' && layoutRef.current?.kind === 'crop') {
      const { ox, oy, dw, dh } = layoutRef.current;
      const c = alignment.crop;
      const rx = ox + c.x * dw, ry = oy + c.y * dh, rw = c.w * dw, rh = c.h * dh;
      const handles = [
        { handle: 'tl', x: rx, y: ry },
        { handle: 'tr', x: rx + rw, y: ry },
        { handle: 'bl', x: rx, y: ry + rh },
        { handle: 'br', x: rx + rw, y: ry + rh }
      ];
      const hit = handles.find((h) => Math.hypot(cx - h.x, cy - h.y) <= 14);
      if (hit) {
        dragRef.current = { kind: 'crop-handle', handle: hit.handle, startX: cx, startY: cy, startCrop: { ...c } };
        return;
      }
      if (cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh) {
        dragRef.current = { kind: 'crop-move', startX: cx, startY: cy, startCrop: { ...c } };
      }
      return;
    }

    if (mode === 'distort' && layoutRef.current?.kind === 'distort') {
      const ref = layoutRef.current;
      const pins = alignment.pins || [];
      // Check if clicking an existing pin
      for (const pin of pins) {
        const pt = ref.projectPt(pin.targetLngLat[0], pin.targetLngLat[1]);
        if (pt && Math.hypot(cx - pt[0], cy - pt[1]) <= 12) {
          setSelectedPinId(pin.id);
          dragRef.current = {
            kind: 'pin',
            pinId: pin.id,
            startX: cx,
            startY: cy,
            startSourceUV: [...pin.sourceUV]
          };
          return;
        }
      }
      // Otherwise add a brand-new control pin right where the user clicked and start dragging it!
      const base = buildImageProjection(alignment);
      const nx = (cx - ref.offX) / ref.drawW;
      const ny = (cy - ref.offY) / ref.drawH;
      const clickUV = [base.crop.x + nx * base.crop.w, base.crop.y + ny * base.crop.h];
      const lngLat = base.imageUVToLngLat(clickUV[0], clickUV[1]);
      if (!lngLat) return;
      const warped = buildWarpedProjection(alignment);
      const currentSrcUV = warped.lngLatToSourceUV(lngLat[0], lngLat[1]) || clickUV;
      const newPin = {
        id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${Math.round(lngLat[1])}°, ${Math.round(lngLat[0])}°`,
        targetLngLat: lngLat,
        sourceUV: currentSrcUV
      };
      const nextPins = [...pins, newPin];
      onChangeAlignment({ ...alignment, pins: nextPins });
      setSelectedPinId(newPin.id);
      dragRef.current = {
        kind: 'pin',
        pinId: newPin.id,
        startX: cx,
        startY: cy,
        startSourceUV: [...currentSrcUV]
      };
    }
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const [cx, cy] = canvasCoords(e);

    if (drag.kind === 'globe') {
      const dx = cx - drag.startX;
      const dy = cy - drag.startY;
      setGlobeRot({
        lng: wrapLng(drag.startRot.lng - dx * 0.45),
        lat: Math.max(-85, Math.min(85, drag.startRot.lat + dy * 0.35))
      });
      return;
    }

    if (drag.kind === 'crop-move' || drag.kind === 'crop-handle') {
      const { dw, dh } = layoutRef.current;
      const du = (cx - drag.startX) / dw;
      const dv = (cy - drag.startY) / dh;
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
      onChangeAlignment({ ...alignment, crop: next });
      return;
    }

    if (drag.kind === 'pin') {
      const ref = layoutRef.current;
      const base = buildImageProjection(alignment);
      // Dragging the cursor right (+dx) shifts the map image underneath right
      // by sampling slightly further left in sourceUV (-du).
      const du = ((cx - drag.startX) / ref.drawW) * base.crop.w;
      const dv = ((cy - drag.startY) / ref.drawH) * base.crop.h;
      const nextPins = (alignment.pins || []).map((p) => (
        p.id === drag.pinId
          ? { ...p, sourceUV: [drag.startSourceUV[0] - du, drag.startSourceUV[1] - dv] }
          : p
      ));
      onChangeAlignment({ ...alignment, pins: nextPins });
    }
  };

  const onPointerUp = () => { dragRef.current = null; };

  const applyCandidate = useCallback((cand) => {
    onChangeAlignment({
      projection: cand.projection,
      centralMeridian: cand.centralMeridian,
      minLat: cand.minLat,
      maxLat: cand.maxLat,
      crop: { ...cand.crop },
      rotationDeg: 0,
      pins: [],
      warpStiffness: alignment.warpStiffness ?? 0.0005
    });
    setSelectedPinId(null);
  }, [alignment.warpStiffness, onChangeAlignment]);

  const dropWarpGrid = () => {
    const pins = createWarpMeshPins(alignment, 5, 3);
    onChangeAlignment({ ...alignment, pins });
    setSelectedPinId(null);
    setMode('distort');
  };

  const removeSelectedPin = () => {
    if (!selectedPinId) return;
    onChangeAlignment({ ...alignment, pins: (alignment.pins || []).filter((p) => p.id !== selectedPinId) });
    setSelectedPinId(null);
  };

  const clearPins = () => {
    onChangeAlignment({ ...alignment, pins: [] });
    setSelectedPinId(null);
  };

  const spec = ALTERA_PROJECTIONS[alignment.projection] || ALTERA_PROJECTIONS.robinson;
  const matchPct = detection?.best ? Math.round(detection.best.confidence * 100) : null;

  return (
    <div className="altera-stage-layout">
      <div className="altera-canvas-col">
        <div className="altera-canvas-bar">
          <div className="btn-group" role="tablist" aria-label="Alignment mode">
            <button className={`btn ${mode === 'distort' ? 'active' : ''}`} onClick={() => setMode('distort')}>
              Pin &amp; Distort
            </button>
            <button className={`btn ${mode === 'crop' ? 'active' : ''}`} onClick={() => setMode('crop')}>
              Crop &amp; Frame
            </button>
            <button className={`btn ${mode === 'globe' ? 'active' : ''}`} onClick={() => setMode('globe')}>
              3D Globe Check
            </button>
          </div>
          <label className="altera-inline-slider">
            <span>Map opacity</span>
            <input type="range" min={0.15} max={1} step={0.05} value={mapOpacity}
              onChange={(e) => setMapOpacity(Number(e.target.value))} />
          </label>
          <label className="check altera-inline-check">
            <input type="checkbox" checked={showGraticule} onChange={(e) => setShowGraticule(e.target.checked)} />
            Graticule
          </label>
        </div>

        <div className="altera-canvas-frame">
          <canvas
            ref={canvasRef}
            width={STAGE_W}
            height={STAGE_H}
            className={`altera-canvas ${mode === 'globe' ? 'grab' : mode === 'distort' ? 'crosshair' : 'move'}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        </div>

        <p className="dim small altera-canvas-hint">
          {mode === 'distort' && 'Cyan lines show real Earth coastlines. Click anywhere on the map to drop a rubber-sheet pin and drag it to pull borders into exact alignment.'}
          {mode === 'crop' && 'Drag the yellow corner handles or frame interior to isolate the global map inside a larger image or infographic.'}
          {mode === 'globe' && 'Drag to spin the 3D globe preview and verify polar regions and the ±180° seam before extracting polities.'}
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
            <select
              value={alignment.projection}
              onChange={(e) => {
                const nextSpec = ALTERA_PROJECTIONS[e.target.value];
                onChangeAlignment({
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
            </select>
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
                onClick={() => onChangeAlignment({ ...alignment, centralMeridian: mer })}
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
          <h3>Distortion warp ({(alignment.pins || []).length} pins)</h3>
          <p className="dim small">
            Drop individual landmark pins by clicking the map, or place a 5×3 mesh to rubber-sheet borders into place.
          </p>
          <div className="altera-btn-row">
            <button className="btn" onClick={dropWarpGrid}>Drop 5×3 warp mesh</button>
            {selectedPinId && <button className="btn" onClick={removeSelectedPin}>Remove pin</button>}
            {(alignment.pins || []).length > 0 && <button className="btn" onClick={clearPins}>Clear pins</button>}
          </div>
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
