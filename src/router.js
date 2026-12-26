import { useSyncExternalStore } from 'react';

// ---------------------------------------------------------------------------
// A four-route path router, small enough not to warrant a dependency.
//
// Paths rather than hashes: the hash already carries share payloads (#d=...),
// and a router competing for it would break every existing link. The offline
// single-file build has no server to route against, so it always renders the
// workspace.
// ---------------------------------------------------------------------------

export const ROUTES = {
  '/': 'home',
  '/app': 'workspace',
  '/about': 'about',
  '/support': 'support'
};

const FILE_PROTOCOL = typeof location !== 'undefined' && location.protocol === 'file:';

/**
 * Deployments that cannot rewrite unknown paths to index.html land on the
 * workspace rather than a blank page; `?p=/about` is the escape hatch for them.
 */
function readPath() {
  if (typeof location === 'undefined') return '/app';
  if (FILE_PROTOCOL) return '/app';
  const override = new URLSearchParams(location.search).get('p');
  const path = (override || location.pathname).replace(/\/+$/, '') || '/';
  return ROUTES[path] ? path : '/app';
}

const listeners = new Set();
let current = readPath();

function emit() {
  const next = readPath();
  if (next === current) return;
  current = next;
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

export function navigate(to) {
  if (typeof history === 'undefined' || FILE_PROTOCOL) return;
  const [rawPath, rawSearch] = String(to).split('?');
  const nextPath = rawPath.replace(/\/+$/, '') || '/';
  const nextSearch = rawSearch !== undefined
    ? `?${rawSearch}`
    : location.search.replace(/[?&]p=[^&]*/, '');
  if (nextPath === current && nextSearch === location.search) return;
  // Share payloads live in the hash; carry them only within the workspace.
  const hash = nextPath === '/app' ? location.hash : '';
  history.pushState(null, '', `${nextPath}${nextSearch}${hash}`);
  current = readPath();
  listeners.forEach((fn) => fn());
}

export function usePath() {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => current,
    () => '/app'
  );
}

/** True when the app is running as the offline single-file deliverable. */
export const isOffline = FILE_PROTOCOL;
