# R2 — Consistency, detail, and what an agent can actually verify

Compiled 2026-09-06. Companion to R1 (source/license survey). R1 answered *which data*.
This answers *what shape to store it in*, and *which parts of the accuracy problem an
LLM agent can and cannot do*.

## 1. The problem restated

Two separate things get conflated under "historical border accuracy":

1. **Consistency** — neighbours share the identical line; no slivers, no gaps, no
   double-owned area; the same border does not wobble between 1913 and 1914 because
   two sources traced it differently.
2. **Detail** — the line has the vertex density of the modern 10m borders.

They have different fixes. Consistency is a *data model* problem and is solvable
outright. Detail is a *provenance* problem and is solvable for ~90% of segments by
reuse, with a bounded hand-authored remainder.

Neither is solved by having an agent look at country shapes. See §5.

## 2. Why the current pipeline caps out

`scripts/history/prepare-annual.py` builds **border lines** by taking Cliopatria
polygon boundaries, subtracting the coverage boundary, and clipping to modern
Natural Earth land. Consequences:

- Line detail is capped at Cliopatria's ~40 km resolution. Clipping to a 10m
  coastline sharpens the coast and does nothing for inland borders. Detail can
  never match the modern layer under this design.
- Output is lines, not faces. Historical polities are not addressable regions, so
  the app's data-import / choropleth / hit-test features cannot target them.
- Cliopatria polygons are *territorial control*, and overlap. The pipeline measures
  `overlap_area_degrees2` rather than resolving it — correct, given the input, but it
  means the "no gaps, no overlaps" invariant in the design doc is unreachable from
  this source.
- Every year inherits 2024 physical geography. Zuiderzee (closed 1932), Aral Sea,
  Salton Sea (1905), Dutch polders, Kariba/Nasser/Volta reservoirs. Documented, and
  acceptable — but borders that followed a historical shoreline get snapped to a
  modern one.

## 3. The fix: space-time composite (arcs → faces → tenure)

Stop storing 125 maps. Store **one geometry** and **a table of who owned what, when**.

### 3.1 Arc library — where the detail comes from

Most 20th-century international borders are geometrically identical to a line that
exists in a modern dataset already in this repo:

| Source (already vendored) | Vertices | What it supplies |
|---|---|---|
| `ne_10m_admin_0_countries_dissolved.topo.json` | 461,367 (4,665 arcs, 251 features) | Modern international borders |
| `ne_10m_admin_1_states_provinces.geojson` | 1,295,319 | Former international borders that are now subnational |

The admin-1 layer is the underused asset. It carries, at full 10m detail, the borders
of: all 15 post-Soviet republics, all 6 Yugoslav republics, Czech/Slovak, Eritrea,
Bangladesh, Ireland/NI (approx.), and — via *uti possidetis* — most of colonial
Africa and Latin America, which were inherited unchanged at independence.

Add `ne_10m_admin_0_map_units` and `ne_10m_admin_0_breakaway_disputed_areas` for
Kosovo, Western Sahara, Somaliland, the Kashmir LoC, Crimea, Abkhazia/South Ossetia,
Transnistria, Northern Cyprus, Taiwan.

Node and planarize all of it into one arc graph. Consistency then holds **by
construction**: a shared border is one arc, referenced twice. It cannot wobble,
cannot sliver, cannot gap. This is the same property TopoJSON gives, applied to the
authoring model rather than only the output.

### 3.2 Faces

The planar graph partitions land into faces — the smallest units whose ownership is
constant across the whole 1900–2026 range. Expect 5,000–10,000. That is the same
order as the 4,600-feature provinces mesh the renderer already handles, so the
runtime budget is proven.

### 3.3 The gap list — the honest scope of "detailed accuracy"

Only *now* enumerate borders that follow no modern line. Non-exhaustive:

