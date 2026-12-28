import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { buildSite, markdown } from '../magnaopera-site/build.mjs';

const folder = new URL('../magnaopera-site/public/', import.meta.url);
const site = buildSite();

// Cloudflare uploads public/ as it is, so a page edited without a build would not change.
for (const [name, html] of Object.entries(site)) {
  assert.ok(existsSync(new URL(name, folder)), `${name} is missing: run npm run build:site`);
  assert.equal(readFileSync(new URL(name, folder), 'utf8'), html, `${name} is out of date: run npm run build:site`);
}
const published = readdirSync(folder, { recursive: true }).map((name) => name.replaceAll('\\', '/')).filter((name) => name.endsWith('.html'));
assert.deepEqual(published.sort(), Object.keys(site).sort(), 'every published page has a source');
console.log('PASS Magna Opera pages match their sources');

for (const [name, html] of Object.entries(site)) {
  assert.ok(!html.includes('{{') && !html.includes('undefined'), `${name} has an unfilled value`);
  assert.equal(html.match(/<h1[ >]/g).length, 1, `${name} has one main heading`);
  for (const [, link] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    const [path, id] = link.split('#');
    const page = path === '/' ? 'index.html' : `${path.slice(1)}.html`;
    assert.ok(site[page] || existsSync(new URL(path.slice(1), folder)), `${name} links to missing ${link}`);
    if (id) assert.ok(site[page].includes(`id="${id}"`), `${name} links to missing ${link}`);
  }
}
console.log('PASS Magna Opera links lead somewhere');

assert.equal(markdown('## A\n\n- **b** `c<d`\n- [e](f)\n\ng'), '<h2>A</h2>\n<ul>\n<li><strong>b</strong> <code>c&lt;d</code></li>\n<li><a href="f">e</a></li>\n</ul>\n<p>g</p>');
console.log('PASS change logs become pages');
