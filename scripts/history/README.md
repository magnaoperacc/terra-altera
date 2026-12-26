# Historical border preparation and rendering — phases 2–3

Run `npm run prepare:history` for the synthetic 1900/1914/1920 bundle.
Explicit years/ranges use `--years 1900,1914,1920` or `--years 1900-1920`;
the toy adapter rejects years without fixtures. Run `node tests/history.test.mjs`
for focused checks. The full gate is `npm test && npm run build && npm run
build:offline && npm run verify:offline`.

## Inputs and processing

`scripts/prepare-history.mjs` reads the registry and dynamically imports its
adapters. New sources require an adapter and registry entry only. There is no
source switch in the build core. Source geometry is restricted to its declared
bounding box. Candidates are ordered by registry `overrides` (an array of
`{ "id": "…" }` or `{ "qid": "Q…" }` selecting that source's entities), descending
priority, high/medium/low confidence, then lexicographic source/id as final tie
breaker. Winners carve overlapping area out of lower-ranked candidates.
The report records overlap winners/losers, ranking inputs and final clipped
owners. Overrides operate on the selected entity's footprint.

Patches are applied after merging, before clipping. The shared land input is a
polygon Feature with `properties.source_ids` for credits; a coastline line file
must first be converted to a land mask. The default `data/fixtures/toy/land.geojson`
is wholly synthetic, including a bay and an inland hole. It exercises the same
clipping interface that a prepared Natural Earth 50m land mask will use later.
No real data is required, fetched, or included in this phase.

The approved correction to the original pipeline overlays all years BEFORE
TopoJSON construction. Intersections create stable faces. Collinear vertices
are inserted on neighbouring faces to node T-junctions. All annual objects
and the piece object then enter a single quantized topology() call. Simplification
runs once on shared arcs with a total stored arc-vertex budget, followed by
re-quantization to the same grid. The MIT-licensed
[polygon-clipping](https://github.com/mfogel/polygon-clipping) is build-time only;
topojson-server/simplify remain build-time dependencies as well.

## Output contract

The output directory contains one range bundle:

- `<first>-<last>.topo.json`: `objects.pieces`, one object per explicit ISO date,
  and `metadata.arc_pieces` listing one coastal or two adjacent piece IDs per arc.
- `owners.json`: ordered `piece_ids`; each date has a parallel `owner_ids` array
  and an `entities` dictionary retaining QID, source, status, sovereign, confidence,
  notes and names, without geometry.
- `attributions.json`: complete registry credit records per date, including mask
  contributors and only the entity sources that survive clipping.
- `precedence-report.json`: deterministic decisions and geometry size statistics.

The compact owner reference is `source_id:id`. This disambiguates snapshot-local
IDs and null QIDs (all shipped toy QIDs are null); each referenced entity retains
its QID as the cross-source identity. No fake real-world QIDs are shipped. Piece
IDs are deterministic for the same geometry inputs, not permanent across newly
added years or changed source geometry.

CLI overrides: `--registry`, `--mask`, `--patches`, `--out`, `--workdir`,
`--quantization` (default 40001), `--vertex-budget` (200000), `--max-pieces` (20000).
Paths resolve against the repository root. Use a separate `--out` per range;
owners/credits/reports describe the latest build in that directory.

## Validation and current limits

Every year and the decoded piece set must tile the mask without overlaps or gaps.
Every piece must retain one owner in every year. Emission fails on missing
credits, collapsed polygons, non-manifold arc incidence or budget overflow.
Validation uses planar area with a fixed 1e-8 square-degree numerical tolerance;
the synthetic grid is represented exactly. It also rejects quantization or
simplification that changes any piece beyond that tolerance. Thus this phase
allows conservative vertex removal (for example collinear points), and fails
rather than inventing a geographic error budget for real historical data.

The overlay and vertex-noding scans are intentionally fixture-first, with a
piece-count guard. Global real-data scaling, antimeridian preparation and a
source-appropriate simplification error budget remain unverified. The code
does not promise a 200000-vertex triangulated mesh: the build budget here counts
stored arc vertices.

## Runtime (phase 3)

Select **View → Historical fixture**, then a **Border date**. The 3D and 2D
views use the same ownership table. This simple date selector exercises the
renderer; timeline coupling, playback and export attribution are phase 4.
Historical QID/name CSV matching and complete share serialization remain in
their designated phases. The synthetic fixture disables real rivers/lakes.

`src/datasets.js` registers runtime assets and also feeds offline packaging.
`src/history.js` decodes and caches pieces, arcs and logical entities per date.
Logical entity keys use the dataset ID plus QID when available, otherwise the
scoped source/entity ID. Picking, search, manual color and focus target those
logical entities, while render geometry remains the stable piece set.

`src/historyLayers.js` owns static arc positions and a preallocated border
index buffer. A year update repaints piece ranges and changes only the border
indices and draw count; the land positions and triangles are unchanged.
SVG piece and arc paths are cached by projection; ownership chooses fills,
labels, event targets and the visible border arcs.

`node tests/history-runtime.test.mjs` checks buffer identity, exact border
selection, owner colors, asset loading, and CPU repaint p95 under 100 ms at
880000 vertices / 4600 pieces. For the actual fixture draw path, start Vite
and open `/tests/history-browser.html`; its 30 measured updates include recolor,
index selection, WebGL rendering and GPU finish after warmup. This measures
rendering work, excluding React scheduling, input latency and display refresh.
Real-world multi-year geography at production scale remains unbenchmarked.

Runtime assets are embedded now so the phase 3 offline gate exercises a usable
historical dataset. Verification decompresses and compares every registered
asset with its source. Share format stays v1; phase 6 completes its optional
`dataset_id`/`as_of` round-trip.
