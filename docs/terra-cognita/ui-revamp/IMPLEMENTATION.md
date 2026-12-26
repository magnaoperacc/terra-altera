# Terra Cognita workspace implementation

Implemented and checked on 2026-09-25 in the existing React/Vite checkout. The substantial pre-existing working tree was preserved. No Admin promotion, release, historical geometry, or source-rights metadata was changed.

## What changed

- **Explore / Create / History:** three destinations with one store, project format, renderer pair, timeline, focus/selection, and exporter. Inactive destination scenes stay inside the same saved project. Compatible focus and selection carry across modern geography; view, projection, theme and layers stay shared. Each destination retains its own undo/redo history during the session. Existing projects migrate from their data and geographic context.
- **Explore:** a four-indicator World Bank catalog with search/topics, units, coverage, source definitions and rights, aggregate reporting, country trends and accessible yearly tables. Standard timeline controls retain playback, speed, labels and scale lock. Country selection pauses playback. Comparison supports a country scatter/table, synchronized 2D maps, and derived ratio/difference/percentage using the existing arithmetic path. Different-unit subtraction/percentages are disabled; absent operands and zero denominators remain absent. Switching paired maps to 3D displays indicator A on the shared globe.
- **Create:** Add & review → Style → Save & share. Existing CSV/JSON upload, paste, file drop, templates, matching preview, saved projects, calculations, region editing and styling are reused. Matching reports persist with imported sources. User data receives no World Bank attribution. Long share URLs offer JSON download; clipboard failures offer a selectable link. View-only links retain the original `#d=` version and explain that embedded data is readable. Opening a presentation panel cannot expose the Create editor.
- **History:** the annual reference and existing published import selector share the existing timeline and gates. Coverage, events and evidence notes remain visible. Modern WDI fields and labels are suppressed on historical geometry because there is no reviewed temporal crosswalk. Global View and Export remain reachable; Admin keeps its authentication and existing workflows. Turning off Historical timeline displays an explanation without exposing staged data.
- **Exports:** WDI provider, code, units, observation year, retrieval vintage and rights travel into image credits, JSON and observation CSV. Paired images include both maps/legends. Timeline still-image filenames use the selected year. Missing optional attribution URLs no longer render the word `undefined`; underlying historical attribution records are untouched.
- **Responsive/accessibility:** desktop destination rail reserves map space; mobile uses a collapsible bottom task sheet and labeled destination bar. Search, comparisons and data tables work by keyboard. Focus moves to panel/country headings. Loading failures offer retry. No-data legend text, missing-observation text and tables supplement color. Reduced-motion preferences are retained.

## World Bank ingestion and identities

`src/worldBank.js` is adapter `wb-v2-wdi/1`. It validates pagination/counts and API revision consistency, retries bounded failures, preserves nulls/status/footnotes and reports changed/removed observations against a prior snapshot. The four indicator pages were checked for CC BY 4.0, with evidence URL, verification date and page hash recorded. World Bank additional terms and provider attribution are retained.

| Indicator | Code | Unit | Latest non-null mapped year | Null rows |
| --- | --- | --- | --- | --- |
| GDP | NY.GDP.MKTP.CD | current US$ | 2025 | 2,745 |
| Population | SP.POP.TOTL | people | 2025 | 96 |
| GDP per capita | NY.GDP.PCAP.CD | current US$ / person | 2025 | 2,745 |
| Life expectancy | SP.DYN.LE00.IN | years | 2024 | 364 |

Each indicator contains 17,490 country/group/year rows: 14,190 mapped rows, 3,168 aggregate rows kept separate, and 132 unmatched rows. Mapping uses **215 exact official World Bank IDs to Natural Earth ISO_A3 properties**, not names or visual inference. CHI (Channel Islands) and XKX (Kosovo) remain unmatched; the report explains why. This mapping concerns modern statistical geography and makes no historical ownership claim. The first snapshot has no earlier vintage for revision comparison; fixture tests exercise revisions.

Artifacts:

- `data/identity/world-bank-natural-earth-v1.json`: explicit versioned crosswalk, per-entry evidence, unmatched identifiers, geography hash.
- `public/data/world-bank/wdi-snapshot.json`: dated observations and source metadata, retrieved 2026-09-25.
- `public/data/world-bank/ingestion-report.json`: page URLs, counts, API revisions and rights.
- `public/data/world-bank/verification-samples.json`: 24 independently fetched sample checks: USA/BRA/JPN × 2023/2024 × all four codes; values/status/footnotes matched exactly.

The app loads the local bundle; it does not call the World Bank API while browsing. “Check for a published data update” validates a newer same-origin application snapshot and atomically caches it in IndexedDB. It rejects incomplete data, changed crosswalk entries or geography, and older vintages. A cached update does not silently replace the current scene; choosing an indicator applies it. A direct `file:` build uses embedded assets and skips the network/cache update path.

To ingest a new official vintage: `npm run prepare:world-bank`, review its report/revisions/rights, then `npm run verify:world-bank`. Crosswalk regeneration is an explicit `--write-crosswalk` operation and requires review; ordinary updates retain the existing mapping. Rebuild both distributions after accepting a snapshot.

