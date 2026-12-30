# Terra Altera: tech stack and core functionality

Terra Altera turns pictures of alternate history maps into editable worlds. It is a fork of Terra Cognita and keeps its map, globe, data and export features. Browser storage keys keep the older `idg-*` prefix so that existing saved projects still open. The public site and workspace share one application bundle.

## Tech stack

| Layer | Implementation |
| --- | --- |
| Client | React 18 with JavaScript/JSX, built by Vite 5. Styling is CSS with Magna Opera design tokens; Geist and IBM Plex Mono are bundled locally. |
| 2D geography | SVG map renderer using D3 geographic projections, scales, selection, and zoom. Runtime geography is prepared from Natural Earth data as TopoJSON. |
| 3D geography | WebGL globe using Three.js and `globe.gl`, with custom merged geometry, coloring, overlays, and picking. The app falls back to 2D if WebGL is unavailable. |
| Data and state | Shared app store and timeline modules; each world is saved in IndexedDB (`src/worlds/`), and only the light or dark choice and unsaved last edits use `localStorage`. A validated, optional published World Bank snapshot update is cached in IndexedDB. CSV/JSON parsing, choropleths, calculations, and exports run mainly in the browser. |
| Hosting | A Cloudflare Worker (`worker/`) serves the built app at terraaltera.magnaopera.cc and saves shared maps in Workers KV through `/api/maps`. Everything else is served as plain files. |
| Admin server | A separate Node.js server (`server/`) serves the built app and provides session-protected Admin APIs, feature flags, and staged releases. The Cloudflare site does not run it. |
| Packaging | Standard hosted Vite build plus a single-file offline HTML build with embedded assets. The offline file supports the workspace but has no live Admin service or network update path. |

## Core functionality

- **Worlds:** Each map is a separate world, on one list, saved as you work. Rename, duplicate, download, delete, and restore for 30 days.
- **New world and Borders:** Read a map picture, detect its projection, bend it to fit Earth, find its polities, and edit them by brush, area, or whole province. See the README for the steps and the files behind them.
- **Earth** (`explore` in code)**:** Browse present-day countries on the map or globe; search, select, focus, and inspect country details. A bundled, dated World Bank WDI catalog provides GDP, population, GDP per capita, and life-expectancy timelines, charts, tables, choropleths, and country comparisons. Country profile facts are also bundled; source links may open externally.
- **A world** (`create` in code)**:** Import CSV/JSON data, review region matching, add points or derived fields, choose colors/labels/projections, and build numeric or categorical choropleths. Undo/redo edits, share a map through a short link, which saves a copy of it on the server, or export data and images. Image and animation formats include PNG, JPEG, GIF, and WebM where supported. One map can also be saved as a read-only interactive HTML file, or an imported world as GeoJSON.
- **Admin:** Password-protected controls for feature flags and staged content. Production promotion is an explicit Admin operation.

## Architecture pointers

`src/worlds/Workspace.jsx` decides what is open and `src/worlds/` keeps it saved; `src/App.jsx` is the map screen and `src/store.js` holds the open document. `src/MapView.jsx` and `src/GlobeView.jsx` render the same geography/data model. `src/geo.js`, `src/datasets.js`, `src/timeline.js`, `src/choropleth.js`, and `src/focus.js` supply the common geographic and coloring behavior. `src/worldBank.js` and `src/countryInsights.js` support Explore. `src/share.js` and `src/exporter.js` handle sharing and output. `src/altera/` holds the importer and polity editor. `worker/` is the hosted Cloudflare Worker, which saves shared maps. `server/` contains the Node Admin service. Extend these shared paths when adding features so map, globe, timeline, saved worlds, and exports remain consistent.

Start locally with `npm install` and `npm run dev`. Main checks are `npm run lint`, `npm test`, `npm run build`, `npm run build:offline`, and `npm run verify:offline`; see `README.md` and `docs/ADMIN.md` for setup and operational details.
