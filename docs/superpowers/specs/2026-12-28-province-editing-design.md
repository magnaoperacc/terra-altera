# Province editing and edit-stage redesign

**Status:** approved 2026-12-28.

## Intent
Let someone fixing or redrawing an imported map move whole provinces between
polities, and make the Edit polities stage look finished.

## Goals
- Provinces tool (`P`): Natural Earth admin-1 borders over the map; hover
  highlights and names a province; click or drag transfers provinces to the
  selected polity, one undo step per gesture; Shift-click collects provinces to
  assign together or turn into a new polity.
- A province split by an imported border moves whole.
- Province borders can stay visible while other tools are active.
- Map fills the frame at device resolution with vector coastlines, clean
  borders (drawn in Miller, so it fills the frame), a clear selection outline, and polity names. Raw cells appear only
  at painting zoom. The pointer always maps to the cell under it.
- Side panel: selected polity and list first; detection, polar fill, Natural
  Earth borders and smoothing folded below. Icon toolbar. `--cu-*` tokens,
  light and dark.
- In Studio, provinces transferred whole keep their real borders.

## Non-goals
- Provinces smaller than one 0.125° cell (about 500) cannot be moved alone.
- The saved world stays a label grid. It gains one optional list, the provinces
  moved whole, so reopening keeps their real borders; old saves are unaffected.

## Approaches
1. **Chosen: keep the label grid, draw real geometry over it.** Brush, lasso
   and saved worlds keep working.
2. Switch entirely to shapes: exact, but breaks the pixel tools and old saves.
3. Overlay lines on the old stage: cheapest, but still looks rough.

## Defects found and fixed here
- Pointer mapping ignores the canvas letterbox (Paris reads 37.6°N).
- Zoom nests a state update inside another updater, so React StrictMode
  applies the pan twice and the map leaves the viewport in development.
