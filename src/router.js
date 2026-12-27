import { useSyncExternalStore } from 'react';

// ---------------------------------------------------------------------------
// A four-route path router, small enough not to warrant a dependency.
//
// Paths rather than hashes: the hash already carries share payloads (#d=...),
// and a router competing for it would break every existing link.
//
// Works identically across:
//   - Root HTTP deployments (`/`, `/app`, `/about`, `/support`)
//   - Subpath deployments (e.g. GitHub Pages `/terra-altera/` via base prefix)
//   - `?p=/about` query-override deployments
//   - Offline single-file `file://` builds (full in-memory navigation between
//     Home, App, About, and Support without breaking `history.pushState`)
// ---------------------------------------------------------------------------

export const ROUTES = {
  '/': 'home',
  '/app': 'workspace',
  '/about': 'about',
  '/support': 'support'
};

const FILE_PROTOCOL = typeof location !== 'undefined' && location.protocol === 'file:';

/** Detect any static subpath prefix (e.g. "/terra-altera") before known routes. */
function detectBasePrefix() {
  if (typeof location === 'undefined' || FILE_PROTOCOL) return '';
  let p = location.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
  if (!p || ROUTES[p]) return '';
  for (const r of Object.keys(ROUTES)) {
    if (r !== '/' && p.endsWith(r)) {
      return p.slice(0, p.length - r.length);
    }
  }
  return p;
}

const BASE_PREFIX = detectBasePrefix();

function stripPrefix(pathname) {
  let p = pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '') || '/';
  if (BASE_PREFIX && p.startsWith(BASE_PREFIX)) {
    p = p.slice(BASE_PREFIX.length) || '/';
  }
  return p;
}

/**
 * Deployments that cannot rewrite unknown paths to index.html land on the
 * workspace rather than a blank page; `?p=/about` is the escape hatch for them.
 */
function readPath() {
  if (typeof location === 'undefined') return '/app';
  if (FILE_PROTOCOL) return '/app';
  const override = new URLSearchParams(location.search).get('p');
  const path = override ? (override.replace(/\/+$/, '') || '/') : stripPrefix(location.pathname);
  return ROUTES[path] ? path : '/app';
}

function readSearch() {
  if (typeof location === 'undefined' || FILE_PROTOCOL) return '';
  return location.search || '';
}

const listeners = new Set();
let current = readPath();
let currentSearch = readSearch();

function emit() {
  if (FILE_PROTOCOL) return;
  const next = readPath();
  const nextSearch = readSearch();
  if (next === current && nextSearch === currentSearch) return;
  current = next;
  currentSearch = nextSearch;
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

export function navigate(to) {
  const [rawPath, rawSearch] = String(to).split('?');
  const nextPath = rawPath.replace(/\/+$/, '') || '/';
  const resolvedPath = ROUTES[nextPath] ? nextPath : '/app';

  const nextSearch = rawSearch !== undefined
    ? (rawSearch ? `?${rawSearch}` : '')
    : (FILE_PROTOCOL ? '' : location.search.replace(/[?&]p=[^&]*/, '').replace(/^\?&/, '?').replace(/^\?$/, ''));

  if (resolvedPath === current && nextSearch === currentSearch) return;

  current = resolvedPath;
  currentSearch = nextSearch;

  if (!FILE_PROTOCOL && typeof history !== 'undefined') {
    // Share payloads live in the hash; carry them only within the workspace.
    const hash = resolvedPath === '/app' ? location.hash : '';
    const fullPath = BASE_PREFIX
      ? (resolvedPath === '/' ? `${BASE_PREFIX}/` : `${BASE_PREFIX}${resolvedPath}`)
      : resolvedPath;
    try {
      history.pushState(null, '', `${fullPath}${nextSearch}${hash}`);
    } catch {
      // Fallback safely to in-memory navigation if pushState is restricted.
    }
  }

  if (typeof window !== 'undefined' && resolvedPath !== '/app') {
    window.scrollTo?.(0, 0);
  }
  listeners.forEach((fn) => fn());
}

export function usePath() {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => current,
    () => '/app'
  );
}

/** Current route query string (works on both HTTP and offline `file://` builds). */
export function getRouteSearch() {
  return FILE_PROTOCOL ? currentSearch : (typeof location !== 'undefined' ? location.search : currentSearch);
}

/** Read and remove a single query param (e.g. `import`, `example`) cleanly. */
export function consumeRouteParam(name) {
  const params = new URLSearchParams(getRouteSearch());
  const val = params.get(name);
  if (val === null) return null;
  params.delete(name);
  const qs = params.toString();
  currentSearch = qs ? `?${qs}` : '';
  if (!FILE_PROTOCOL && typeof history !== 'undefined' && typeof location !== 'undefined') {
    try {
      history.replaceState(null, '', location.pathname + currentSearch + location.hash);
    } catch {
      // Ignore restricted history environments.
    }
  }
  return val;
}

/** True when the app is running as the offline single-file deliverable. */
export const isOffline = FILE_PROTOCOL;
