# Magna Opera homepage

The static portfolio site for magnaopera.cc. There is no build step: edit `public/index.html` and `public/site.css`.

Preview it locally:

```bash
npx serve magnaopera-site/public
```

Deploy it from this folder with `npx wrangler deploy`. It deploys as its own Worker (`magna-opera`) and serves `magnaopera.cc` and `www.magnaopera.cc`. Pushing to GitHub does not deploy it.

Colors, fonts and the logo are copies from `agent-system/design/magna-opera/2026-10-01/`.
