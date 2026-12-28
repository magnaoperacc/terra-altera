// Puts every page in pages/ inside the shared header and footer, and turns the
// change logs into pages. Run it after editing, and commit what it writes to
// public/: Cloudflare only uploads that folder and does not run this.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(join(here, path), 'utf8');

const IMAGES = {
  home: 'The Magna Opera sun rising over a blue globe, with the words Great Works is my MO.',
  'terra-cognita': 'A 3D globe with countries colored by life expectancy.',
  'terra-altera': 'A flat alternate history map beside the same map on a 3D globe.'
};

// Terra Cognita's change log belongs to its own repository; this is a copy.
const CHANGELOGS = [
  { path: 'terra-cognita/changelog', project: 'terra-cognita', name: 'Terra Cognita', file: 'changelogs/terra-cognita.md' },
  { path: 'terra-altera/changelog', project: 'terra-altera', name: 'Terra Altera', file: '../CHANGELOG.md' },
  { path: 'changelog', project: '', name: 'Magna Opera site', file: 'CHANGELOG.md' }
];
// Links between the change log files, as they should read on the site.
const SITE_LINKS = {
  'https://github.com/magnaoperacc/terra-altera/blob/main/CHANGELOG.md': '/terra-altera/changelog',
  'https://github.com/magnaoperacc/terra-cognita/blob/main/CHANGELOG.md': '/terra-cognita/changelog',
  'magnaopera-site/CHANGELOG.md': '/changelog'
};
const PROJECTS = { 'terra-cognita': 'Terra Cognita', 'terra-altera': 'Terra Altera' };

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (text) => escape(text)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => `<a href="${SITE_LINKS[href] || href}">${label}</a>`);

