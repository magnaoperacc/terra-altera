# Historical borders sources

`registry.json` remains the isolated, synthetic development fixture.
`europe.registry.json` is a separate real-source build configuration, covering
the rectangle [-12, 34, 40, 72]. This rectangle includes parts of North Africa
and western Asia; it is not a continental boundary. This older exact-date partition pipeline is retained for development; it is
separate from the annual border overlay now registered in the browser.

## Published annual History tab

The active `history-world` dataset offers every year from **1900 through 2026**.
2025–2026 explicitly carry the last global geometry forward; recent treaty
events are documented but their new survey coordinates are not reconstructed.
The user's revised specification replaces the July 1 rule with annual snapshots
and requires the existing map's land shape. The source uses inclusive integer
years; events within a year are represented without asserting a specific date.

The new compiler keeps the existing Natural Earth country geometry untouched.
It extracts interior historical boundary lines, removes the historical source's
exterior coastlines, preserves native border vertices, and clips them to the
exact existing land mask. It excludes aggregate empire records using the native
`Components` hierarchy, normalizes numerical precision before overlay, resolves
overlaps by explicit source priority, and dissolves fragments with the same
owner. Shared edges are then extracted from the selected year's territories.
It never restores an edge using another year's political lines. Precedence
losses and omitted aggregates are recorded for every frame. The runtime reuses
the National view land mesh and swaps border indices; picking and colors use
the same resolved territory polygons. Unmapped territory is not invented.

Inputs:

- Pinned Cliopatria v0.1.3, CC BY 4.0, is the world annual geometry source.
- `data/patches/annual/ohm.json` contains five assembled OpenHistoricalMap
  relations: 2747877 (Czechoslovakia, 1918–1919), 2747879 (State of Slovenes,
  Croats and Serbs, 1918), 2691476 (Klaipėda, 1920–1922), 2801387 (Estonia,
  1918–1919), and 2698086 (Georgia, 1918–1920). Geometry and member licenses
  were checked against the retrieval recorded in `acquisition.json`. Native
  requests for better boundary sources remain in the records and tooltips.
  The Slovenian boundary member's CC BY 4.0 attribution is retained in the
  affected annual UI and image-export credits; the other selected data is CC0.
- `annual-corrections.json` contains explicit name normalization and sourced
  year corrections for German reunification, Soviet dissolution, Czechoslovak
  dissolution, South Sudan, and Mexico during 1911–1919. Original source names remain available.
- `annual-events.json` adds source-linked historical context. These text notes
  are not claims of separately traced geometry.
- `asia-ohm.json` adds the protected Kingdom of Sikkim through 1974; recursive
  member/license inspection passed. `asia-native.json` transfers Hainan in 1950
  using its same-year source island, without importing later mainland changes.
- The IBC v1.3 mapping line refines the U.S.–Canada frontier for 1925–2026,
  within a 1° corridor. `ibc.json` records its Open Government Licence–Canada,
  2018 reference date, NAD83 conversion accuracy and historical limitations.
  `ibc-partition.json` makes the two color regions share that exact frontier.
  Its one documented 294 m Arctic connector joins the survey terminus to the
  unchanged generalized coastline; it is cartographic alignment, not a survey.
- `asia-audit.json` and `africa-ottoman-audit.json` retain rejected alternatives,
  source IDs, acquisition fingerprints and remaining historical uncertainties.
  More coordinate detail was rejected where source members were anachronistic.
- The land is decoded directly from
  `public/data/ne_10m_admin_0_countries_dissolved.topo.json`, public domain.

### Rebuild the annual asset

Download and extract the pinned Cliopatria file using `acquisition.json`. The
wrapper checks the extracted input's SHA-256 before compiling. Python 3 with
Shapely **2.1.2** is a build-time requirement; no Python or new GIS dependency
ships to the browser. From the repository root:

```sh
python3 -m venv /tmp/carta-history-venv
/tmp/carta-history-venv/bin/pip install shapely==2.1.2
npm run prepare:history:annual -- \
  --native /path/to/cliopatria_polities_only.geojson \
  --python /tmp/carta-history-venv/bin/python
node tests/history-annual.test.mjs
```

The wrapper decodes the land, runs `scripts/history/prepare-annual.py`, then
packs shared topology with `scripts/history/pack-annual.mjs`. Its temporary
working files are removed on completion. The resulting
`public/data/history/world-1900-2026.json` records input hashes, source records,
127 frames, corrections, events, and machine-readable credits. Visible border
arcs are not quantized. The generalized territory polygons used for picking
and coloring are quantized separately. Rendering densifies their segments
linearly in longitude/latitude to avoid great-circle bows in 2D projections.

