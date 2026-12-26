# Historical borders — 2026-09-06

The History tab offers 127 annual frames, 1900–2026. This is a corrected,
generalized reconstruction, **not a completely verified historical atlas**.
2025–2026 explicitly carry the last global geometry forward. The recent
Kyrgyzstan–Tajikistan treaty survey is not incorporated.

## Implemented corrections

- Replaced cross-year line restoration with same-year territory adjacency.
  Aggregate empire duplicates are omitted using the native hierarchy. Source
  priority resolves overlaps locally before same-owner fragments are dissolved.
  The compiler records each precedence decision and never fills an unmapped
  territory using a guessed owner.
- Removed demonstrated interior overlap lines in French Africa, Wadai, Congo
  and the Ottoman region. Empty source holes do not become political borders.
- Generalized away grossly exaggerated Tianjin municipal-concession polygons
  in 1900–1911. Actual concessions existed; their precise municipal boundaries
  remain undelineated. No nearby leased territory or foreign mainland changes.
- Added Sikkim as a protected kingdom through 1974, with its 1975 incorporation
  into India. Corrected Mongolia in 1911, Tibet/Tawang in 1951, Bangladesh in
  1971, Congo Free State naming through 1907, and the Hainan transfer in 1950.
- Corrected the source's Natal, Monaco, Serbia and Bulgaria names. Natal's
  obsolete separate outline disappears in 1910; the native source groups the
  resulting Union with other British African territories, a remaining limit.
- Refined the U.S.–Canada frontier from 1925 using 17,794 IBC mapping vertices.
  Matching color/picking polygons share the boundary inside a 1° corridor;
  this does not modernize the U.S.–Mexico frontier. One documented 294 m
  Arctic connector joins the survey terminus to the fixed generalized coast.
- Preserved the exact National-view land geometry, border palette, numeric year
  input, Previous/Next Year, shared view controls, coloring, v1 links and exports.
  Source credits include the IBC's Open Government Licence–Canada in both UI
  and image exports. Territory provenance IDs distinguish source revisions.

## Evidence and limits

The regional audit files record source IDs, acquisition hashes, primary
references, rejected alternatives and remaining uncertainties. Detailed OHM
Qing/British India candidates were rejected because their members include
explicit post-1962 control lines. Ottoman and Congo candidates also contain
anachronistic or incomplete boundaries. Additional vertices alone do not make
historical geometry correct.

Known remaining limitations include generalized Himalayan and Central African
frontiers, Burma's 1937 administrative separation, unresolved municipal
concessions and small territories, and local river-channel changes. Sources
mix territorial administration, wartime control and sovereign claims. Rendering
precedence does not settle those historical or political distinctions. Borders
next to territory missing from the source can remain incomplete.

The IBC input is a 2018 cartographic reference for the post-1925 treaty boundary;
it is not a survey of each intervening river channel. Its stated coordinate
transformation accuracy is 4 m, separate from historical accuracy. Display
territory quantization and the globe's color texture impose additional limits.

## Verification

Final release verification is recorded after rebuilding the final asset.
See `ANNUAL_GEOMETRY_AUDIT.json` for the structural audit, which is separate
from verification against historical evidence. The older exact-date prototype
and its prior unsuccessful Europe audit remain separate from this annual map.
