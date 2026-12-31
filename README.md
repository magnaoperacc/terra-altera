# Terra Altera

**Use it at [terraaltera.magnaopera.cc](https://terraaltera.magnaopera.cc/).**

A [Magna Opera](https://magnaopera.cc/) project and a fork of [Terra Cognita](https://github.com/magnaoperacc/terra-cognita) built specifically for uploading alternate history world maps, reverse-engineering their projection, distorting borders to fit Earth, automatically detecting polities, editing mistakes, and exploring the resulting world on an interactive 3D globe and 12 2D map projections.

> **Core rule for uploaded maps:** the image must be a **global map using our existing Earth's geography** (rectangular, Robinson-style oval, re-centred meridian, cropped Antarctica, or embedded inside a larger infographic).

## Workflow

1. **Upload Map** — Drag and drop, paste (Ctrl/Cmd+V), or browse for a PNG, JPEG, WebP, or GIF world map (or test immediately with the built-in CC0 / Public Domain alternate history examples).
2. **Projection Detection & Interactive Distortion** — Terra Altera automatically estimates the map's ocean/land silhouette, isolates the map frame (even inside multi-panel infographics), and searches across 12 global projections × 24+ central meridians × latitude ranges with continuous refinement:
   - **Supported projections:** Robinson, Equirectangular, Miller Cylindrical, Mercator, Natural Earth, Winkel Tripel, Equal Earth, Kavrayskiy VII, Mollweide, Eckert IV, Gall-Peters / Equal-Area Cylindrical, and Van der Grinten.
   - **Rubber-sheet distortion (`Pin & Distort`):** Drop individual coastline pins or a 5×3 warp mesh using a 2D Thin-Plate Spline (TPS) warp field with adjustable stiffness so borders and coastlines snap cleanly onto Earth's real geography.
   - **Crop & Frame:** Drag corner handles to isolate a map oval or rectangle inside an infographic or poster.
   - **3D Globe Check:** Spin a live orthographic 3D preview with Earth's reference coastlines overlaid to verify polar regions and the ±180° seam before extracting polities.
3. **Automatic Polity Detection & Interactive Editor** — Samples the aligned/warped map strictly inside Earth's Natural Earth land mask (automatically discarding oceans, legends, and text panels), cleans thin text labels and border strokes via morphological opening while preserving solid black/white states, clusters colors in CIE Lab perceptual space, and auto-names polities by overlapping real-world geography:
   - **Move whole provinces:** The Provinces tool (`P`) shows Natural Earth admin-1 borders over your map. Choose the receiving polity, then click provinces or drag across several; Shift-click collects them to assign together or make into a new polity. Provinces moved whole keep their real borders in the Studio. About 500 provinces smaller than one grid cell (0.125°, roughly 14 km) cannot be moved on their own.
   - **Fix any mistake directly on the map:** Select, coastline-clipped Paint Brush (adjustable radius), Flood Fill wand, Eyedropper, aligned source-map opacity overlay (0–100%), and dedicated Undo/Redo.
   - **Polity management:** Rename, edit tag/code, recolor, add notes, merge (single or batch), split disconnected territories into individual polities, absorb spurious artifacts into neighbors, or add brand-new polities.
4. **Full Terra Cognita Studio & Export** — Watertight shared-arc topological vectorization converts your edited polities into seamless GeoJSON MultiPolygons compatible with Terra Cognita's 3D WebGL globe, all 12 2D projections, custom CSV/JSON datasets, choropleths, timelines, area of focus, rivers/lakes, PNG/JPEG/GIF/WebM exports, GeoJSON export, a read-only interactive HTML file of one map (`src/altera/htmlArtifact.js`), and local project persistence (compact RLE grid storage).

## Run and verify

Requires Node.js and npm.

```bash
npm install
npm run dev
npm run lint
npm test
npm run build
npm run build:offline
npm run verify:offline
```

## Worlds

Each map is a separate **world**, kept in this browser. `src/worlds/` is the whole feature and is the same in Terra Cognita, apart from `app.js`, which holds the names and the few differences. Change both copies together.

- `library.js` and `db.js` keep the worlds in IndexedDB. A save names the revision it changed, so a second tab never overwrites newer work; it is offered a copy instead.
- `session.js` saves the open world as it changes. `Workspace.jsx` decides what is on screen from the address: the list, `#new`, `#w=<id>`, `#earth` or `#m=<id>`.
- `migrate.js` moves projects saved by earlier versions once. The old copies stay for 30 days, and one that cannot be read is never removed.
- `src/store.js` holds only what is open. It does no saving.

`npm run test:browser` checks all of this in Chromium. It needs Playwright, which is not a dependency, so CI does not run it.

## Share links

**Copy shareable link** saves the map on the server and copies a short link, `/app#m=<id>`. The saved copy includes the imported world, is never changed, and is kept for at least a year after it was last opened.

- `worker/maps.js` is the whole API: `POST /api/maps` and `GET /api/maps/<id>`, stored in Workers KV (`MAPS`). It accepts only same-origin requests, limits size, rate and total (see [Limits on cost and abuse](#limits-on-cost-and-abuse)), and checks that the body unpacks to a map. `maps.js`, `budget.js` and `caller.js` are kept in step with Terra Cognita's copies.
- `src/savedMap.js` saves and opens maps; `src/share.js` encodes, decodes and validates them.
- To try it locally, build, then `npx wrangler dev`. `npm run dev` and `npm start` have nowhere to save maps, and pull request previews have no storage.
- A view-only map is never written to browser storage. **Make an editable copy** adds it to the visitor's worlds. An editable link adds a world straight away, and the address changes to that world's, so a reload does not add another.
- Links that carried the whole map (`#d=`) were removed. The app only says that they no longer work.

User help is the app's own Support page, `src/site/Support.jsx`. Change it in the same pull request as the behavior it describes, and add a line to the [change log](CHANGELOG.md).

The single-file offline build is written to `dist-offline/Terra Altera (offline).html`.

## Limits on cost and abuse

Saving a map needs no account, and Cloudflare bills for use without a ceiling of its own. These limits set one.

| Limit | Value | Where |
| --- | --- | --- |
| Requests to `/api/` and `/mcp` | 100 per address per 10 seconds, on both sites together | Cloudflare dashboard, magnaopera.cc, Security rules. Refused before the Worker runs, so not billed |
| Maps saved | 20 per address per minute | `wrangler.jsonc` |
| Maps opened | 300 per address per minute | `wrangler.jsonc` |
| CPU time | 3 seconds per request | `wrangler.jsonc` |
| Maps saved each day | 100 maps or 40 MB per address, 3,000 maps or 250 MB for everyone | `worker/budget.js` |
| Everything saved | 10 GB, about $5 a month | `worker/budget.js` |

- The per-minute limits are approximate and count separately in each Cloudflare location. `SaveBudget`, a Durable Object, is the one exact count. Without its `BUDGET` binding, saving is off.
- When a daily or total limit is reached, nobody can save until it frees up, but saved maps still open. The Worker logs `Save refused` with the reason. To allow more, raise the number in `worker/budget.js`.
- Visitors' addresses are kept only for the daily count and deleted the next day. An IPv6 address counts as its whole /64.
- These limits do not replace a spending limit on the Cloudflare account, which covers all Workers.
- `workers_dev` is off because the firewall rule covers only the custom domain.
- `npm run build` writes `dist/_headers` with the content security policy (`scripts/security-headers.mjs`). A new outside script, font or API has to be added there.
- `npm run build` also writes an HTML file for each public page, with its text in it, and `sitemap.xml` and `robots.txt` (`scripts/seo.mjs`). A new public page needs an entry in `src/site/pages.js` and its title and description in `src/site/seo.js`. The pages are drawn in Node, so nothing may use `window` while rendering, only in effects.
- `SaveBudget` was added by a migration. Cloudflare cannot roll back to a version from before it; revert the code and deploy again instead.

## Architecture (`src/altera/`)

| File | Responsibility |
| --- | --- |
| `src/altera/projections.js` | 12 global d3 projections with forward/inverse image UV transforms, central meridian rotation, latitude crop, and frame outline tracing |
| `src/altera/landMask.js` | Pure-JS scanline Earth land mask, per-cell Natural Earth country index for auto-naming, and coastline vector extraction |
| `src/altera/warp.js` | 2D Thin-Plate Spline (TPS) & RBF rubber-sheet warp engine, 5×3 warp mesh generator, and equirectangular re-projection |
| `src/altera/detectProjection.js` | Silhouette/ocean hypothesis builder, lookup-table coarse sweep across projections/meridians/crops, and continuous coordinate-descent refinement |
| `src/altera/polityExtract.js` | Morphological text/border cleanup, CIE Lab perceptual clustering, cross-water fallback BFS propagation, geographic auto-naming, and live brush/flood-fill/merge/split/absorb ops |
| `src/altera/vectorize.js` | Watertight shared-arc topological contour tracer with Chaikin smoothing, Douglas-Peucker simplification, hole nesting, and GeoJSON export |
| `src/altera/storage.js` | Image decoding, CC0/PD built-in example maps, and compact RLE serialization for project persistence |
| `src/altera/autoDistort.js` | Bends the picture, or one region box, onto Earth's borders automatically |
| `src/altera/htmlArtifact.js` | Packs one map into a read-only interactive HTML file |
| `src/altera/clipboard.js` | Reads a pasted map image from paste events or the Clipboard API |
| `src/altera/AlignmentStage.jsx` | Interactive 2D Pin & Distort, Crop & Frame, and 3D Globe Check UI |
| `src/altera/provinces.js` | Admin-1 province lookup on the label grid and whole-province transfers |
| `src/altera/editorView.js` | Pan, zoom, and screen-to-map math for the editor (Miller cylindrical) |
| `src/altera/editorRaster.js` | Label grid to anti-aliased pixels, exact-cell view, and name placement |
| `src/altera/editorGeometry.js` | Vector land, lakes, and province borders with level of detail |
| `src/altera/PolityEditorStage.jsx` | Editor state: tools, selection, undo, province transfers |
| `src/altera/PolityCanvas.jsx` | Editor map drawing and pointer gestures |
| `src/altera/PolityPanel.jsx` | Selected polity, polity list, and map settings |
| `src/altera/AlteraWorkflow.jsx` | 3-step guided Terra Altera map importer and editor workspace |

All Terra Cognita core modules and invariants (merged vertex-colored 3D globe geometry, analytic sphere picking, shared-edge densification, Magna Opera `--cu-*`/`--cd-*` token system, and offline single-file bundling) are preserved intact.
