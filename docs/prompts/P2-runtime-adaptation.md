# P2 — Runtime Adaptation

Run **after P1's acceptance criteria are all green.** Paste below the line into the
coding agent with the repository connected.

---

## ROLE & GOAL

You are a senior frontend engineer in **Carta Datum**. P1 produced a space-time composite
under `data/atlas/`: a shared arc topology (`arcs.topo.json`), a fixed face set
(`faces.csv`) and an ownership table (`tenure.csv`).

Make the app render from it. A date change becomes **a recolor plus a border index swap**,
never a re-triangulation.

You are not changing any geometry. You are changing what the app loads and how it maps
faces to owners.

## WHAT EXISTS TODAY

- `src/geo.js` — `DATA_FILES` map, `loadRaw`, `toRegions(fc, datasetId)`, `labelPoint`,
  `rewindFeature`. `loadRegions` clamps detail to `'countries' | 'provinces'`.
- `src/GlobeView.jsx` + `src/globeLayers.js` — `buildSurface` returns `{ geometry, ranges }`
  where `ranges[i]` is feature *i*'s vertex span; `paintRange` rewrites one feature's
  vertex colors in place; `buildLines` / `mergeLines` build **indexed** `LineSegments`.
- `src/MapView.jsx` — SVG + d3-zoom.
- `src/App.jsx` — `applyPayload`, also clamps detail.
- `src/timeline.js` + `TimelinePanel` in `src/ui.jsx` — year scrubber, play/pause.
- `src/parsers.js` — `buildMatcher`, `codesTemplateCSV`.
- `src/share.js` — `encodeState`, format `v: 1`.
- The existing annual history path (`public/data/history/world-1900-2024.json`) still works.

## INVARIANTS

1. **Share links stay `v: 1` and backward-compatible.** New fields are optional keys older
   readers ignore. A historical view travels as `(dataset_id, as_of)` — **never as geometry.**
2. **The offline single-file build must keep working.** Update
   `scripts/build-offline.mjs` for any new dataset path.
3. **All existing test suites stay green.** They assert real rendering invariants —
   watertight caps, borders on land, no color spill into open water. Never weaken one.
4. Colors reach WebGL, SVG and canvas as literal values (`src/palette.js`), never CSS variables.
5. **No new runtime dependency** beyond `topojson-client` (already present).
6. Keep the existing annual path working behind a flag until the last acceptance
   criterion passes. Do not delete it in this task.

## BUILD STEP — `scripts/atlas/pack.mjs`

Add `npm run pack:atlas`. Given `arcs.topo.json` + `faces.csv` + `tenure.csv` and a date
range, emit to `public/data/atlas/`:

- `atlas.topo.json` — the arc topology, `topojson-simplify`'d to a vertex budget
  matching the existing provinces mesh (~880k positions is the proven ceiling).
- `owners.bin` or `owners.json` — for each distinct **ownership epoch** in the range, a
  `face_index → polity_index` array. Emit epochs, not years: consecutive years with an
  identical assignment collapse to one epoch with a date range. Expect far fewer than 125.
- `polities.json` — index → `{ qid, name, status, sovereign_qid, colors_hint }`.
- `attributions.json` — per epoch, the set of `source_id`s that contributed.

The runtime must never parse CSV. All CSV → binary/JSON conversion happens here.

## RUNTIME CHANGES

1. **Generalize detail.** `src/geo.js` `loadRegions` and `src/App.jsx` `applyPayload`
   currently clamp to `'countries' | 'provinces'`. Make detail a
   `{ dataset, as_of }` pair. `as_of` is an ISO date string, never a bare integer.
2. **One mesh, built once.** Build the surface from the face set exactly as provinces are
   built today. Face count and vertex count are known at build time; assert them.
3. **Date change = recolor + index swap.**
   - Resolve `as_of` → epoch index (binary search over epoch date ranges).
   - For each face, `paintRange(faceIndex, colorOf(owners[epoch][faceIndex]))`.
   - Rebuild the border `LineSegments` **index buffer only**, selecting arcs whose two
     adjacent faces have different owners in that epoch. Positions stay static.
   - Precompute the arc→(faceA, faceB) adjacency table at pack time and ship it. Do not
     derive adjacency in the browser.
   - **Target: under 100 ms.** Measure it in a test and assert p95. Re-triangulating per
     date will not meet this.
4. **No geometry morphing.** Borders change on treaty dates; a hard cut is historically
   correct. An optional short crossfade is acceptable.
5. **Timeline.** The existing scrubber drives `as_of`. For v1 lock the data timeline and
   the border timeline to one value; expose divergence as a TODO, not a feature.
6. **CSV join.** Extend `buildMatcher` to accept Wikidata QIDs and historical polity names
   as additional namespaces. `codesTemplateCSV` must emit identifiers valid **at the
   selected date** — a 1900 template contains Austria-Hungary, not Austria.
7. **Tooltip and provenance.** Show name, status, sovereign, confidence, note and source.
   `src/exporter.js` `composeFrame` must draw the epoch's attributions into image exports.
   A CC BY obligation that only exists in a README is not satisfied.

## TESTS — add `tests/atlas-runtime.test.mjs`, register it in the `test` script

1. Every face resolves to exactly one owner for every epoch; none unowned or doubly owned.
2. Date → epoch resolution is correct at epoch boundaries, including the first and last.
3. Border index selection: an arc is drawn **iff** its two faces have different owners.
   Include a case where a border disappears (unification) and one where it appears (partition).
4. Position buffers are byte-identical before and after a date change.
5. p95 date-change time under 100 ms over 200 random dates.
6. Rendering `as_of = 2024-01-01` produces the **same land paths hash** as the ordinary
   countries view at the same viewport and projection. This is the no-regression anchor.
7. Attribution set for any epoch is complete and non-empty.
8. Existing geography invariants still hold for the face mesh.

## ACCEPTANCE CRITERIA

- [ ] `npm run pack:atlas` emits all four artifacts; sizes reported.
- [ ] `npm test` green including the new suite.
- [ ] p95 date change under 100 ms, with the measured number pasted.
- [ ] `as_of = 2024-01-01` land-path hash equals the ordinary countries view's.
- [ ] Share link round-trips `(dataset_id, as_of)`; a `v: 1` reader without atlas support
      still loads the document.
- [ ] `npm run build && npm run build:offline && npm run verify:offline` pass, and the
      offline HTML stays under 15 MB.

## HOW TO WORK

- One numbered section per turn. Run `npm test` after each and paste the output.
- Never chain more than 5 tool calls without a gate.
- Do not delete the existing annual history path in this task.
- If a premise here does not match the code you find, stop and report rather than improvising.
- Never claim a command passed that you did not run.

Begin with the pack script.
