// Post-build step that packages the single-file interactive viewer shell
// (without the 10 MB present-day Earth TopoJSONs) into `dist/viewer-shell.html`
// so the web app can export standalone read-only interactive HTML artifacts
// with 100% 2D MapView + 3D GlobeView feature parity.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = resolve(root, 'dist-viewer/index.html');
let html = readFileSync(srcPath, 'utf8');

const inlineAsset = (path, mime) => `data:${mime};base64,${readFileSync(resolve(root, path)).toString('base64')}`;
html = html
  .replace(/\.?\/favicon\.svg/g, inlineAsset('public/favicon.svg', 'image/svg+xml'))
  .replace(/\.?\/favicon\.ico/g, inlineAsset('public/favicon.ico', 'image/x-icon'))
  .replace(/\.?\/favicon-32\.png/g, inlineAsset('public/favicon-32.png', 'image/png'))
  .replace(/\.?\/favicon-16\.png/g, inlineAsset('public/favicon-16.png', 'image/png'))
  .replace(/\.?\/apple-touch-icon\.png/g, inlineAsset('public/apple-touch-icon.png', 'image/png'));

const outPath = resolve(root, 'dist/viewer-shell.html');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html);
rmSync(resolve(root, 'dist-viewer'), { recursive: true, force: true });
console.log(`WROTE ${outPath} (${(html.length / 1048576).toFixed(2)} MB)`);
