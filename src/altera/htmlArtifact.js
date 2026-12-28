// ---------------------------------------------------------------------------
// Self-contained Read-Only Interactive HTML Artifact Exporter.
//
// Packages the active Terra Altera world (or current Studio map) — its exact
// vectorized regions, colors, fields, choropleth, timeline, points, layers,
// theme, projection, camera view, and optional rivers/lakes hydrography — into
// a single standalone `.html` file that runs offline with full 2D MapView +
// 3D GlobeView feature parity in locked read-only mode (no editing or adding).
// ---------------------------------------------------------------------------

/** Encode a Uint8Array to base64 safely in chunks (no call-stack limit). */
export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/** Gzip-compress any JSON-serializable object into a base64 string using Web Streams. */
export async function gzipJsonToBase64(obj) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'function') {
    const stream = new Blob([jsonBytes]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return { encoding: 'gzip', b64: bytesToBase64(new Uint8Array(buf)) };
  }
  return { encoding: 'plain', b64: bytesToBase64(jsonBytes) };
}

/** Escape HTML special characters for safe `<title>` embedding. */
function escapeHtml(text) {
  return String(text || 'Terra Altera Map')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Escape `</script` sequences inside embedded JS string literals. */
function safeInlineJson(value) {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}

/**
 * Build the inline boot `<script>` that sets `window.__ALTERA_ARTIFACT_LOCKED__`
 * synchronously and exposes `window.__ALTERA_ARTIFACT__` (plus optional
 * `window.__IDG_DATA__` hydrography for rivers & lakes) decoded lazily offline.
 */
export function buildArtifactBootScript(artifactEncoded, hydroEncoded = {}) {
  const payload = safeInlineJson(artifactEncoded);
  const hydro = safeInlineJson(hydroEncoded);
  return `<script data-altera-artifact="1">
(function () {
  window.__ALTERA_ARTIFACT_LOCKED__ = true;
  var ART = ${payload};
  var HYD = ${hydro};
  function decodePayload(entry) {
    var bin = atob(entry.b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (entry.encoding === 'gzip' && typeof DecompressionStream === 'function') {
      var ds = new DecompressionStream('gzip');
      return new Response(new Blob([bytes]).stream().pipeThrough(ds))
        .arrayBuffer()
        .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
    }
    return Promise.resolve(JSON.parse(new TextDecoder().decode(bytes)));
  }
  var artPromise = null;
  Object.defineProperty(window, '__ALTERA_ARTIFACT__', {
    configurable: true,
    get: function () { if (!artPromise) artPromise = decodePayload(ART); return artPromise; }
  });
  window.__IDG_DATA__ = window.__IDG_DATA__ || {};
  Object.keys(HYD).forEach(function (k) {
    var p = null;
    Object.defineProperty(window.__IDG_DATA__, k, {
      configurable: true,
      get: function () { if (!p) p = decodePayload(HYD[k]); return p; }
    });
  });
})();
</script>`;
}

/** Inject the boot script and page title into a single-file viewer HTML shell. */
export function injectArtifactIntoShell(shellHtml, bootScript, title) {
  let html = String(shellHtml || '');
  const safeTitle = escapeHtml(title || 'Terra Altera Interactive Map');
  if (/<title>[\s\S]*?<\/title>/i.test(html)) {
    // Function replacements: `$&` in a title is text, not a pattern.
    html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  }
  if (html.includes('<head>')) {
    html = html.replace('<head>', () => `<head>\n${bootScript}`);
  } else if (html.includes('</head>')) {
    html = html.replace('</head>', () => `${bootScript}\n</head>`);
  } else {
    html = `${bootScript}\n${html}`;
  }
  return html;
}

/**
 * Reconstruct a clean single-file viewer shell directly from the current
 * document when running inside an offline/single-file build (stripping large
 * present-day Earth `__IDG_DATA__` payloads and previous artifact scripts).
 */
function captureInlineDocumentShell() {
  if (typeof document === 'undefined') return null;
  const styles = [...document.querySelectorAll('head style')].map((el) => el.outerHTML);
  const favicons = [...document.querySelectorAll('head link[rel*="icon"]')].map((el) => el.outerHTML);
  const moduleScripts = [...document.querySelectorAll('script[type="module"]')].filter(
    (el) => !el.src && el.textContent && el.textContent.length > 1000
  );
  if (!moduleScripts.length) return null;
  const scriptHtml = moduleScripts.map((el) => `<script type="module">${el.textContent}</script>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Terra Altera</title>
${favicons.join('\n')}
${styles.join('\n')}
</head>
<body>
<div id="root"></div>
${scriptHtml}
</body>
</html>`;
}

/** Acquire the single-file interactive viewer HTML shell. */
async function loadViewerShellHtml() {
  // 1. Inside an offline single-file HTML (or an already-exported artifact), reuse the inline bundle directly!
  const inline = captureInlineDocumentShell();
  if (inline) return inline;

  // 2. Fetch the single-file viewer shell produced alongside the web build (`dist/viewer-shell.html`).
  const candidates = [
    new URL('./viewer-shell.html', window.location.href).href,
    new URL('/viewer-shell.html', window.location.origin).href
  ];
  for (const url of [...new Set(candidates)]) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const text = await res.text();
      if (text.includes('<div id="root">') && text.includes('<script type="module"')) {
        return text;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error('Interactive HTML viewer shell is unavailable. Run `npm run build` to generate viewer-shell.html.');
}

/**
 * Strip non-essential editor fields from `regions` so the embedded artifact
 * stays compact while retaining 100% of 2D/3D geometry, names, codes, colors,
 * areas, and notes.
 */
function serializeArtifactRegions(regions) {
  return (regions || []).map((r) => ({
    key: r.key,
    name: r.name,
    iso: r.iso,
    admin: r.admin,
    alteraId: r.alteraId,
    alteraColor: r.alteraColor,
    areaKm2: r.areaKm2,
    notes: r.notes || '',
    feature: r.feature
  }));
}

/**
 * Export the currently loaded map (uploaded Terra Altera world OR styled Earth
 * map) as a self-contained standalone read-only interactive `.html` artifact
 * with full 2D MapView + 3D GlobeView + projection + search + inspect parity.
 */
export async function exportInteractiveHtmlArtifact({
  title,
  world = null,
  regions = [],
  state = {},
  hydro = {}
}) {
  const shellHtml = await loadViewerShellHtml();
  const artifactTitle = title || world?.name || state.shareMeta?.title || 'Terra Altera Interactive Map';
  const cleanRegions = serializeArtifactRegions(regions);

  const artifactData = {
    version: 1,
    lockedReadOnly: true,
    title: artifactTitle,
    exportedAt: new Date().toISOString(),
    world: world
      ? {
        name: world.name || artifactTitle,
        alignment: world.alignment || null,
        regions: cleanRegions
      }
      : {
        name: artifactTitle,
        alignment: null,
        regions: cleanRegions
      },
    state: {
      view: state.view || 'map',
      projection: state.projection || 'robinson',
      theme: state.theme || 'system',
      mapColors: state.mapColors || {},
      layers: state.layers || { borders: true, graticule: false, rivers: false, lakes: true, labels: false },
      data: state.data || {},
      derived: state.derived || [],
      choropleth: state.choropleth || {},
      timeline: state.timeline || { years: [], label: '', series: {}, showValues: false, compactValues: true, lockScale: true },
      frameIndex: state.frameIndex || 0,
      points: state.points || [],
      focus: state.focus || null,
      shareMeta: {
        ...(state.shareMeta || {}),
        title: state.shareMeta?.title || artifactTitle
      }
    }
  };

  const encodedArtifact = await gzipJsonToBase64(artifactData);
  const encodedHydro = {};
  if (hydro.rivers) encodedHydro.rivers = await gzipJsonToBase64(hydro.rivers);
  if (hydro.lakes) encodedHydro.lakes = await gzipJsonToBase64(hydro.lakes);

  const bootScript = buildArtifactBootScript(encodedArtifact, encodedHydro);
  const finalHtml = injectArtifactIntoShell(shellHtml, bootScript, artifactTitle);
  return new Blob([finalHtml], { type: 'text/html;charset=utf-8' });
}
