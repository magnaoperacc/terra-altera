# Project agent instructions

Read `.agent/PROJECT.md` for this repository's scope, hub location, core contracts, and verification commands. Resolve the selected central guidance paths from that file. If external guidance is inaccessible, use the local project facts and report the gap rather than inventing rules.

Classify each request by difficulty. Keep trivial work as one task; split mixed requests into independently verifiable tasks with explicit dependencies. Use native subagents when independent work benefits from delegation, and explicitly select available models using the central ROUTING.md policy. Keep one owner for shared integration changes. Record actual models when observable; do not claim routing happened from a table alone.

Read hub `guidance/WORKFLOW.md` and `guidance/ROUTING.md` for coding tasks. Read `guidance/ARCHITECTURE.md` for implementation changes and `guidance/DESIGN.md` plus the pinned design profile for UI/copy changes. Read only relevant deeper references.

Inspect relevant code and working-tree changes before edits. Extend existing shared contracts and theme systems, preserve unrelated work, and verify the actual running path. Proceed within authorized scope; honor the current task's explicit limits. Report results concisely with verification and meaningful limitations.

For substantial work, keep `.agent/TASKS.md` current. Stop identical retry loops after two failed corrections; change diagnosis or escalate. Existing-project behavior and current explicit user instructions take precedence over generic templates.
