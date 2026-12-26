# Calvin's agent coding system — proposed starter

Prepared October 1, 2026. Priority: quality, then speed, then subscription usage. Targets: Codex desktop and Claude Code's desktop Code tab. This folder is a reviewable starter; it has not been installed into your global settings or existing projects.

## Recommendation

Use one central, versioned guidance folder and a small project-specific entry point in each repository. Classify every request, split mixed requests into independently verifiable tasks, and delegate only when useful. Keep architecture contracts stable, implementations replaceable, and design decisions explicit.

Suggested permanent home: `~/Documents/Coding/agent-system/`. The folder is documentation and assets; it is not another application or a new orchestration platform.

```text
agent-system/
  README.md
  HISTORY-REVIEW.md
  guidance/
    WORKFLOW.md
    ROUTING.md
    ARCHITECTURE.md
    DESIGN.md
  design/
    ACTIVE.md
    magna-opera/2026-10-01/
      PROFILE.md
      COPY.md
      SOURCE-MANIFEST.json
      assets/                 # existing tokens, marks, local fonts and licenses
  project-template/
    AGENTS.md
    CLAUDE.md
    .agent/
      PROJECT.md
      TASKS.md
      MODULE.md
      DESIGN-LOCK.md
  adapter-examples/
    codex/                    # TOML configurations, not Markdown
    claude/                   # Markdown subagents with YAML model settings
```

## How the two apps use it

Codex discovers global and project `AGENTS.md` instruction files. Keep the project entry point small and tell it which relevant guidance documents to read. Ordinary Markdown links do not automatically load every linked file. [OpenAI instructions documentation](https://learn.chatgpt.com/docs/agent-configuration/agents-md).

Claude Code can import `AGENTS.md` through a `CLAUDE.md` containing `@AGENTS.md`. This works across versions that differ in native `AGENTS.md` support. Imports load context immediately, so import the small entry point rather than the entire design library. [Claude instruction documentation](https://code.claude.com/docs/en/memory).

The shared Markdown defines routing policy. Codex model overrides also use native configuration or explicit subagent requests; custom Codex agents use TOML. Claude custom subagent Markdown uses a `model` frontmatter field. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [Claude subagents](https://code.claude.com/docs/en/sub-agents).

Use native delegation inside whichever app owns the current task. An OpenAI model running in Codex does not become a Claude worker simply because a Markdown table names one. Automatic cross-provider execution would require another integration layer. For now, move an explicit task and handoff between the two desktop apps when useful. Do not assume subscription access is interchangeable with API billing or an unrestricted third-party model endpoint.

## Adoption order

1. Choose a permanent home for this central folder. Fill the template's hub location and project facts.
2. Pilot the entry points in Terra Cognita first. Inspect and merge any existing instructions; never overwrite them blindly. Verify both apps can read the selected hub documents.
3. Fill the core contract list and actual verification commands from the repository. Use existing architecture rather than migrating to a generic framework.
4. Adopt the bundled design snapshot, or explicitly select another profile. Keep runtime assets in each project at relative paths. Record the version and hashes in `DESIGN-LOCK.md`.
5. Add only the native worker configurations you need. The supplied examples require a compatibility check in your installed desktop runtime and confirmation that the requested model is available on your plan.
6. Try roughly ten representative tasks: UI position, copy, CSV parsing, timeline export, renderer defect, import publication, design update, and an ambiguous feature request. Record actual model, retries, time, visible behavior, and any available usage figures. Tune routes from this evidence.

## Your hot-swap goal

Confirmed scope: easy replacement during development and safe upgrades. Use a modular application with stable interfaces and adapters. Runtime plugin loading is outside this starter's scope.

“Anything can change without breaking the app” is a goal to support with boundaries and checks, not a guarantee Markdown can enforce. A replacement must preserve the relevant contract or ship a coordinated migration. Core implementations can evolve too; their compatibility guarantees require more deliberate changes.

## Design changes

Update a central profile by creating a new version, then explicitly upgrade the projects that should adopt it. A change to `design/ACTIVE.md` recommends a profile for new work; it does not silently change existing app builds. Shared palette changes are relatively simple. A complete redesign may also need layout, component, interaction, and copy changes.

The existing Arched Pages profile is included as a proposed baseline because your latest brand-selection prompt chose concept 03. Existing apps may still use the earlier angular M/O mark. Both are valid historical artifacts; an active-profile record prevents the agent from guessing which one you mean.

## Evidence and limitations

Read [HISTORY-REVIEW.md](HISTORY-REVIEW.md) for the observed prompt patterns and scope. This starter has been checked for file references and configuration syntax. It has not been exercised as a live delegated coding workflow or used to rebrand an app. Exact Claude plan/model entitlements were not inspected. No cost savings or correctness advantage is claimed without a pilot.
