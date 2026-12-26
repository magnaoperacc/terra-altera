# R1 — Historical border data: source & license survey

Scope: datasets usable for a year-by-year world political atlas, 1900→present. Compiled 2026-09-05. Every license below was read on the linked page; items marked **unverified** were not confirmed.

## Correction to earlier guidance

OpenHistoricalMap is **CC0**, not ODbL. OSM is ODbL; OHM explicitly diverges — "you may freely use OHM data inside OSM or any other project, whereas the reverse is not necessarily true." Individual elements may carry an `attribution=*` tag with CC-BY, so check per element, but there is no project-wide share-alike.

## Comparison

| Dataset | Coverage | Granularity | Format | Codes | License | Commercial OK |
|---|---|---|---|---|---|---|
| **CShapes 2.0** (ETH) | World, 1886–2019; states + dependent territories | Event-based (border changes) | GeoJSON, Shapefile, CSV, SQL, R | **COW + Gleditsch–Ward** | CC BY-NC-**SA** 4.0 | **No** |
| **Cliopatria** (Seshat) | World, 3400 BCE–2024 CE, 1600+ polities | Irregular; 508 snapshots; annual only in modern era | GeoJSON (306 MB zip) | Seshat IDs, Wikipedia | **CC BY 4.0** | **Yes** |
| **OpenHistoricalMap** | World, incomplete/patchy | Continuous (`start_date`/`end_date`) | OSM XML, Overpass, vector tiles | OSM tags | **CC0** (per-element exceptions) | **Yes** |
| **historical-basemaps** | World, many year snapshots | Snapshots | GeoJSON, SVG | ad hoc | GPL-3.0 | Murky for data |
| **Euratlas** | Europe only; 1900 product exists | Century snapshots (+ Periodis) | Shapefile | own | Commercial: €150 simple / €600 extended | Per license — **unverified** |
| **CensusMosaic** | Europe 1900+, Austria-Hungary 1910, Germany 1871+, Poland, Serbia | Census years | Shapefile | own | **unverified** | unknown |
| **HistoGIS** (ÖAW) | Central Europe, 19th–early 20th c. | Event-based | GeoJSON, API | own | **unverified** | unknown |
| **Natural Earth** | Modern only | n/a | Shapefile, GeoJSON | ISO | Public domain | Yes |
| **World Historical Gazetteer** | World; mostly places, some polygons | Varies | GeoJSON, LPF | WHG IDs | CC BY 4.0 | Yes |
| **Building the New Order** (Stanford) | Nazi-dominated Europe 1938–45 | **Monthly** | Shapefile | own | **unverified** | unknown |

Community quality ratings from the alternatehistory.com HGIS thread: CShapes geometry "low"; HistoGIS "mostly poor quality". Treat as directional, not authoritative.

## Recommendation

**If the project may become commercial:**
Base on **Cliopatria (CC BY 4.0)** + **OpenHistoricalMap (CC0)**, with **Natural Earth** for coastlines and physical geography. Trace gaps yourself from pre-1929 public-domain atlases. **Exclude CShapes and historical-basemaps entirely** — NC and GPL respectively.

Caveat on Cliopatria for this period: polities are filtered to ≥5,000 km² and ≥50 years duration, and spatial resolution is ~40 km. That excludes exactly the short-lived states that make 1918–1921 interesting, and the resolution is coarse for a zoomable atlas. Expect to supplement.

**If the project stays non-commercial:**
**CShapes 2.0** is the strongest spine — it is the only source carrying both COW and Gleditsch–Ward codes, which is the stable historical identity system the CSV join needs. Accept CC BY-NC-SA and the share-alike obligation on derivatives.

**Worth separating:** CShapes' primary value here is its *code system and change dates*, not its geometry (which the community rates poorly). Country code lists are facts rather than creative expression, and COW publishes its state-system membership list separately. A commercial build may be able to use COW/G-W codes while sourcing geometry from CC0/CC-BY data. That is a question for a lawyer, not for me.

## For the v1 (Europe, 1900 / 1914 / 1920)

- **Euratlas 1900** is the highest-fidelity option and uniquely distinguishes "holder country" from administrative unit — i.e. it already models the colonial/sovereignty split. €150 for the simple license. Redistribution terms must be read before purchase.
- **CensusMosaic** covers Europe 1900+ and Austria-Hungary 1910 specifically; license needs verifying.
- **HistoGIS** covers exactly this region and period, free, but quality is questioned.

## Still unverified — resolve before committing

1. Euratlas simple/extended license: does either permit redistribution inside an application?
2. CensusMosaic license terms.
3. HistoGIS license terms.
4. "Building the New Order" license (matters later, for 1938–45).
5. Whether Cliopatria's modern-era slices are genuinely annual 1900→2024 or only near-annual.

## Sources

- CShapes: https://icr.ethz.ch/data/cshapes/ · paper: https://journals.sagepub.com/doi/10.1177/00220027211013563
- Cliopatria: https://www.nature.com/articles/s41597-025-04516-9 · data: https://doi.org/10.5281/zenodo.14714684
- OpenHistoricalMap copyright: https://wiki.openstreetmap.org/wiki/Open_Historical_Map/Copyright
- historical-basemaps: https://github.com/aourednik/historical-basemaps
- Euratlas 1900 GIS: https://www.euratlas.net/shop/maps_gis/gis_1900.html
- World Historical Gazetteer: https://whgazetteer.org/public_data/
- CensusMosaic: https://censusmosaic.demog.berkeley.edu/data/historical-gis-files
- HistoGIS: https://histogis.acdh.oeaw.ac.at/shapes/sources/
- alternatehistory.com HGIS thread: https://www.alternatehistory.com/forum/threads/historical-gis-resources-thread.516971/
