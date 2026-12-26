# Stable contracts, replaceable implementations

Prefer a modular application with explicit interfaces at real replacement points. Preserve the project's existing stack and shared systems. Do not rebuild a working app to conform to a generic architecture.

## Protected core

Each project lists its actual protected guarantees in PROJECT.md: identity and persisted-data meaning, public schemas, shared state, critical algorithms, and integration interfaces. Protect behavior and compatibility, not every implementation file. Keep the core small. Changing it requires impact analysis, compatibility or migration, relevant checks, and a recovery path; routine work does not need extra permission solely because it touches a core implementation.

## Replacement boundaries

- Domain logic depends on explicit interfaces. External providers, storage backends, rendering engines, importers, and export encoders sit behind adapters where replacement is useful.
- Select implementations at an existing composition/configuration point. Avoid conditionals for provider/model/brand names throughout domain code.
- Optional features expose a clear public API and can be gated without leaving background work, stale state, or broken navigation.
- Modules own their internal state and resources. Cross-module calls use public contracts; prevent dependency cycles and incidental imports of internals.
- Themes use semantic roles. Copy and identity are explicit project configuration. Data semantics and visualization scales remain separate.
- Validate inputs/outputs at module boundaries. Define errors, cancellation, unavailable-provider behavior, and cleanup for timers/listeners/rendering resources where relevant.

Do not introduce interfaces for every helper or add a plugin framework to make a single button replaceable. Build boundaries where there is an actual second implementation, external dependency, optional capability, or repeated change pressure.

## Replacement acceptance

A replacement preserves the public contract, saved-data interpretation, critical user workflows, and relevant performance characteristics. Verify both implementations against the same meaningful contract checks. Support versioned schemas and explicit migrations where contracts change. For removal, check navigation, data references, dependencies, and cleanup.

The upgrade must be reversible where practical: configuration selection, feature flag, previous implementation, or recoverable migration. Keep snapshots/fixtures of representative input and output; do not overwrite immutable verification evidence.

## Runtime swapping

Only add live plugin loading when explicitly required. Define module initialization/disposal, state ownership and transfer, version compatibility, error isolation, and what happens to in-flight work. A feature flag is not proof that a module can be unloaded safely. Use the existing MODULE.md template to document the contract.

## Terra Cognita candidate boundaries

Validate these against current code: shared 2D/3D renderer APIs (capture/focus), region identity and geometry inputs, store/timeline state, saved projects, import/export formats, source provenance, and test/staging/live publication state. Keep geometry extraction, entity identity, ownership, review approval, and historical truth distinct. New datasets/providers/features should enter through the existing geographic and state contracts.