- 1900 Ottoman/Persian/Russian frontiers in Anatolia and the Caucasus
- Interwar Poland: Riga line (east), the Corridor, Vilnius, Teschen
- Germany 1937 east of the Oder–Neisse; East Prussia
- British India princely states; the 1947 Radcliffe award where it diverges
- Manchukuo; Japanese Karafuto/Kwantung
- Italian Libya's southern frontier; Aouzou
- Neutral Zones (Saudi–Iraq, Saudi–Kuwait); undelimited Arabian frontiers pre-1971
- Free Territory of Trieste zones A/B
- Armistice lines: Green Line 1949, 17th parallel, Korean MDL, Cyprus 1974
- Cameroon/Togoland partition lines; Ruanda-Urundi; Rhodesia & Nyasaland
- Sudan 1956 line vs. today; Abyei

Realistically **200–400 arcs**. That is the whole hand-authoring job for a
century-and-a-quarter atlas. Bounded, enumerable, assignable. Everything else is
reuse.

Many of these are already traced in OpenHistoricalMap (CC0) with `start_date`/
`end_date` — harvest before tracing. Pre-1929 atlas scans (David Rumsey,
Perry-Castañeda, Library of Congress) are the public-domain fallback.

### 3.4 Tenure table

```
face_id, polity_qid, valid_from, valid_to, source_id, confidence, note
```

One row per (face, ownership spell). Perhaps 8,000–15,000 rows for the full range.
Plain CSV: diffable, reviewable in a PR, editable by an agent, impossible to corrupt
topologically. This is the file the research work produces.

Build = dissolve faces by owner for the requested date → existing steps 5–7 of the
pipeline (quantize, multi-year `topology()`, simplify, emit) run unchanged.

## 4. Format: is GeoJSON the answer?

GeoJSON is the *cause* of the inconsistency, not the cure. It stores every polygon
independently, so a shared border exists twice with independently-rounded
coordinates; merging N sources multiplies the duplication. The repo's own numbers:

| Same layer | GeoJSON | TopoJSON |
|---|---|---|
| NE 10m admin-1 | 38.84 MB / 1,295,319 verts | 9.27 MB / 593,585 arc points |

A 4.2× size and 2.2× vertex reduction, almost entirely duplicate borders removed.

Recommended split:

- **Source of truth:** arcs + faces + tenure CSV (git-diffable), or GeoPackage/
  SQLite+Spatialite if a spatial index is wanted for authoring.
- **Delivery:** TopoJSON, as now. Quantized, multi-year `topology()`, shared arcs.
- **GeoJSON:** interchange and export only. Generated, never stored.
- **PMTiles:** only if zoom-dependent detail is needed. At 7.5 MB / 1.85 MB gzip
  the current asset does not justify it.

## 5. What an agent can verify — and the token arithmetic that decides it

### 5.1 Measured cost of putting geometry in a context window

Full-precision GeoJSON coordinates run ~26 bytes and ~10–13 tokens per pair.
Against this repo's actual files:

| Payload | Vertices | ≈ tokens |
|---|---|---|
| One 1000×1000 rendered PNG | — | **~1,500** |
| One tenure CSV row | — | **~30** |
| One researched change event + citation | — | **~150** |
| Median country, 10m | 583 | ~7,000 |
| France, 10m | 4,180 | ~50,000 |
| Russia, 10m | 35,317 | ~430,000 |
| Canada, 10m | 67,719 | **~820,000** |
| World admin-0, 10m, one year | 461,367 | **~5,600,000** |
| World admin-1, 10m (GeoJSON) | 1,295,319 | **~15,000,000** |

Canada alone exceeds most context windows. One year of world borders is ~5.6M
tokens; "check each country's shape against a reference, for 125 years" is
**>600M tokens** for a single pass — and would still not converge, because a model
reading a coordinate list cannot tell a correct vertex from a plausible one.

The ratio that matters: **reasoning over ownership rows and rendered images costs
3–4 orders of magnitude less than reasoning over coordinates, and is the only one
of the two that is verifiable.**

### 5.2 Hard rule

