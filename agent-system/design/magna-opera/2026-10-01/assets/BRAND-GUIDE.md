# Magna Opera app brand guide - Arched Pages

## Selected mark

Concept 03, Arched Pages, is the selected mark: a geometric open-book M with a restrained inner page fold and sixteen attached rectangular rays. The eight long and eight short rays alternate around the mark. No spine, pillars, or foundation.

The SVG opens in its rotated resting pose. On hover or keyboard focus, the rays rotate to centered vertical/horizontal alignment while alternating rays extend and shorten from their inner bases. The O ring remains visible in the resting and hovered mark. Honor reduced-motion preferences. For application controls and compact placements, use the same geometry as a static mark; hover effects are progressive enhancement.

## Logo files

- `logo-original.svg`: original Magna Opera purple-to-orange identity.
- `logo-app-light.svg`: blue rays and O with ink book shape for light mode.
- `logo-app-dark.svg`: lighter blue rays and white book shape for dark mode.

Keep the square 512 × 512 viewBox and proportions. Use the app-mode mark for compact navigation and controls. Use the original gradient mark in About, welcome, and parent-affiliation placements. Do not recolor text, controls, maps, charts, or data to match the gradient.

## App palette

| Role | Light | Dark |
| --- | --- | --- |
| Background | `#F4F2EA` | `#111417` |
| Surface | `#FCFBF7` | `#191E24` |
| Text | `#171A18` | `#F0F3F7` |
| Muted text | `#656A64` | `#AAB2BC` |
| Accent, rays and O | `#2F6FED` | `#6EA8FF` |
| Accent hover | `#245CCC` | `#8ABAFF` |
| Borders | `#D4D2C9` | `#343D47` |

Load `colors.css`; use its semantic `--mo-*` variables for interface roles. Existing Curious Utilities `--cu-*` consumers may load `compatibility/cu-aliases.css` after it. Preserve the host app’s theme preference and first-paint behavior.

## Type and motion

Use bundled Geist for interface and headings and IBM Plex Mono for data, code, and compact metadata. Keep local fallbacks and avoid remote font requests. Provide visible keyboard focus. The mark uses a 420 ms ray transition with a visible O ring; disable motion when `prefers-reduced-motion: reduce` is set. Static app marks remain the fallback for contexts without hover or focus.

## Product integration

Magna Opera is the parent brand; each app keeps its own name, product mark, navigation, and established behavior. Use “A Magna Opera project” as a quiet affiliation when appropriate. Do not invent a URL. Preserve routes, data, saved work, exports, accessibility, offline behavior, and feature gates. Do not change the parent website as part of app branding.
