# Country-first Explore

Explore starts with the native present-day country geography. World Bank maps are now an explicit, collapsible option. Existing saved indicator scenes remain available; “Return to present-day Earth” resets the Explore scene with undo support. Create scene state remains separate.

Hover (or browse countries with the map/globe keyboard controls) shows the latest available GDP, population, GDP per capita and life expectancy, four historical sparklines, observation years, and descending ranks among mapped economies reporting in that same year. Ties share ranks; aggregates and missing values are excluded. Selection highlights the country in either renderer and opens its location, capital, top exports, Wikipedia link and full indicator charts with observation tables and sources. Charts retain data gaps. Country insights are indexed once per snapshot, outside document state and map coloring.

## Map defect and performance

The closed-ring smoother canonicalized traversal but did not restore input winding. In a local reproduction, Barbados changed from approximately 0.000011 steradians to 12.566, causing it to paint nearly the entire sphere. Canonical smoothing now restores ring direction, with regressions for exterior and hole winding. Native vector country/province geometry bypasses raster smoothing entirely. The removed country smoothing pass took approximately 1.7 seconds in a local Node check; this is a geometry timing, not an end-to-end browser benchmark. The data catalog no longer automatically installs a WDI timeline, and indicator series derivation is memoized.

## Bundled country facts

`public/data/countries/profiles.json` contains 251 mapped profiles and 232 export summaries. Facts come from CIA World Factbook via the CC0 [factbook.json archive](https://github.com/factbook/factbook.json/tree/144d6977b2b01ac1cbd220de754c0a005616760b), revision `144d6977b2b01ac1cbd220de754c0a005616760b`, retrieved September 28, 2026 UTC. This is an archived source, not a claim of current trade figures. Export observation dates and source notes are retained. Nine unmatched geographic entities use the map's continent metadata and explicit missing-export messaging rather than invented facts.

Rebuild with `python3 scripts/prepare-country-profiles.py CHECKOUT REVISION`. The generator accepts exact normalized country names or reviewed overrides, records source hashes/links, strips HTML, and includes Wikipedia disambiguation. The registered asset is included by the existing offline packager. No browsing-time external API requests are needed; external source/Wikipedia links require a connection.

## Verification

- Full `npm test` passed with Homebrew Node and localhost access, including Admin, geography, globe geometry, picking, store, share, history, and smoothing regressions.
- Default sandbox Node crashed inside the native runtime before Admin tests; rerunning with the installed Homebrew runtime resolved it.
- New country-insight tests cover cache identity, tied and same-year ranks, missing/zero values, aggregate exclusion, and profile provenance.
- Production build and lint pass. Vite retains its large-chunk advisory.
- Browser preview: neutral map and globe render; direct click selection works in both; country search, four hover charts/ranks, optional GDP map and return-to-Earth work. No browser warning/error logs were recorded during these checks.
- Offline build and asset verification pass. Direct `file:` browser execution was not tested.

Preview: http://127.0.0.1:5182/app

## Automatic selection focus (October 1, 2026)

Selecting a country through either renderer, keyboard navigation, or search now also sets its focus and uses the existing geometry-based camera fit. Clicking another country switches focus directly. Clicking empty map/globe space, clicking outside the country panel, closing it, or pressing Escape clears selection and focus and restores the camera framing captured before the first selection. Clear focus also dismisses the automatically focused selection. Map/globe clicks are resolved by their renderers so an orbit or pan does not count as dismissal. Restoring the view cancels an in-progress country flight.

Production build, lint, the focus regression suite and atlas tests pass. Live browser verification of this follow-up was blocked by the browser tool's URL policy for the local preview.
