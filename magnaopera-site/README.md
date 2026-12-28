# Magna Opera site

The static portfolio site for magnaopera.cc. There is no build step.

| Page | File |
| --- | --- |
| Home, with the spinning globe and both demos | `public/index.html`, `public/hero-globe.js` |
| Terra Cognita, with demo | `public/terra-cognita.html`, `public/cognita-demo.js` |
| Terra Altera, with demo | `public/terra-altera.html`, `public/altera-demo.js` |
| About and work history | `public/about.html` |

The header and footer are repeated in each page, so change them in all four.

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
