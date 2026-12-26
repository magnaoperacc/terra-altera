# History review

## Scope

The local review indexed 230 Codex rollout files and a read-only snapshot of the desktop history database. At extraction, that database contained 445 user-message records. After recovering pasted specifications, excluding identifiable review/context records, and supplementing from rollouts, the working index contained 491 prompt records across 100 thread IDs, including forks, imports, commands, clarification replies, and nine automation records. Those figures are inventory counts, not 491 unique human tasks.

The snapshot spans August 6–October 1, 2026 in the user's local calendar. Imported records and repeated/forked conversations are represented. I surveyed prompt excerpts across this index and read relevant full requests, recovered specifications, existing architecture guidance, and brand guides in more detail. This is a prompt-pattern review, not an exhaustive audit of every assistant action or a measured comparison of model performance. Cloud-only or deleted chats and unavailable attachment images are outside this local evidence.

## Patterns and resulting rules

| Observed pattern | Evidence from your requests | Recommendation |
| --- | --- | --- |
| A single prompt mixes routine and difficult tasks | A theme/favicon change accompanies province-rendering performance work; an import UI change accompanies time-dependent geometry and publication | Route each task separately. Preserve dependencies and verify the integrated result. |
| You repeatedly compress and transfer context | You request context-agnostic prompts, two-page stack summaries, README pruning, and concise handoffs | Keep stable instructions once; carry only acceptance criteria, relevant files, dependencies, current state, and verification in each task. |
| You notice the wrong model or effort level | “I put on the wrong model, switching to Astra…” and “Wrong model and effort level set, regroup, reevaluate and continue” | Record requested and actual model/effort. Reclassify when evidence shows underestimated difficulty. |
| Working code is not enough if the app still looks wrong | Repeated Greenland, US/Canada, coast, export-label, and published-history complaints; “Still not seeing it” | Verify the actual checkout, server, dataset, render path, and user-visible workflow. A passing unit test does not prove the live feature. |
| Features and names change frequently | Border drawing is introduced then removed; history is gated; Curious Utilities/Carta Datum become Magna Opera/Terra Cognita | Isolate optional features and brand references. Preserve saved-state identifiers unless a migration is required. |
| Brand guidance is duplicated and evolves | Angular M/O root package and later Arched Pages concept 03 guide coexist | Add an explicit profile/version registry. Separate parent identity, product identity, UI tokens, data colors, and copy. |
| You prefer action with bounded investigation | Requests to implement directly, stop asking to proceed, avoid unrelated refactors, and eliminate wasteful loops | Small plans, bounded corrective attempts, evidence-based escalation, and no routine approval requests within authorized scope. |
| You already explored orchestration products | Forge and VibePM specifications call for task breakdown, provider routing, budgets, and completion evidence | Start with native desktop delegation plus shared instructions. Do not build another platform to obtain basic instruction consistency. |

## Current instruction findings

`~/.codex/AGENTS.md` is empty. The inspected Coding/Magna Opera roots and `~/.claude` contained no named `AGENTS.md` or `CLAUDE.md` in the non-worktree file scan. Existing project docs and brand packages contain useful instructions, but these named entry points are not consistently present. This finding is limited to the inspected paths and scan exclusions.

The Codex configuration snapshot uses `gpt-6.1-sol` with `high` effort and has no custom `agents` table. That is a current configuration observation, not evidence about the model used for every historical turn. Claude's inspected settings contained no explicit model routing fields. The standalone Claude executable was not on this shell's PATH; desktop may use its own bundled runtime.

## Design findings

Both copies of the Arched Pages guide under `Documents/Magna Opera` have identical checked guide, stylesheet, mark, and font-CSS hashes. Their duplication is currently redundant rather than contradictory. The older root brand guide describes a different angular M/O geometry and instructs agents to use its root assets. The later prompt selects concept 03, Arched Pages. The bundled profile identifies this choice explicitly rather than blending the guides.

Existing reusable choices include blue-and-neutral light/dark themes, Geist and IBM Plex Mono, semantic `--mo-*` CSS tokens, compatibility aliases for `--cu-*`, and local fonts. The original purple-to-orange mark has a specific identity role. Its gradient should not automatically become chart, control, or status colors.

Copy needs its own source of truth: an earlier guide says “A Magna Opera project,” while a later Terra Cognita prompt asks for “A Magna Opera product.” Parent-site copy should stay honest about a personal portfolio. A product record should choose the wording and verified destinations explicitly.

## Architecture implications

Terra Cognita's shared store, timeline, import/export, and 2D/3D renderer contracts should be candidate protected boundaries. The current docs identify `MapView`, `GlobeView`, geography preparation, and shared capture/focus behavior. This is a proposed contract list to validate against current code, not a new blanket freeze on those files.

Optional features should depend on those boundaries through adapters. Projection algorithms, data providers, importer processing, visual themes, country detail providers, and export encoders can become replacement points where useful. Do not introduce an abstraction for every small helper.

## Unresolved choices

- Hot-swapping is resolved: development-time replacement with safe upgrades, as confirmed in this conversation.
- Permanent central folder location and first pilot repository. The recommended pilot is Terra Cognita because it already exposes these issues and contains reusable tokens/contracts.
- Exact model availability and subscription tiers. Use the available desktop model selectors and inspect actual spawned models before treating the examples as validated.

## Review evidence anchors

- Aug 29: shared brand variables and editable future website, thread `01a05004-2715-7fd2-81dd-4721af9b5558`.
- Aug 30–31: concise context-agnostic handoffs, thread `01a05481-7543-7173-a4c3-45a7c92f1c8b`.
- Sep 1: dense-prompt correction and mixed bug/feature request, thread `01a05af8-1c1d-7b72-a0a8-925d923de71a`.
- Sep 2: replaceable architectures and bounded orchestration, thread `01a06478-67d6-7131-aa84-19784ec2f70c`.
- Sep 20–23: source-preserving rebrand and later Arched Pages selection, threads `01a0c106-e64a-7783-8857-b519742f7d4e` and `01a0bfaf-1063-7311-881e-cf866dd066ce`.
- Sep 23/25: model corrections, threads `01a0d0b6-9ab9-7062-8d9b-0844696935f9` and `01a0da25-837c-7cd0-801f-bfc4eb25240e`.
- Sep 27: active-path/visible-behavior follow-ups in imported Claude worktree conversations and Terra Cognita import threads.

Earlier memory notes helped locate VibePM/Forge context; current prompts and files provided the findings above. Historical implementation completion was not reverified for this review.
