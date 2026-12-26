# Difficulty and model routing

This is a proposed quality-first policy, not a measured ranking. Check available desktop models and runtime support before selecting an explicit ID. Keep mappings here rather than scattering model names through project rules.

| Level | Task characteristics | Codex starting route | Claude starting route |
| --- | --- | --- | --- |
| D0 — direct | Lookup, formatting, deterministic conversion, no uncertain judgment | Current agent/tools; no extra model call | Current agent/tools; no extra model call |
| D1 — bounded | Mechanical change with clear scope and objective check | `gpt-6-luna`, supported low/medium effort | `haiku` |
| D2 — ordinary | Familiar feature or bug, limited interactions | `gpt-6.1-sol`, medium | `sonnet` |
| D3 — difficult | Uncertain cause, shared-state behavior, rendering/performance, multiple modules | `gpt-6.1-sol`, high | `opus` |
| D4 — consequential | Core contracts, migrations, security-sensitive behavior, high uncertainty or recovery cost | `gpt-6-astra` if available, supported effort; otherwise Sol high or above | `opus`, supported higher effort where appropriate |

Suggested main coordinator: Sol/high in Codex; Sonnet or Opus in Claude depending on the prompt. Avoid routing a simple task through an expensive coordinator and another worker solely for economy: that can increase total work. The current coordinator handles trivial tasks directly. Use a lighter configured worker when it can actually reduce overhead without compromising verification.

Difficulty is the highest relevant level across uncertainty, coupling, reasoning demands, and verification burden. Apply a risk floor: core contract/storage migration/security changes are D4 even if the code edit is short. Research involving uncertain historical interpretation is D3/D4; file extraction can be D0/D1. UI positioning can be D1, but diagnosing a missing update across worktrees can become D3.

Only downgrade when scope is proven bounded, criteria are objective, and consequences are small. Escalate when a clear task becomes ambiguous, a worker cannot justify its diagnosis, evidence contradicts its output, or two attempts fail without resolving the cause. Do not retry every possible model. Report unavailable routes and use the strongest suitable available route for consequential work.

For each substantial/delegated task, record:

```text
Task | Criteria | Dependencies | Owner/scope | Difficulty and reason
Requested provider/model/effort | Actual provider/model/effort (or unverified)
Result | Verification evidence | Retry/escalation reason
```

Native subagents stay inside the selected app/provider workflow. For a cross-app handoff, prepare a compact task brief and let the chosen desktop app execute it. Do not claim automatic cross-provider routing until a real connector exists and has been verified.

Use a small pilot to revise these mappings. Measure completion, regressions, corrective attempts, wall time, and available usage observations. Do not infer subscription savings from model names or token counts alone.
