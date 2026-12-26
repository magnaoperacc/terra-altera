# Agent design integration

The central design folder is the authoring source. Each project chooses a profile and pins a local copy for builds. Read the project's DESIGN-LOCK.md first, then that profile's PROFILE.md and COPY.md. Read token/component examples only for the relevant UI task.

## Central source

Keep profiles versioned: identity assets, semantic tokens, typography, spacing, components, interaction rules, copy, licenses, and approved examples. ACTIVE.md identifies the default for new work. Never let the agent choose a logo/profile based on folder names or modification times.

Keep parent identity separate from product identity. Brand names and semantic token names are not core storage keys. Preserve existing `--mo-*` names for compatibility if a future brand changes; adapt semantic roles rather than performing a blind rename of everything.

## Project integration

Copy required assets to a project-relative directory, or adopt a versioned package when multiple projects warrant it. Record source version and hashes. Runtime code must not import `~/Documents/...`, use a central-folder symlink, or depend on an external mutable `latest` folder. The central guidance path is an agent-development reference only.

Map the project's existing theme/component system to semantic roles. Prefer `background`, `surface`, `text`, `accent`, `border`, and feedback roles over raw palette values scattered through components. Keep charts/maps' semantic scales independent from identity artwork.

Reuse component/state patterns and theme persistence. Define any missing component states and layout/interaction rules alongside examples as real products evolve. A logo/palette guide alone is not a complete design system.

Copy records define exact product names, affiliation wording, verified links, descriptions, action labels, error/empty states, and tone. Do not invent features, URLs, handles, traction, company structure, or team claims. Mark missing facts explicitly.

## Design acceptance

Check changed screens in light, dark, and system themes, mobile/desktop layouts, keyboard focus, loading/empty/error states, and reduced motion where relevant. Confirm local fonts/assets, data readability, and actual user flow. A style rule in Markdown is guidance; tokens/components and verification make it concrete.

## Upgrades

Create a new central version. Describe changes and compatibility. Upgrade a chosen project deliberately, update its lock and local assets, and verify its views. Keep old versions recoverable. A global profile change does not authorize unrequested redesigns of all apps.
