# Province Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Move whole provinces between polities in a sharp, accurate edit stage.

**Architecture:** The 0.125° label grid stays the source of truth. Pure modules handle view math, rasterizing, and province operations; a canvas component draws them under real vector coastlines and province borders. Provinces moved by hand are listed on the document so the vectorizer can use their real outlines.

**Tech Stack:** React 18, Canvas 2D, topojson-client, polygon-clipping, plain Node tests.

**Spec:** docs/superpowers/specs/2026-12-28-province-editing-design.md

## Global Constraints
- No new dependencies; `--cu-*`/`--cd-*` tokens; light and dark.
- Old saved worlds open unchanged; `exactProvinces` is optional and additive.
- One undo step per gesture.

## Review Focus
- Pointer at any frame shape maps to the cell drawn there (Task 1).
- Province partly repainted after transfer falls back to the grid border (Task 3).
- Province already owned by the target creates no undo step (Task 2).
- Saved world with moved provinces reopens with the same borders (Task 3).
- Province file fails to load: the tool explains and other tools work (Task 5).

### Task 1: View math — `src/altera/editorView.js`, `tests/altera-editor.test.mjs`
- [ ] `defaultView(w,h)`, `lngLatToScreen`, `screenToLngLat`, `zoomViewAt(view,factor,sx,sy,w,h)`, `clampView`; view is `{k,cx,cy}` in Miller world units.
- [ ] Tests: round trip in wide, tall and square frames; anchor point fixed under zoom; world never leaves the frame.

### Task 2: Province index and operations — `src/altera/provinces.js`
- [ ] `buildProvinceIndex(regions,W,H)`, `assignProvinces(doc,mask,index,ids,targetId)`, `createPolityFromProvinces(...)`.
- [ ] Tests: split province moves whole; no-op returns the same doc; the new polity owns exactly the chosen cells.

### Task 3: Exact borders — `src/altera/vectorize.js`, `storage.js`, `polityExtract.js`, `App.jsx`
- [ ] `vectorizePolityDocument(doc,{provinceRegions})` uses real outlines for pure provinces in `doc.exactProvinces`.
- [ ] Tests: transferred province's area matches Natural Earth; total area conserved; repainted province falls back; save round trip.

### Task 4: Renderer — `src/altera/editorRaster.js`, `editorGeometry.js`
- [ ] `buildCoastSource`, `buildRenderGrid`, `rasterizeView`, `computePolityLabels`; vector land, lakes and province meshes with level of detail.
- [ ] Tests: coastal fill, smooth and pixel modes, label inside its polity.

### Task 5: Stage — `PolityCanvas.jsx`, `PolityPanel.jsx`, `EditorIcons.jsx`, `PolityEditorStage.jsx`, `altera.css`
- [ ] Icon toolbar, Provinces tool, reordered panel, load-failure message.
- [ ] Drive in a browser: hover, transfer, drag, collect, undo, Studio, light/dark, phone width.
