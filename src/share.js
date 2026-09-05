// ---------------------------------------------------------------------------
// Shareable links: JSON → gzip → base64url → URL hash (#d=...).
// Uses native CompressionStream/DecompressionStream (no library needed).
// ---------------------------------------------------------------------------

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function gzip(bytes) { return pipe(bytes, new CompressionStream('gzip')); }
export async function gunzip(bytes) {
  try {
    return await pipe(bytes, new DecompressionStream('gzip'));
  } catch {
    throw new Error('the link is damaged — it may have been cut short when it was copied');
  }
}

export function toBase64Url(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s) {
  // Base64URL alphabet is [A-Za-z0-9_-]; do NOT strip any of those characters.
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function encodeState(s, { viewOnly = false, meta = null, interactiveTimeline = true } = {}) {
  const payload = {
    v: 1,
    // Absent on every link made before view-only existed, so those keep
    // decoding as ordinary editable projects.
    viewOnly: viewOnly || undefined,
    meta: meta && Object.values(meta).some(Boolean) ? meta : undefined,
    data: s.data,
    timeline: s.timeline,
    // The year the sharer was looking at. Absent on older links, where it
    // decodes as 0 — exactly the frame those links have always opened on.
    frameIndex: s.frameIndex || undefined,
    // Only ever written to *withhold* the controls. Absent means interactive,
    // which is what every link made before this option existed already was.
    staticTimeline: interactiveTimeline ? undefined : true,
    choropleth: s.choropleth,
    projection: s.projection,
    theme: s.theme,
    themePreference: s.themePreference,
    layers: s.layers,
    mapColors: s.mapColors,
    detail: s.detail,
    view: s.view,
    rotationsPerMinute: s.rotationsPerMinute || undefined,
    // Also written in the old shape so a link opened by an older build still
    // spins at roughly the rate it was shared at.
    autoRotate: s.rotationsPerMinute > 0 || undefined,
    rotateSpeed: s.rotationsPerMinute > 0
      ? (s.rotationsPerMinute > 1 ? 'fast' : s.rotationsPerMinute < 0.4 ? 'slow' : 'normal')
      : undefined,
    // Also absent on older links, and an unknown key to older readers, so the
    // payload version stays at 1 in both directions.
    focus: s.focus || undefined
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return toBase64Url(await gzip(bytes));
}

export async function decodeState(encoded) {
  const bytes = fromBase64Url(encoded.trim());
  const json = new TextDecoder().decode(await gunzip(bytes));
  let payload;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new Error('the link is incomplete or was truncated in transit');
  }
  if (!payload || typeof payload !== 'object') throw new Error('the link does not contain a visualization');
  if (payload.v !== 1) {
    throw new Error(`this link was made by a newer version of Carta Datum (format ${payload.v})`);
  }
  return payload;
}

export async function buildShareUrl(state, options) {
  const encoded = await encodeState(state, options);
  const base = location.href.split('#')[0];
  return `${base}#d=${encoded}`;
}
