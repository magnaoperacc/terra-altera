# P1 — Atlas Foundry

Paste everything below the line into the coding agent with the repository connected.
Self-contained. Produces the geometry substrate only — **no historical research happens
in this prompt.**

---

## ROLE & GOAL

You are a senior GIS engineer working in **Carta Datum**, a client-only React 18 + Vite
app that renders political geography as a three.js globe or a d3-geo SVG map.

The historical-borders feature currently derives **border lines** from Cliopatria polygon
boundaries clipped to modern Natural Earth land (`scripts/history/prepare-annual.py`).
That design caps line detail at Cliopatria's ~40 km resolution and produces lines rather
than addressable regions.

Replace the substrate with a **space-time composite**: one shared arc topology, a fixed
set of faces, and a table of who owned which face when. This prompt builds the
deterministic half — arcs, faces, validator, and a 2024 seed that must render identically
to today's countries layer.

**You will not research any historical fact in this task. You will not add, move or
invent a single coordinate.** Every vertex you emit must come from a vendored Natural
Earth file. If you find yourself needing a border that is not in one of those files,
stop and report.

## ENVIRONMENT

- Node scripts run from `package.json`; existing commands: `npm run test | build |
  build:offline | verify:offline | prepare:geography | prepare:history`.
- Python 3 is present but **Shapely is not importable from the default interpreter**.
  First step: create `scripts/atlas/requirements.txt` pinning `shapely==2.1.2` and
  document the exact venv creation command in `scripts/atlas/README.md`. Verify with
  `python -c "import shapely; print(shapely.__version__)"` before writing pipeline code.
- Use `shapely.set_precision()` for grid snapping and `shapely.ops.polygonize` /
  `unary_union` for the face build. Do not hand-roll planarization.

## INPUTS — vendored or to be fetched into `data/source/`

| Layer | Role |
|---|---|
| `ne_10m_admin_0_countries` | Modern international borders |
| `ne_10m_admin_1_states_provinces` | Former international borders that are now subnational |
| `ne_10m_admin_0_map_units` | Map-unit splits (UK constituent countries, French DOM) |
| `ne_10m_admin_0_breakaway_disputed_areas` | Kosovo, W. Sahara, Somaliland, Kashmir LoC, Crimea, N. Cyprus, Abkhazia, S. Ossetia, Transnistria |
| `ne_10m_land`, `ne_10m_lakes` | Land mask and lake exclusion |

Record every fetched file in `data/sources/acquisition.json` in the existing format
(url, bytes, sha256), matching how Cliopatria and OHM are already recorded.

## INVARIANTS

1. **The offline single-file build must keep working.** `build:offline` +
   `verify:offline` must still produce a valid `dist-offline/Carta Datum (offline).html`.
   If you change any dataset path or format, update `scripts/build-offline.mjs`.
2. **All 16 existing test suites stay green.** Never weaken a test to make a change pass.
3. **No new runtime dependency.** Build-time Python and the existing devDependencies
   (`topojson-server`, `topojson-simplify`, `polygon-clipping`) are fine.
4. Do not touch `scripts/history/` or `public/data/history/`. The existing annual
   pipeline keeps running unchanged until P2 replaces it.
5. Preserve existing doc comments; update them when behaviour changes, never delete them.

## DELIVERABLES — exact paths and schemas

### `data/atlas/arcs.topo.json`
TopoJSON Topology. One `arcs` array; a single object `atlas` whose geometries are the
faces. Quantization such that coordinates round-trip to ≤1e-6 degrees.

### `data/atlas/faces.csv`
```
face_id,area_km2,centroid_lon,centroid_lat,modern_iso_a3,modern_admin1,is_disputed
```
`face_id` must be **stable across rebuilds**: derive it as the first 12 hex chars of
`sha256(round(centroid_lon,5) + "," + round(centroid_lat,5) + "," + round(area_km2,3))`.
Collisions are a build failure, not a warning.

### `data/atlas/tenure.csv`
```
face_id,polity_qid,valid_from,valid_to,source_id,confidence,note
```
`valid_from` / `valid_to` are ISO dates; `valid_to` empty means open. `confidence` is
`high|medium|low`. This file ships from P1 containing **only the 2024 seed** — one row
per face, `valid_from=2024-01-01`, `valid_to` empty, `source_id=natural-earth`,
`confidence=high`.

