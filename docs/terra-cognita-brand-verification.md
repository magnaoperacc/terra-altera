# Terra Cognita brand integration — 2026-09-20

Renamed the product to Terra Cognita and parent affiliation to Magna Opera. The Coordinate Globe product artwork and dynamic favicon remain intact. The About page uses the supplied original gradient M/O artwork; public-page footers use the theme-matched blue M/O variants at 48px. No parent URL was supplied, so parent affiliations have no external link.

The supplied colors.css and compatibility aliases now feed the existing product tokens. Existing locally bundled Geist and IBM Plex Mono fonts, theme bootstrap, storage identifiers, routes, data colors, renderers and feature gates remain intact. Keyboard focus now uses the solid Magna Opera focus role. Historical attribution changes are literal product-name replacements only; geometry and licenses were not changed.

## Verification

Requested sequence completed: lint → relevant tests → production build → offline build → offline verification.

- `npm run lint`: passed, with the existing App.jsx:191 hook dependency warning.
- `npm test`: stopped in the admin runner with a Node native assertion under the restricted environment. The same crash was captured before editing. Retrying with the other installed Node runtime did not resolve it.
- `npm run test:admin` with local server access: all 7 admin tests and feature-flag checks passed.
- Ran each remaining npm-test suite separately, plus imported-history and test-environment suites: 18 passed; annual-history failed at its existing assertion, `OHM parent credits must retain their CC0 licence` (history-annual.test.mjs:36). No license changes were made.
- Passed coverage includes global geography and globe geometry, six projections, choropleths, timelines, labels, picking, CSV parsing, store/project migration and persistence, sharing, history runtime/integration, imported boundaries and Test environment isolation.
- `npm run build`: passed; Vite reports its large-chunk warning.
- `npm run build:offline`: passed.
- `npm run verify:offline`: passed; Terra Cognita (offline).html is approximately 18.70 MB, with scripts, styles, fonts and registered geography inline.
- `git diff --check`: passed.
- Compared existing App.jsx, share.js and main.jsx against the pre-edit snapshot: no non-brand changes introduced. Compared product mark SVGs with HEAD: only title text changed, geometry identical.

Browser inspection at 1440×900 and 390×844 covered full 2D map and 3D globe views in light and dark themes, responsive product branding, About gradient artwork, the blue footer mark, persisted light theme after reload, system preference removing the explicit theme attribute, local Geist styling, dynamic PNG favicon and visible keyboard focus. All six projection selections retained 251 accessible regions and no invalid SVG paths. No browser console errors were captured. These are browser smoke checks, not a claim of exhaustive device, performance or assistive-technology certification. Import/export/project/sharing preservation was checked through existing automated suites and scoped source changes; every manual workflow was not repeated.

## Files changed by this branding task

Core and entry copy:
- README.md
- index.html
- importer.html
- review.html
- src/App.jsx
- src/share.js
- src/exporter.js
- src/styles.css

Public branding:
- src/site/Brand.jsx
- src/site/About.jsx
- src/site/Home.jsx
- src/site/SiteChrome.jsx
- src/site/Support.jsx
- src/site/site.css
- src/assets/logo-mark-light.svg
- src/assets/logo-mark-dark.svg
- src/assets/logo-horizontal-light.svg
- src/assets/logo-horizontal-dark.svg
- src/brand/carta-datum/carta-datum.css

New copied parent assets:
- src/brand/magna-opera/colors.css
- src/brand/magna-opera/compatibility/cu-aliases.css
- src/brand/magna-opera/logo-mark-light.svg
- src/brand/magna-opera/logo-mark-dark.svg
- src/brand/magna-opera/logo-original.svg

Supporting UI copy:
- src/ui/common/Onboarding.jsx
- src/ui/panels/SharePanel.jsx
- src/ui/panels/AdminWorkspace.jsx
- src/ui/panels/AdminPortal.jsx
- src/rasterReview/ImporterApp.jsx
- src/rasterReview/ReviewApp.jsx
- src/rasterReview/store.js (comment only)
- server/start.mjs
- server/admin/login.html

Offline filenames and attribution text:
- scripts/build-offline.mjs
- scripts/verify-offline.mjs
- scripts/history/pack-annual.mjs
- public/data/history/attributions.json
- public/data/history/world-1900-2024.json
- public/data/history/world-1900-2026.json

This report: docs/terra-cognita-brand-verification.md. Generated outputs are in dist/ and dist-offline/. Existing unrelated working-tree changes were retained. No deployment was performed.

## Follow-up: mirrored point and About endorsement

At the user's request, all four product SVG variants now include an equal-radius lower-left point at (51,181), diametrically opposite (197,67) around globe center (124,124). Adaptive/runtime favicons and PNG/ICO/touch-icon fallbacks carry the corresponding paired points. This supersedes the initial report's unchanged-product-geometry statement.

BrandLockup and ParentBrand now say “A Magna Opera product” and link to /about. Header wrappers were changed to non-link containers so endorsement links are not nested inside home links; product marks and names still link home. Light/dark desktop and mobile header layouts and app-to-About navigation were checked in the browser. Lint (existing hook warning), hero test, production build, offline build and offline verification passed. Vite's existing chunk-size warning remains. No deployment.