/** The few kinds of Markdown the change logs use: headings, lists and paragraphs. */
export function markdown(text) {
  const out = [];
  let list = false;
  for (const line of text.split('\n')) {
    const item = line.match(/^- (.*)/), heading = line.match(/^(#{2,4}) (.*)/);
    if (list && !item) { out.push('</ul>'); list = false; }
    if (item) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li>${inline(item[1])}</li>`);
    } else if (heading) out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('\n');
}

const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

function crumbs(path) {
  const project = path.split('/')[0];
  if (path.startsWith('blog/')) return '<p class="crumbs"><a href="/blog">Blog</a></p>\n';
  if (!PROJECTS[project]) return '';
  const parent = path === project ? '' : ` <span aria-hidden="true">/</span> <a href="/${project}">${PROJECTS[project]}</a>`;
  return `<p class="crumbs"><a href="/projects">Projects</a>${parent}</p>\n`;
}

function layout({ path, title, description, image = 'home', scripts = '', type = 'website', main }) {
  const url = `https://magnaopera.cc/${path === 'index' ? '' : path}`;
  const section = path.startsWith('blog') ? 'blog' : path === 'projects' || PROJECTS[path.split('/')[0]] ? 'projects' : path;
  const tab = (id, label) => `<a href="/${id}"${path === id ? ' aria-current="page"' : section === id ? ' aria-current="true"' : ''}>${label}</a>`;
  return `<!DOCTYPE html>
<!-- Written by build.mjs. Edit pages/ instead. -->
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${description}">
<meta name="theme-color" content="#f4f2ea" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#111417" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Magna Opera">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://magnaopera.cc/og/${image}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${IMAGES[image]}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@magnaoperacc">
<link rel="canonical" href="${url}">
<script>
  // Before first paint, so a saved choice never flashes the other theme.
  try { const t = localStorage.getItem('mo-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch {}
</script>
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/fonts/fonts.css">
<link rel="stylesheet" href="/colors.css">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${main.includes('id="mark"') ? '' : read('parts/mark.html')}
<header class="top band">
  <a class="brand" href="/"><svg viewBox="0 0 512 512" width="40" height="40" aria-hidden="true"><use href="#mark"/></svg>Magna Opera</a>
  <nav aria-label="Main">
    ${tab('projects', 'Projects')}
    ${tab('blog', 'Blog')}
    ${tab('about', 'About')}
    <button id="theme" type="button" hidden>
      <svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/></svg>
      <svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>
    </button>
  </nav>
</header>

<main id="main">
${main.trim()}
</main>

<footer class="band">
  <h2>Great Works is my MO.</h2>
  <ul>
    <li><a href="https://github.com/magnaoperacc" rel="me">GitHub</a></li>
    <li><a href="https://x.com/magnaoperacc" rel="me">X</a></li>
    <li><a href="https://www.linkedin.com/in/calvin-carpenter-19b660231/" rel="me">LinkedIn</a></li>
  </ul>
  <p>Magna Opera, by Calvin Carpenter. <a href="/changelog">Site change log</a></p>
</footer>
<script src="/theme.js"></script>
${scripts.split(' ').filter(Boolean).map((src) => `<script src="/${src}"></script>\n`).join('')}</body>
</html>
`;
}

/** Settings from the comment at the top of a page, and the rest of it. */
function parse(path, text) {
  const [, head, body] = text.match(/^<!--\n([\s\S]*?)\n-->\n([\s\S]*)$/);
  const settings = Object.fromEntries(head.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
  return { path, ...settings, body };
}

/** Every page of the site, as { 'about.html': '<!DOCTYPE html>…' }. */
export function buildSite() {
  const names = readdirSync(join(here, 'pages'), { recursive: true }).map((name) => name.replaceAll('\\', '/')).filter((name) => name.endsWith('.html')).sort();
  const pages = names.map((name) => parse(name.slice(0, -5), read(`pages/${name}`)));

  // A page with a date is a post. Posts under blog/ are announcements.
  const posts = pages.filter((page) => page.date).sort((a, b) => b.date.localeCompare(a.date) || a.order - b.order);
  const list = (chosen, level) => `<ul class="posts">
${chosen.map((post) => `  <li><h${level}><a href="/${post.path}">${post.title}</a></h${level}><p>${post.description}</p><p class="meta"><time datetime="${post.date}">${longDate(post.date)}</time></p></li>`).join('\n')}
</ul>`;
  const fill = (body) => body.replace(/\{\{posts ([\w-]+) (\d)\}\}/g, (_, folder, level) => {
    const chosen = posts.filter((post) => folder === 'projects' ? !post.path.startsWith('blog/') : post.path.startsWith(`${folder}/`));
    if (!chosen.length) throw new Error(`No posts in ${folder}`);
    return list(chosen, level);
  });

  const out = {};
  for (const page of pages) {
    const main = page.date
      ? `<article class="post band">
${crumbs(page.path)}<header>
<h1>${page.title}</h1>
<p class="meta">${page.path.startsWith('blog/') ? 'Announcement' : 'Project post'}, <time datetime="${page.date}">${longDate(page.date)}</time></p>
</header>
${page.body.trim()}
</article>`
      : fill(page.body).replace('{{crumbs}}\n', crumbs(page.path));
    out[`${page.path}.html`] = layout({ ...page, title: page.date ? `${page.title}, by Magna Opera` : page.title, type: page.date ? 'article' : 'website', main });
  }

  for (const log of CHANGELOGS) {
    const others = CHANGELOGS.filter((other) => other !== log).map((other) => `<a href="/${other.path}">${other.name}</a>`).join(' and ');
    out[`${log.path}.html`] = layout({
      path: log.path, image: log.project || 'home',
      title: `${log.name} change log`,
      description: `What changed in ${log.project ? log.name : 'the Magna Opera site'}, newest first.`,
      main: `<article class="post log band">
${crumbs(log.path)}<header>
<h1>${log.name} change log</h1>
</header>
${markdown(read(log.file).replace(/^# .*\n/, ''))}
<p class="meta">Other change logs: ${others}.</p>
</article>`
    });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = buildSite();
  for (const [name, html] of Object.entries(site)) {
    const target = join(here, 'public', name);
    if (existsSync(target) && readFileSync(target, 'utf8') === html) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html);
    console.log(`Wrote public/${name}`);
  }
}
