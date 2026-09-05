# Carta Datum remediation — September 5, 2026

All backlog items have implementations. Final local verification passed. No deployment or remote push was performed.

## Changes

| Items | Result |
| --- | --- |
| A1, C1 | Git baseline and ignore rules; build-only Natural Earth sources moved outside public assets. |
| C2, C8, C9 | Debounced persistence, transient-update filtering, broader undo snapshots, released WebGL detection context. |
| C3–C5 | Valid categorical ramps; BOM/delimiter-aware CSV parsing; field-level merging preserves existing values and manual colors. |
| C6, C7 | Bounded share decompression and sanitized imports; consistent device-pixel scaling for captures. |
| A7, A9 | Recoverable error boundary, lint, CI, and parser/store/share/picking tests. |
| A3, A4, A6 | Lazy 3D loading, inactive-renderer suspension, cached field analysis reused across timeline frames. |
| A2 | Four quantized TopoJSON runtime datasets with aligned coordinates; online and offline decoding updated together. |
| U1–U6 | Live announcements, keyboard search and region selection, pointer tooltips, dialog focus/trapping, larger coarse-pointer targets. |
| U7, U8 | Visible storage failures and a pre-copy warning for oversized links, both offering JSON export. |
| U9–U11 | Removed dead example branch; consistent categorical legend overflow; inline draft-discard confirmation. |
| A5, A8 | UI split into focused modules behind the original barrel; obsolete geometry probes removed. |
| F1, F2 | CSV/JSON drag-and-drop and CSV preview with column mapping, match counts, and unmatched identifiers. |
| F3 | Named local projects with legacy migration, save/rename/duplicate/delete, and protected share loading. |
| F4 | Validated latitude/longitude points in both views and exports. |
| F5 | WebM animation using MediaRecorder, with GIF fallback when unavailable. |
| F6 | Ratio, difference, percentage, and previous-calendar-year difference fields integrated into coloring and export. |
| F7 | Optional title/source block in image exports; JSON retains metadata and source records. |

## Verification

- `npm run lint`: passed with zero warnings.
- `npm test`: all 11 suites passed, including geography and globe geometry coverage/border/lake/open-water checks.
- `npm run build`: passed; initial entry approximately 402 kB uncompressed, with 3D chunks deferred.
- `npm run build:offline` and `npm run verify:offline`: passed; approximately 8.9 MB standalone HTML with scripts, styles, fonts, and all four geography datasets inline.
- Geography regeneration passed; decoded topology retains feature counts, properties, and coordinates to six decimal places.
- Browser checks covered both views, CSV remapping and composition, point display, derived fields, project switching, draft protection, and a successful two-frame WebM export. The original saved project was restored as active; the separate verification project remains available.
- Final diff whitespace check passed; generated builds and dependencies are excluded from Git.

## Validation limits

- Field-analysis benchmark: 1,000 regions × 20 fields × 50 frames improved from 228.5 ms to 47.6 ms (4.80×). This isolates the analysis work; a complete before/after 50-year GIF export timing was not measured, so A6's end-to-end performance acceptance remains unverified.
- Browser checks are smoke tests, not exhaustive device or assistive-technology certification. Physical touch hardware and all browsers were not tested.
- Vite still reports the large deferred Three.js chunk. The browser also reports the existing Three.js warning that alpha in the graticule color is ignored. Neither prevented the checks above from passing.

The local prompt's per-batch approval pauses were superseded by the user's instruction to continue without gating. Existing geometry assertions were retained.