The checked-in IBC line and partition are build inputs. To regenerate them,
download the archive recorded in `ibc.json`, install `pyshp==3.1.6` and
`pyproj==3.8.0` in the same Shapely environment, and run
`scripts/history/prepare-ibc.py --archive /path/to/us-canada-boundary-v1-3.zip
--land /path/to/decoded-national-countries.geojson`. The script verifies the
archive hash, coordinate reference system, licence and section inventory.

The Python regression checks are `tests/history-topology.test.py` and
`tests/history-ibc.test.py`. For a reproducible audit of every annual frame,
retain the unpacked output from `prepare-annual.py` and run:

```sh
/tmp/carta-history-venv/bin/python scripts/history/audit-annual-geometry.py \
  --input /path/to/annual.json
```

`ANNUAL_GEOMETRY_AUDIT.json` records the exact input and published-asset
hashes, numerical tolerances, overlaps, interior lines, Tianjin source
fragments and IBC alignment. These checks establish geometric consistency;
they cannot establish historical correctness on their own.

### Accuracy and coverage limits

These are generalized, source-based annual reconstructions, not a claim that
every historical map or frontier has been independently verified. Native
territorial control and disputed claims cannot always be separated into a
uniform sovereignty convention. Rendering overlaps are resolved and logged;
that precedence is not a historical adjudication. Small
territories, disputed frontiers, and source omissions can be incomplete.
Unmapped areas keep the existing land without invented ownership. Source
polygons used for picking and coloring are generalized separately from visible
borders. In 2D those fills are clipped to the existing land paths; in 3D they
are painted onto only the existing land mesh, using an 8192×4096 texture
(or the device’s smaller supported size). This preserves the exact coastline
and stable geometry; fill edges can be pixelated at extreme globe zoom.

Some native dates needed correction. In particular, the 2011–2013 South Sudan
frames reuse the source's 2014 geometry to represent independence in 2011;
this does not establish the exact contested frontier in those earlier years.
The per-year correction panel explains this distinction. 2025–2026 carry-forward
notices are displayed in the History panel. The new Kyrgyzstan–Tajikistan treaty
survey is not included. More coverage can be added with licensed, reviewed inputs.

### Reference-map and continuity review

Image searches, including Google Images, were used to locate comparison maps.
Discovery results included fictional maps and undated reproductions; those are
not evidence. The dated atlas and institutional sources below support the
North American correction and distinguish major frontiers from local survey
or river-channel changes. No images or third-party atlas geometry are shipped.