Official references: [API overview](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392), [query parameters](https://datahelpdesk.worldbank.org/knowledgebase/articles/898581), [country metadata](https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries), [indicator metadata](https://datahelpdesk.worldbank.org/knowledgebase/articles/898599-indicator-api-queries), [data terms](https://data.worldbank.org/summary-terms-of-use). Indicator rights pages: [GDP](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD), [population](https://data.worldbank.org/indicator/SP.POP.TOTL), [GDP per capita](https://data.worldbank.org/indicator/NY.GDP.PCAP.CD), [life expectancy](https://data.worldbank.org/indicator/SP.DYN.LE00.IN).

## Verification

| Check | Result |
| --- | --- |
| `npm run test:atlas` | Pass: identities, nulls/aggregates, truncated snapshots, revisions/notes, pagination/retry, arithmetic, units, share provenance, destination state, undo/redo and project persistence |
| Existing store/share/timeline/feature-flag and historical export integration tests | Pass |
| `npm run verify:world-bank` | Pass: 24 official API samples |
| `npm run lint` | Pass, no warnings |
| `npm run build` | Pass; Vite warns about chunks over 500 kB (main about 506 kB; Three.js about 1.33 MB minified) |
| `npm run build:offline` | Pass; standalone HTML 19.71 MiB |
| `npm run verify:offline` | Pass; decoded embedded assets match every registered source, including WDI and historical assets |
| `git diff --check` | Pass |
| `npm test` | Fails at existing annual-history assertion below; preceding suites passed |

The full suite reached `tests/history-annual.test.mjs:43`, which expects `names(1900).includes('Colony of Natal')`. Running that test against the **pre-edit source copy** reproduced the same failure. Historical geometry and attributions were not changed to make it pass. The first sandbox run could not start the Admin localhost test; the permitted rerun completed Admin checks. Node also emitted its experimental localStorage warning during the suite. Dev/preview startup attempted to bind the importer on port 8766, which was already in use; the startup log reported `Address already in use` and an Admin connection-retry notice. The existing listener was left untouched, and the browser reached the existing Admin authentication gate.

### Browser evidence

Desktop checks covered map/globe WDI playback, scale lock, keyboard country selection and pause, country trends, scatter values, invalid-unit controls, calculated ratio, paired maps and camera synchronization. A paired 2025 PNG was downloaded and visually inspected with both legends and full WDI credits. The 426,104-character two-indicator URL warning offered JSON download; the downloaded project retained both sources and year 2025.

Create checks pasted a two-year CSV with USA/BRA plus unmatched XXX and a missing BRA observation, reviewed 2/3 matches, saved a named project, changed its ramp, and exported a valid GIF89a with exactly two frames (1000 × 408). No WDI credits appeared for user data. A legacy-format view-only link loaded via the save-current-project confirmation, disabled destination editing, and opened Export from its panel toggle.

History checks loaded the enabled annual reference, jumped to 1965 in 2D/3D, inspected coverage/evidence text and downloaded a globe PNG with the 1965 caption and historical source credits. Admin displayed its existing sign-in gate. No authentication or publication state was changed. The current live feature flag was already enabled; disabled/offline gating is covered by focused tests.

Mobile checks at 390 × 844 covered globe and map, visible global controls, collapsible task sheet, view-only presentation and no horizontal document overflow. Screenshots and sample outputs are in `validation/`.

### Validation limits

Direct `file:` navigation was rejected by the browser tool's URL policy, so no end-to-end file-protocol runtime claim is made. Static embedding/byte-equality and feature-flag offline tests passed. File upload/drop reuse the existing import path; this browser pass exercised paste/preview rather than an OS file chooser or drag gesture. Authenticated Admin/Test promotion and a complete historical animation were not exercised. Browser automation encountered stale hot-reload state and timeouts after several globe tabs accumulated; fresh-page checks were clean, and temporary heavy tabs were closed. React development warnings about updates during render occurred during hot-reload/background-tab checks. The final built production preview was checked with the tab active; comparison and projection changes worked, with no new console errors logged. The browser also throttled background rendering; completing checks in the active tab resolved the stale UI observations.

## Main implementation surfaces

`src/workspace.js`, `src/store.js`, `src/App.jsx`, `src/share.js`, `src/timeline.js`, `src/MapView.jsx`, `src/provenance.js`, `src/styles.css`; `src/worldBank.js`, `src/worldBankCache.js`, `src/ui/panels/AtlasPanel.jsx`, `src/ui/panels/AtlasCharts.jsx`; existing navigation, Create/View/History/Export panels; data registry, ingestion/verification scripts and the two focused test files. No second Admin, project manager, arithmetic engine, or geographic data system was introduced.

## Preview and evidence

The built local preview is available at [http://127.0.0.1:5175/app](http://127.0.0.1:5175/app). The offline file is `dist-offline/Terra Cognita (offline).html`.

![Production comparison](validation/desktop-comparison.png)

[Mobile map](validation/mobile-map.png) · [Mobile globe](validation/mobile-globe.png) · [Mobile task sheet](validation/mobile-task-sheet.png) · [Legacy presentation](validation/mobile-legacy-share.png) · [Paired PNG](validation/paired-map-2025.png) · [Two-frame user GIF](validation/user-timeline-2023-2024.gif)
