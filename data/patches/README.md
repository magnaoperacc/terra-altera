# Historical border patches

The shipped `1914/anchor.geojson` is original synthetic CC0 geometry and metadata.
It demonstrates a correction; it makes no historical claim. The `patch` registry
entry provides its machine-readable credit. Real patches require a verified
commercial-use provenance before inclusion.

The orchestrator reads `<year>/*.geojson` in filename order, then feature order.
Use a GeoJSON Feature or FeatureCollection. Feature properties contain the
canonical Entity fields (geometry is the Feature geometry), plus:

- `op`: `add`, `replace`, or `delete`.
- `target`: `{ "id": "snapshot-local-id" }` or `{ "qid": "Q…" }` for replace/delete.
- `source_id`: always `patch`.

Add/replace requires all canonical Entity metadata. Delete needs only `op`,
`target`, `source_id` and null geometry. A QID target selects all matching
parts; an ID must resolve to exactly one entity. Unknown or ambiguous targets
fail the build. A replacement removes its target first, then wins its new
footprint; additions also win their footprints. Later patches take precedence.
A delete that leaves uncovered land fails coverage validation unless another
patch fills that land. No silent ocean/unowned fallback is emitted.
