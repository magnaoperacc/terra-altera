/**
 * Copy `text` to the clipboard, exactly as given.
 *
 * Prefers the Clipboard API, then a selected off-screen textarea for browsers
 * that block `navigator.clipboard` (insecure context, permission, or a missing
 * API). Returns whether the copy succeeded.
 */
export async function copyText(text, env = globalThis) {
  const value = String(text ?? '');
  const clipboard = env.navigator?.clipboard;
  if (typeof clipboard?.writeText === 'function') {
    try {
      await clipboard.writeText(value);
      return true;
    } catch {
      // Permission or a lost user-gesture: try the older path below.
    }
  }
  return fallbackCopy(value, env);
}

function fallbackCopy(value, env) {
  const doc = env.document;
  if (!doc?.body || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function') {
    return false;
  }
  const area = doc.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  doc.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = !!doc.execCommand('copy'); } catch { ok = false; }
  area.remove();
  return ok;
}
