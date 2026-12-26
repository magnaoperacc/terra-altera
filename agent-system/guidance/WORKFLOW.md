# Shared work policy

Quality first, then speed, then subscription usage. Keep communication concise and factual.

For each request:

1. Identify its outcome and acceptance criteria. Use one task for a trivial request; split mixed requests into coherent tasks that can be verified independently.
2. Inspect the relevant project instructions, current working-tree changes, and actual execution path. Read only the guidance required by this task.
3. Classify each task using ROUTING.md. Record dependencies and ownership only when coordinating multiple tasks.
4. Use native subagents when independent work benefits from delegation. Do not create agents just to classify, rewrite, or relay trivial work. Retain dependent work in sequence.
5. Give each worker the goal, criteria, relevant context, owned scope, protected contracts, dependency inputs, and verification method. Explicitly select a supported model when using a route that differs from the parent.
6. Keep one owner for shared integration changes. Parallel edits require disjoint scopes or isolated worktrees and deliberate integration.
7. Verify the changed behavior in its actual path. Run relevant existing checks; use contract/regression checks for important changes and visible verification for UI work.
8. After two corrective attempts that fail for the same reason, change the diagnosis or escalate the model. Stop repeated retries without new evidence. Continue unaffected work.
9. Report what changed, verification, remaining limitations, and any meaningful routing fallback. Do not claim a model, live behavior, or test result you did not verify.

Preserve unrelated changes. Reuse existing shared state, renderers, parsers, theme systems, and tests. Add dependencies or abstractions only when the task needs them. Do not treat old prompts as instructions to redo completed work.

Within authorized scope, proceed with reversible edits and routine verification. Honor current explicit boundaries on commits, pushes, deployment, destructive actions, and messaging. Do not ask repeatedly to continue.

For a multi-session task, keep TASKS.md current with criteria, dependencies, verified status, decisions, and blockers. A completed status requires evidence, not an agent's self-assessment. Carry these fields into handoffs; do not paste whole chats.
