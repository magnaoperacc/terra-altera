// ---------------------------------------------------------------------------
// Theme-aware favicon.
//
// The static favicon.svg carries a prefers-color-scheme rule, but that only
// tracks the OS — it never follows an explicit in-app light/dark choice, and
// several browsers (Safari most notably) either ignore SVG favicons entirely or
// cache them without re-evaluating the media query. So the icon is generated
// here with literal colors and rasterized to a PNG data URI, which every
// browser re-reads whenever the href changes.
// ---------------------------------------------------------------------------

// Terra Altera's split globe: the known half in outline, the altered half solid
// and shifted along the meridian. Keep the colors and paths in step with
// public/favicon.svg.
const THEMES = {
  light: { bg: '#FCFBF7', globe: '#2F6FED', altered: '#171A18', cut: '#FCFBF7' },
  dark: { bg: '#111417', globe: '#6EA8FF', altered: '#FFFFFF', cut: '#111417' }
};

function markup({ bg, globe, altered, cut }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">` +
    `<rect fill="${bg}" width="64" height="64" rx="13"/>` +
    `<path d="M30 8a19 19 0 0 0 0 38Z" fill="none" stroke="${globe}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="M11 27h19M30 8c-7 6-10 12-10 19s3 13 10 19" fill="none" stroke="${globe}" stroke-width="2.5"/>` +
    `<path d="M36 17a20 20 0 0 1 0 40Z" fill="${altered}" stroke="${altered}" stroke-width="1" stroke-linejoin="round"/>` +
    `<path d="M35.5 37h20M35.5 16.5c7 6 10.5 13 10.5 20.5s-3.5 14.5-10.5 20.5" fill="none" stroke="${cut}" stroke-width="2.5"/>` +
    `<circle fill="${globe}" stroke="${cut}" stroke-width="2" cx="51.5" cy="24" r="4.25"/>` +
    `<circle fill="${globe}" cx="11.75" cy="41.25" r="3.25"/>` +
    `</svg>`;
}

function iconLink() {
  let link = document.querySelector('link#cd-favicon');
  if (link) return link;
  // Drop the build-time icons so nothing competes with the themed one.
  document.querySelectorAll('link[rel~="icon"]').forEach((el) => el.remove());
  link = document.createElement('link');
  link.id = 'cd-favicon';
  link.rel = 'icon';
  document.head.appendChild(link);
  return link;
}

const rasterCache = new Map();

function rasterize(svg) {
  if (rasterCache.has(svg)) return Promise.resolve(rasterCache.get(svg));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      canvas.getContext('2d').drawImage(image, 0, 0, 128, 128);
      const url = canvas.toDataURL('image/png');
      rasterCache.set(svg, url);
      resolve(url);
    };
    image.onerror = () => reject(new Error('favicon rasterization failed'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

let token = 0;

/** Point the browser at the icon for the resolved theme ('light' | 'dark'). */
export function applyFavicon(theme) {
  const svg = markup(THEMES[theme] || THEMES.dark);
  const link = iconLink();
  const current = ++token;
  // Show the SVG immediately; swap in the PNG for browsers that ignore SVG
  // icons. A stale async result must never overwrite a newer theme.
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  rasterize(svg).then((png) => {
    if (current !== token) return;
    link.type = 'image/png';
    link.href = png;
  }).catch(() => { /* keep the SVG icon */ });
}