### `data/atlas/build-report.json`
Face count, total area vs land area, sliver merges performed (with face ids and areas),
any unclosed rings, any face_id collisions, wall-clock per stage.

### `scripts/atlas/build.py`
The pipeline. `scripts/atlas/validate.py`. `scripts/atlas/README.md`.
Add `npm run build:atlas` and `npm run validate:atlas` to `package.json`.

## PIPELINE — `scripts/atlas/build.py`

1. **Load and normalize.** All inputs to EPSG:4326, `make_valid` everything.
2. **Snap.** `shapely.set_precision(geom, 1e-6)` on every input before any overlay.
   Record how much area this moves; it must be under 1e-9 of total land.
3. **Collect linework.** Boundaries of admin-0, admin-1, map units, and disputed areas,
   unioned into one `MultiLineString`. Do **not** include lake boundaries yet.
4. **Node and polygonize.** `unary_union` the linework (this nodes it), then
   `polygonize` into faces. Clip the result to the `ne_10m_land` mask.
5. **Sliver merge.** Any face under **5 km²** that is not a named island or a known
   micro-entity merges into its longest-shared-edge neighbour. Emit every merge to the
   build report. Maintain an explicit allow-list of micro-entities that must survive:
   Vatican, Monaco, San Marino, Liechtenstein, Andorra, Gibraltar, Macau, Büsingen,
   Llívia, Baarle enclaves, Campione d'Italia.
6. **Attribute.** For each face, point-in-polygon its representative point against
   admin-0 and admin-1 to fill `modern_iso_a3` / `modern_admin1`.
7. **Assign face_ids, build the topology, emit** all four deliverables.

## `scripts/atlas/validate.py` — the Tier 0 gate

Must run in under 60 seconds and exit non-zero on any failure. Checks:

1. **Partition.** `unary_union(faces).area` equals the land mask area within 1e-9
   relative tolerance; pairwise face intersections have zero area.
2. **Face id integrity.** Unique, stable, and every `tenure.face_id` resolves.
3. **Tenure well-formedness.** For any date in range, every face is owned exactly once.
   No overlapping spells for one face; no gaps in a face's timeline after its first row.
4. **Schema.** All columns present, ISO dates parse, `confidence` in the enum,
   `polity_qid` matches `^Q[0-9]+$`.
5. **Owner set** for a given date matches `data/atlas/polities.csv` (P1 ships this file
   containing only the ~195 modern sovereigns; later phases extend it).
6. **Area check.** Each polity's dissolved area is within ±3% of the value in
   `polities.csv`. Report every failure with the delta; do not auto-correct.
7. **Capital containment.** Each polity's capital point (from `polities.csv`) falls
   inside its dissolved geometry.

## ACCEPTANCE CRITERIA

State each with the command that verifies it and paste the real output.

- [ ] `npm run build:atlas` completes; `build-report.json` shows a face count between
      **4,000 and 12,000**. If it is outside that band, stop and report rather than
      tuning thresholds to hit it.
- [ ] `npm run validate:atlas` exits 0 on the 2024 seed.
- [ ] Dissolving faces by `modern_iso_a3` reproduces `ne_10m_admin_0_countries_dissolved`
      with **identical arc geometry** — assert Hausdorff distance 0, not "close".
- [ ] Total sliver-merged area is under 0.01% of land area.
- [ ] `npm test` green — all 16 suites.
- [ ] `npm run build && npm run build:offline && npm run verify:offline` all pass.

## HOW TO WORK

- Work in the order above. **Run `npm run validate:atlas && npm test` after every
  numbered pipeline step** and paste the output. Do not proceed on red.
- Never chain more than 5 tool calls without hitting a gate.
- Output per turn: files changed, unified diff, one line per acceptance criterion, and
  anything you could not do and why.
- If a premise here does not match the code you find, stop and report the discrepancy
  rather than improvising.
- Never claim a command passed that you did not run.

Begin with the venv and Shapely verification.
