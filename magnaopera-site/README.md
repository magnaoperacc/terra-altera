# Magna Opera site

The site at magnaopera.cc: the projects, a blog and announcements board, change logs, and an About page.

## Change a page

1. Edit the page in `pages/`. Do not edit the HTML in `public/`, because the next build replaces it.
2. Run `npm run build:site` from the repository root.
3. Commit both. Cloudflare uploads `public/` as it is and does not run the build. `npm test` fails if you forget.

| What | Where |
| --- | --- |
| Header, footer and page settings | `build.mjs` |
| Home, Projects, Blog, About and the project pages | `pages/*.html` |
| Announcements | `pages/blog/` |
| Posts about a project, shown on its page | `pages/terra-cognita/`, `pages/terra-altera/` |
| Styles, scripts, pictures and demo data | `public/` |

## Add a post

Add a file such as `pages/blog/my-news.html`. Its name becomes the address, `/blog/my-news`. Start it with:

```html
<!--
title: My news
description: One sentence, shown in the list of posts.
image: terra-cognita
date: 2026-12-28
order: 1
-->
```

`image` is a picture in `public/og/`, without `.png`. `order` decides which comes first among posts with the same date. The build adds the post to the blog, the homepage and the project pages by itself.

## Change logs

- Terra Altera: `CHANGELOG.md` at the repository root.
- This site: `magnaopera-site/CHANGELOG.md`.
- Terra Cognita: `CHANGELOG.md` in the Terra Cognita repository. Copy it to `changelogs/terra-cognita.md` when it changes.

Preview it locally:

```bash
npx serve magnaopera-site/public
```

Merging to `main` deploys it. Cloudflare Workers Builds runs `npx wrangler deploy` in this folder as its own Worker (`magna-opera`), which serves `magnaopera.cc` and `www.magnaopera.cc`. Only changes inside `magnaopera-site/` start a deploy.

## Demo data

- `data/world-bank.json`: Terra Cognita's World Bank snapshot (World Development Indicators, CC BY 4.0), rounded to three significant figures.
- `data/countries.json`: Natural Earth 1:110m countries, public domain.
- `data/*.png` and `data/worlds.json`: territories detected and extracted by Terra Altera from its CC0 example maps. Each pixel's gray level divided by 20 is a territory id. Territory names were added by hand.
- `vendor/`: d3-array and d3-geo, ISC license.

`og/` holds the images shown when a page is shared. Colors, fonts and the logo are copies from `agent-system/design/magna-opera/2026-10-01/`.