- [North America, 1902 map published in the 1905 New International Encyclopaedia](https://commons.wikimedia.org/wiki/File:NIE_1905_America_-_North_-_political_map.jpg): public-domain atlas image, visually inspected for the continental frontiers.
- [Library of Congress, North America 1912](https://www.loc.gov/resource/g4411sm.gct00282/?sp=5) and [Mexican Revolution collection](https://www.loc.gov/exhibits/mexican-revolution-and-the-united-states/): Mexico continues to exist during the revolution. The source’s absent/fragmentary 1911–1919 country record is replaced by its 1910 outline; this is an international-outline correction, not a reconstruction of revolutionary control.
- [International Boundary Commission, 49th parallel](https://www.internationalboundarycommission.org/en/maps-coordinates/maps/section-e.php) and [treaty history](https://www.internationalboundarycommission.org/en/about/history.php): the survey parallel and later local demarcation adjustments. Projection-dependent curvature is valid, but great-circle bowing of a parallel on a cylindrical map is not.
- [IBWC timeline](https://www.ibwc.gov/about-us/historical-timeline/), [Chamizal settlement](https://www.ibwc.gov/projects/chamizal-settlement-and-international-cordova-bridge-of-the-americas/), and [1970 boundary treaty relocations](https://www.ibwc.gov/projects/rio-grande-relocation-boundary-treaty-of-1970/): local U.S.–Mexico river-boundary changes. The annual notes disclose that these are below the source geometry’s resolution.
- [Library of Congress world map, 1900](https://www.loc.gov/resource/g3200.ct007156r/), [1919 European peace-settlement map catalog](https://findingaids.loc.gov/repositories/7/archival_objects/550539), [UK National Archives Punjab boundary map, 1947](https://www.nationalarchives.gov.uk/education/resources/partition-of-british-india/source-2a/), and [UN decolonization chronology](https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts): additional dated comparison and chronology references. These are not a claim that every segment in every annual frame has been independently surveyed.

History now uses the shared View controls for projections, rotation, focus,
drawn areas and physical layers. Region colors, fields, data-driven styling,
labels, shares and exports use the same application state in both renderers.
The annual source remains at national/polity level: it does not supply an
invented historical state/province dataset.

## Legacy exact-date partition pipeline

The following instructions apply only to `prepare-history.mjs`, not to the
published annual overlay. Its July 1 and watertight ownership gates remain
unchanged. Its failed real-Europe audit is retained as evidence, not treated
as a successful build or as a requirement for changing the fixed-land overlay.

## Reproducing real-source preparation

The local research inputs are in `/private/tmp/carta-history-europe` (temporary,
not shipped). `acquisition.json` records retrieval URLs, byte counts, SHA-256
hashes and the exact OHM query. Preserve a copy before clearing temporary files.

1. Download the pinned Cliopatria v0.1.3 GeoJSON ZIP from the acquisition URL.
   Extract **only** `cliopatria_polities_only.geojson` into the work directory.
2. POST the recorded query as form field `data` to the OHM interpreter URL;
   save the JSON response as `ohm-europe.json`. The query retrieves relation
   members recursively. A later query is a new source revision, requiring review.
3. Download Natural Earth **50m land polygons**. Union and intersect them with
   the Europe rectangle using the functions in `scripts/history/geometry.mjs`.
   Save a GeoJSON Feature as `land-europe.geojson` with
   `properties.source_ids: ["natural-earth"]`. Clipping a source to that land
   mask removes water spill; it cannot fill source omissions along coastlines.
4. Create `cliopatria-reviews.json` and `ohm-reviews.json`, initially `{}`.
5. Run `node scripts/history/audit-sources.mjs /path/to/workdir`.
   This creates `source-audit.json`, **not publishable geometry**. Its records
   include native properties, record fingerprints, source notes and child
   attribution obligations. Geometry failures are reported, never counted as zero gaps.
6. Complete dated reviews and any source-backed corrections, then run:

```sh
node scripts/prepare-history.mjs --years 1900,1914,1920 \
  --registry data/sources/europe.registry.json \
  --workdir /path/to/workdir --mask /path/to/workdir/land-europe.geojson \
  --patches data/patches/europe --out /path/to/workdir/prepared
```

Do not use the toy patch directory for a real build. Failed validation must not
replace the fixture bundle. The orchestrator validates before writing files.

## Dated review format

Each JSON key is `<candidate id>@YYYY-07-01`. Each value includes:

```json
{
  "fingerprint": "exact fingerprint emitted by the audit",
  "name": "Reviewed English name",
  "qid": null,
  "status": "sovereign",
  "sovereign_qid": null,
  "confidence": "low",
  "notes": "Explanation of the dated decision and source limitations",
  "evidence": ["actual supporting source URL"]
}
```

This example is a format, not approval of any polity. `exclude: true` requires
the same fingerprint, notes and evidence; exclusions still have to pass the
land-coverage gate. Status must come from evidence, not from `admin_level=2`.
QIDs are nullable. OHM's native QID is retained unless explicitly overridden;
Cliopatria Wikipedia titles do not silently become modern-state QIDs.

Cliopatria's native dates are inclusive integer years; they identify candidate
records, not precise July 1 boundaries. OHM uses inclusive starts and exclusive
ends. Year/month precision is retained as uncertainty and requires dated review.

All OHM geometry members (relations, ways and nodes) are checked. Unknown
licenses, missing members, open rings and cyclic relations fail normalization.
CC BY members require attribution. For each audited `requiredCredits` string,
add a machine-readable source registry entry with its actual license, attribution
and URLs, then add `attributions: [{"credit": "exact audited string",
"source_id": "registered-credit-id"}]` to the review. A metadata-only credit
entry can use `scripts/sources/patch.mjs`, whose adapter returns no entities.
The build unions entity `attribution_source_ids` into per-year UI/export credits.

## Corrections and extension

`patchFromSnapshot()` in `scripts/history/patch-from-snapshot.mjs` converts a
reviewed source entity into an add/replace correction while retaining the
original source credits. Save it under `data/patches/europe/<year>/`. This legacy pipeline requires
reviewed post-WWI corrections. Short-lived states must actually
exist on the requested July 1; a state appearing later in 1920 cannot be added
to the July snapshot merely because its source has `FromYear: 1920`.

Add a source by implementing `normalize({year, workdir})` and adding its
registry entry. Source dispatch, precedence, clipping, partition construction,
runtime rendering and offline packaging require no source-specific branches.
Optional `attribution_source_ids` supplements, never replaces, `source_id`.

## Source evidence

- [Cliopatria v0.1.3 record](https://zenodo.org/records/14714684) — CC BY 4.0.
- [Pinned native format and year filtering](https://github.com/Seshat-Global-History-Databank/cliopatria/blob/v0.1.3/README.md).
- [OHM copyright and element exceptions](https://www.openhistoricalmap.org/copyright).
- [OHM Overpass date semantics](https://wiki.openstreetmap.org/wiki/OpenHistoricalMap/Overpass).
- [Natural Earth public-domain terms](https://www.naturalearthdata.com/about/terms-of-use/).

Native source labels include apparently anachronistic names such as
“Denmark-Norway” in 1900/1914 and “First Hellenic Republic” in 1920. Retaining
these as audit evidence is not endorsing them as historically correct labels.
