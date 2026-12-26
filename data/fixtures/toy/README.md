# Synthetic historical-border contract fixture

Synthetic fixtures for phases 1 and 2. These original test rectangles are dedicated to CC0. They are
not real geography or historical claims; QIDs and sovereign QIDs are null.
The registry's source URL is a repository-relative provenance path.

The snapshots explicitly represent 1 July 1900, 1914 and 1920, with 7, 8 and
9 entities. Each tiles the same synthetic land rectangle [0, 0, 40, 20].
Toy Anchor persists unchanged. Toy Union dissolves into Toy Successor A/B
in 1914. Toy New Republic appears in 1920, taking half of Toy East.
Ring winding follows GeoJSON (counterclockwise exterior).

## Adapter contract

Add a module exporting `async normalize({ year, workdir })` and one entry in
`data/sources/registry.json`. `scripts/history/sources.mjs` loads modules by
their registry path, relative to the repository root. It returns validated
`{ source, snapshot }` pairs; it does not write outputs or merge sources.
`workdir` is an adapter input/cache directory supplied by the caller.
Adapters must never write to `public/`.

`scripts/history/schema.mjs` defines and validates the canonical snapshot
boundary: explicit ISO `as_of`, unique snapshot-local entity IDs, nullable
Wikidata identities, names, status, sovereign, geometry, provenance,
confidence, and optional local name/notes. Multiple entities can share a QID
(for example disconnected records); their IDs remain unique.
The year loader requires July 1, while schema validation also accepts other
valid ISO dates for future intra-year snapshots. Geometry checks here are
structural, not a proof of polygon validity or coastline coverage.

Registry coverage is a bounding envelope, not a promise of every intermediate
year. This fixture rejects unsupported years explicitly. Spatial coverage,
precedence, patch application, land-mask clipping, shared topology and piece
ownership are implemented by the phase 2 build pipeline; see
`scripts/history/README.md`. Production source license verification is required
when real adapters are introduced; a registry label alone is not evidence.

`data/identity/aliases.csv` reserves the alias interchange header; it has no
identity rows. Common names and alternate spellings will use pipe-separated
lists within CSV cells. Runtime CSV matching is phase 5.

Run `node tests/history.test.mjs` for this boundary or `npm test` for all tests.
