# Terra Cognita UI audit and redesign

**Scope:** Product and interface proposal, based on the local worktree on 25 September 2026. This is an audit and implementation plan; the application and World Bank data have not been changed.

## Recommendation

Make **Explore**, **Create**, and **History** the three persistent workspace destinations. Keep one shared geographic stage, a compact global **2D map / 3D globe** switch, and a persistent **Export** action in the stage header. Each destination changes the task panel and data context, not the renderer. The accompanying [clickable demo](./demo.html) illustrates the navigation and principal states with sample values.

| Destination | Main job | Primary panel | Stage controls |
| --- | --- | --- | --- |
| Explore | Browse sourced World Bank indicators and compare them | Catalog, indicator detail, country search, compare, data timeline | View, projection, year, legend, export |
| Create | Import data and design a map to share | Projects, upload, field mapping, calculations, style, publish/export | View, projection, preview, export |
| History | Follow changing borders and read source/coverage notes | Historical source, year, notes, provenance | View, projection, border playback, export |

## What exists now

| Current surface | Finding | Proposed home |
| --- | --- | --- |
| `App.jsx` workspace nav | View, History, Data, Style, Timeline, Share, Admin are peer tabs. Users have to infer a workflow across seven tools. | Three destinations; move Admin to a separate utility entry, preserving its existing portal. |
| `ExplorePanel.jsx` | “Explore” is presently mainly view, projection, layers and focus. It is not a data catalog. | Shared View popover for geographic controls; Explore becomes a sourced data experience. |
| `DataPanel.jsx` and `ProjectsPanel.jsx` | Project handling, JSON paste/upload, CSV upload, templates and data downloads exist. | Create, with clearer import review and project steps. |
| `ChoroplethPanel.jsx`, `DerivedFields.jsx`, `NumbersPanel.jsx` | Field styling, data legend and A/B ratio, difference, percent, year-over-year calculations exist. | Explore compare and Create style/calculations, sharing one implementation. |
| `TimelinePanel.jsx` | Multiple imported series, playback, speed, year scrub, coverage, scale lock and number labels exist. | Data timeline in Explore/Create; historical timeline in History. Reuse common playback primitives. |
| `HistoryPanel.jsx` and feature flags | Annual historical reference and imported border sources exist, with year notes and provenance; public History is gated by `historical_timeline` (default off). | A clearly named History destination when enabled; a disabled/explainer state otherwise. Do not imply that staged or unreviewed borders are authoritative. |
| `SharePanel.jsx` | Shareable hash links, view-only mode, image and animation exports exist. Large links need a warning; view-only is a UI mode, not confidentiality. | Global Export action with destination-specific defaults; preserve export formats and honesty about link contents. |
| `SharePanel.jsx` metadata defaults | The source field currently offers “World Bank, WDI” even when a user has imported their own data. | Derive source attribution from actual dataset provenance; leave it unset or request it for user uploads. Never silently label a user map as World Bank data. |
| `src/router.js` | Public pages and `/app` use a small path router; share payloads occupy the hash, and offline builds use `file:`. | Use query/state navigation for workspace destinations or extend the router without consuming `#d=...`; preserve old links. |

## Explore / World Bank implementation plan

**1. Catalog and discovery.** Start with a curated, useful set of annual World Development Indicators: GDP (current US$, `NY.GDP.MKTP.CD`), population (`SP.POP.TOTL`), GDP per capita (current US$, `NY.GDP.PCAP.CD`), and life expectancy at birth (`SP.DYN.LE00.IN`). Verify each indicator's source, unit, definition, coverage and terms from its metadata at ingestion. Organize by topic, offer search and recently viewed indicators, and show coverage and latest *available* year per indicator. Do not label the newest calendar year as complete without checking observations. Expand via an indexed catalog after the first end-to-end slice works.

**2. Data adapter.** Add a versioned World Bank ingest/normalization layer outside `App.jsx`. Use the V2 Indicators API with `format=json`, explicit `source=2` where applicable, `date` ranges and pagination. Fetch country metadata separately; exclude aggregate rows from the choropleth but let users inspect aggregate comparison values as a separate category. Record indicator code/name, units, definition, source organization, source URL, terms, fetched timestamp, year, country code, value, status/footnote and nulls. Treat World Bank codes as source identifiers; use an explicit reviewed crosswalk to Natural Earth region keys. Report unmatched, ambiguous and non-ISO economies; never guess from labels or map colors.