**The agent never emits coordinates.** Its only geometry-affecting outputs are:

1. a face → owner assignment (a CSV row),
2. a "this year needs an arc here, source X shows it" ticket,
3. a named-feature instruction ("snap the 1919 Saar boundary to the modern
   Saarland admin-1 arc").

Generated coordinate lists are plausible, subtly wrong, unfalsifiable at review
time, and each one silently breaks topology.

### 5.3 Three-tier verification loop

**Tier 0 — deterministic, no model, run on every build.** Catches most errors.

- Faces partition land exactly; every face owned exactly once per date.
- Owner set for year Y matches an independent sovereign-state list for Y
  (COW/Gleditsch–Ward membership lists are fact lists; or a Wikidata SPARQL query).
- Polity area vs. published figures (Wikidata P2046 with point-in-time, Statesman's
  Yearbook) within ±3%.
- Capital city point-in-polygon.
- Asserted enclaves/exclaves present (Büsingen, Llívia, Nakhchivan, Cabinda, Kaliningrad).
- Year-over-year face-churn count reconciled against `annual-events.json`. A quiet
  year with churn, or a treaty year with none, is a bug.

**Tier 1 — agent over text.** Only on Tier 0 flags. Web research, returns tenure
edits with citations. ~15–40k tokens per event.

**Tier 2 — agent over rasters.** Only on regions Tier 1 could not settle. Render
region+year to PNG at a fixed projection, compare against a **georeferenced**
reference (GDAL GCPs + `gdalwarp` on a PD atlas scan — an agent can pick 6–10
unambiguous coastal control points). Then it is a pixel diff, not a vibe check.

Be explicit about Tier 2's ceiling: vision reliably catches *gross* errors — a
missing state, a country on the wrong side of a mountain range, a 100 km extent
error. It does not catch a 10 km frontier error, and it will assert a match
confidently when there isn't one. It is a screening tool with a real false-negative
rate, not verification.

### 5.4 Budget for a full pass

| Work | ≈ tokens |
|---|---|
| Tier 0 harness | 0 (engineering) |
| Tenure research, ~800–1,200 events × ~25k | 20–30M |
| Arc tickets, ~300 × ~10k (plus human tracing time — the real bottleneck) | ~3M |
| Tier 2 sweep, 125 yr × ~6 regions × ~5k | ~4M |
| **Total, one-time, parallelizable, resumable** | **~30–40M** |
| Naive per-country coordinate inspection, one pass | **>600M, non-convergent** |

## 6. Where "no single comprehensive database" stops mattering

Under this model the question is no longer "which dataset is authoritative" but
"which source justifies *this row*". Sources are cited per face-spell and per arc,
at different confidence levels, and a better regional source later replaces 40 rows
rather than forcing a re-merge. That is what the existing registry `priority` /
`confidence` fields were designed for; the face model is what lets them apply at a
useful granularity.

Genuine indeterminacy stays indeterminate. Undelimited desert frontiers, Tibet,
Antarctic claims, pre-1971 Arabia: record `confidence: low` and render the frontier
as a hatched zone or omit it. An agent asked to verify these will manufacture false
precision every time.

## 7. Suggested order

1. Build the arc library and face graph from the vendored NE layers. Verify the
   partition. No historical data involved.
2. Seed tenure from 2024 backwards — every face owned by its modern owner, valid
   from 2024. Verify the 2024 render is bit-identical to the current countries layer.
3. Walk backwards event by event using `annual-events.json` as the spine, editing
   tenure. Each edit is a CSV row with a citation. Tier 0 runs on every commit.
4. Enumerate the gap-list arcs (§3.3) as tickets. Harvest OHM first, trace the rest.
5. Enable Tier 1/Tier 2 only after Tier 0 is green — a model auditing a build that
   fails its own invariants produces noise.

Cliopatria then becomes a cross-check rather than the geometry spine, which is a
better use of a ~40 km CC-BY dataset than clipping it to a 10m coastline.
