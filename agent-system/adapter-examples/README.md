# Native routing examples — inspect before installing

These configurations demonstrate real model selection fields; they are not active in your apps. Copy only compatible definitions into a chosen project's `.codex/agents/` or `.claude/agents/`, after checking the installed runtime and model access. Never overwrite an existing definition blindly.

The central ROUTING.md is the routing source of truth. These files materialize three worker routes; if the mapping changes, update the adapter definitions too. A future small generator may produce them from one machine-readable registry, but it is not necessary for a first pilot. No generator or automatic sync is installed here.

Codex: current documentation describes standalone TOML custom agents with name, description, developer instructions, and optional explicit model/effort settings. Older releases may use a different configuration format. [Configuration source](https://learn.chatgpt.com/docs/agent-configuration/subagents).

Claude: custom subagent files use YAML frontmatter and a Markdown instruction body; `model` selects an alias or supported ID. [Configuration source](https://code.claude.com/docs/en/sub-agents). Alias targets can change, so record actual model when observable and pin exact IDs when reproducibility warrants it.

The worker descriptions help select roles but do not enforce a deterministic classifier. The main agent follows the shared policy, passes a bounded task brief, selects a route, and checks the actual execution. Instruction files guide behavior; native configuration, permissions, tests, and evidence provide concrete controls.

Worker brief:

```text
Goal:
Acceptance criteria:
Difficulty and reason:
Project/checkout and relevant files:
Owned write scope (or read-only):
Protected contracts:
Dependency inputs:
Design profile, if relevant:
Required verification:
Return: result, evidence, unresolved items, actual model if observable.
```

Start with at most two independent workers. Increase only when useful. Keep shared integration and final acceptance with the main agent. For a trivial request, use the current agent directly.