**3. Offline-first delivery.** Decide whether the production catalog is prebuilt at release time or refreshed by an optional online adapter. Bundle a small curated snapshot with the offline build and expose its **as of** date. A live refresh may update the cache after validation, but a network failure must leave the last valid snapshot usable. Put indicator bundles in the existing asset/offline registration path, not ad hoc runtime fetches that fail under `file:`.

**4. Main Explore flow.** Choose topic → indicator → year → examine the globe/map and legend → select a country for a sparkline and source/coverage detail. An always-visible year control stays attached to the stage. Playback walks only available observation years, pauses on user selection, and preserves camera/focus. Display no-data countries distinctly; never interpolate missing values silently. Scale lock remains available so colors are comparable during playback.

**5. Compare flow.** Provide three explicit modes: **A vs B** country charts for two indicators, **map A / map B** synchronized side-by-side maps, and **calculated map** (difference, ratio, percent) using the existing `DerivedFields` logic. Check compatible geography, overlapping years and non-null values. Permit subtraction only for compatible units; label ratio/percent units and explain when a calculation lacks a useful interpretation. Show denominator-zero and missing-year cases as unavailable. The existing multi-series timeline switcher can underpin indicator A/B and one-year playback; a true two-map comparison needs two render surfaces with synchronized camera/selection and a stated performance limit. Do not claim current UI already has side-by-side comparison.

**6. Source and publishing.** Each indicator detail, country readout, exported file and share view should retain attribution, unit, vintage, year and any relevant indicator-specific restriction. World Bank datasets are generally CC BY 4.0 unless metadata says otherwise; some third-party indicators have additional conditions. Verify rights per indicator before bundling or redistributing it. Exports should identify World Bank series and observation year, not just a generic “World Bank” label.

## Shared interface behavior

- **View** is a compact, always-available control: globe/map, map projection, focus/search, layers, rotation and theme. Retain 2D and 3D parity, and preserve the selected camera/focus when moving among destinations where the geography is compatible.
- **Export** is always present. Open the current `SharePanel` capability set with contextual defaults: sourced chart/map in Explore, complete editable project or link in Create, dated frame/animation in History. Keep PNG/JPEG/GIF/WebM/data options where supported by the current exporter; label unavailable combinations instead of silently dropping them.
- **Create** is a guided route through upload → validate and match regions/years → style or calculate → preview → save/share/export. Preserve CSV/JSON, drag-and-drop, templates, saved projects, undo/redo and view-only link behavior. Explain that a share link carries data and can become too long; offer the existing file export when it does.
- **History** presents source set, year, playback, coverage notes, event citations and a visible “generalized/reference” or “imported/unverified” status as appropriate. Keep staged Test and Admin publishing separate. A World Bank series can be overlaid only where a reviewed country/year identity mapping makes it meaningful; modern WDI values must not be silently projected onto historical political entities.
- **Responsive/accessibility:** desktop side panel plus generous stage; mobile destination bar, collapsible task sheet and sticky view/year/export controls. Keyboard access, visible focus, text labels alongside icons, no-data patterns, non-color legend cues and reduced-motion playback controls are required.

## Delivery order and acceptance checks

1. **Navigation shell:** three destination states, shared stage/view/export controls, migration for existing projects/links, Admin preserved, feature flags respected. Check desktop/mobile keyboard use and deep links.
2. **Explore vertical slice:** one prebuilt World Bank indicator and one country detail, provenance, null/aggregate filtering, both renderers, offline build. Then expand the curated catalog and data timeline.
3. **Comparison:** A/B chart, calculations through the existing model, then synchronized two-map view. Verify year/coverage/unit checks and 2D/3D performance.
4. **Create and History polish:** guided import and consistent History shell, historical caveats and export contexts. Preserve existing importer review and publication gates.
5. **Regression:** tests for country crosswalk, pagination/nulls/metadata, navigation and legacy shares, compare math, timeline frame consistency, 2D/3D parity, exports and offline packaging. Inspect antimeridian, islands, lakes, picking, focus and projections in browser captures. Do not present those rendering checks as historical accuracy approval.

## Current limits

This audit is source-based; no browser usability study or live app walkthrough was performed. The demo is a standalone UI concept with illustrative values and simplified geography. World Bank data is **planned**, not currently bundled into this application. History visibility depends on the deployment's feature flag and reviewed source status.

### External references

- [World Bank Indicators API overview](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392)
- [V2 API query, pagination and date parameters](https://datahelpdesk.worldbank.org/knowledgebase/articles/898581)
- [Country metadata and aggregate behavior](https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries)
- [Indicator metadata](https://datahelpdesk.worldbank.org/knowledgebase/articles/898599-indicator-api-queries)
- [World Bank data terms](https://data.worldbank.org/summary-terms-of-use)
