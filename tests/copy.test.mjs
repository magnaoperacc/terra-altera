// Copy buttons: clipboard helper, reusable controls, and where they appear.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { copyText } from '../src/copyText.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const SAMPLE = 'code,value\nUSA,1\n';

// Exact text, including newlines, goes to the clipboard API.
{
  const written = [];
  const ok = await copyText(SAMPLE, {
    navigator: { clipboard: { writeText: async (text) => { written.push(text); } } }
  });
  assert.equal(ok, true);
  assert.deepEqual(written, [SAMPLE]);
}

// When the Clipboard API is missing, a selected textarea is copied instead.
{
  let selected = '';
  let removed = false;
  const area = {
    value: '',
    style: {},
    setAttribute() {},
    select() { selected = this.value; },
    remove() { removed = true; }
  };
  const ok = await copyText(SAMPLE, {
    navigator: {},
    document: {
      body: { appendChild() {} },
      createElement: () => area,
      execCommand: (cmd) => cmd === 'copy' && selected === SAMPLE
    }
  });
  assert.equal(ok, true);
  assert.equal(area.value, SAMPLE);
  assert.equal(removed, true);
}

// A rejected Clipboard API still tries the fallback, and copies the same text.
{
  let selected = '';
  const area = {
    value: '',
    style: {},
    setAttribute() {},
    select() { selected = this.value; },
    remove() {}
  };
  const ok = await copyText('https://example.test/m/abc', {
    navigator: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    document: {
      body: { appendChild() {} },
      createElement: () => area,
      execCommand: (cmd) => cmd === 'copy' && selected === 'https://example.test/m/abc'
    }
  });
  assert.equal(ok, true);
}

{
  const ok = await copyText('x', { navigator: {}, document: null });
  assert.equal(ok, false);
}

console.log('PASS copyText writes exact text and falls back');

const vite = await createServer({
  configFile: false,
  root: new URL('..', import.meta.url).pathname,
  plugins: [react()],
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error'
});

try {
  const { CopyButton, CopyableBlock } = await vite.ssrLoadModule('/src/ui/common/CopyButton.jsx');

  const button = renderToStaticMarkup(createElement(CopyButton, { text: SAMPLE }));
  assert.match(button, /aria-label="Copy"/);
  assert.match(button, /aria-live="polite"/);
  assert.match(button, /<svg[\s\S]*clipboard|copy-icon/i);
  assert.doesNotMatch(button, /Copied/);

  const block = renderToStaticMarkup(createElement(CopyableBlock, { text: SAMPLE }, createElement('pre', null, SAMPLE)));
  assert.match(block, /class="[^"]*copyable-block/);
  assert.match(block, /aria-label="Copy"/);
  assert.match(block, /<pre>code,value/);
  assert.match(block, /USA,1/);

  const inline = renderToStaticMarkup(createElement(CopyableBlock, { text: 'npm run build:offline', inline: true }, createElement('code', null, 'npm run build:offline')));
  assert.match(inline, /copyable-block-inline/);
  assert.match(inline, /npm run build:offline/);

  console.log('PASS CopyButton and CopyableBlock render a Copy control');
} finally {
  await vite.close();
}

const support = read('src/site/Support.jsx');
assert.match(support, /CopyableBlock/);
assert.match(support, /code,value/);
assert.match(support, /GDP \(current US\$\),2020,2021,2022/);
assert.match(support, /npm run build:offline/);
// Decorative inline samples stay as plain <code>, with no copy control around them.
assert.match(support, /<code>color<\/code>/);
assert.match(support, /<code>\$1\.2T<\/code>/);
assert.doesNotMatch(support, /CopyableBlock[^>]*>[\s\S]{0,80}<code>color<\/code>/);

const home = read('src/site/Home.jsx');
assert.match(home, /<code>\.geojson<\/code>/);
assert.doesNotMatch(home, /CopyableBlock/);

const alignment = read('src/altera/AlignmentStage.jsx');
assert.match(alignment, /<code>2<\/code>/);
assert.doesNotMatch(alignment, /CopyableBlock/);

const admin = read('src/ui/panels/AdminPortal.jsx');
assert.match(admin, /CopyableBlock/);
assert.match(admin, /JSON\.stringify\(item\.value, null, 2\)/);

const app = read('src/App.jsx');
assert.match(app, /copyText/);
assert.match(app, /CopyableBlock/);
assert.match(app, /pendingShare/);
assert.match(app, /Copy shareable link|Copy link/);

const share = read('src/ui/panels/SharePanel.jsx');
assert.match(share, /Copy shareable link/);
assert.match(share, /Copy view-only link/);

const css = read('src/styles.css') + read('src/site/site.css');
assert.match(css, /\.copy-btn/);
assert.match(css, /\.copyable-block/);
assert.match(css, /min-width:\s*44px/);
assert.match(css, /min-height:\s*44px/);

console.log('PASS copy buttons sit on copyable samples, commands, admin JSON, and share links');
console.log('PASS decorative code is left without a copy button');
