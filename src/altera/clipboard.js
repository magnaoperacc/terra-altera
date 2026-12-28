// ---------------------------------------------------------------------------
// Pasting a map image: Ctrl/Cmd+V events and the async Clipboard API.
// ---------------------------------------------------------------------------

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Browsers call every copied bitmap "image.png"; give those a usable world name. */
function nameMapFile(blob) {
  if (blob.name && !/^image\.\w+$/i.test(blob.name)) return blob;
  const ext = (blob.type.split('/')[1] || 'png').replace(/\+.*$/, '');
  return new File([blob], `Pasted map.${ext}`, { type: blob.type });
}

/**
 * The map image carried by a paste event, or null if there is none. A paste that
 * also carries text belongs to the text field it was aimed at, so that is null too.
 */
export function mapImageFromPaste(event) {
  const data = event.clipboardData;
  if (!data) return null;
  if (event.target?.closest?.(EDITABLE) && data.getData('text/plain')) return null;
  const file = [...(data.files || [])].find((entry) => /^image\//i.test(entry.type));
  return file ? nameMapFile(file) : null;
}

export const canReadClipboard = () => typeof navigator !== 'undefined' && !!navigator.clipboard?.read;

/** Read a map image on request, for the Paste button (touch devices have no Ctrl+V). */
export async function readMapImageFromClipboard(clipboard = navigator.clipboard) {
  let items;
  try {
    items = await clipboard.read();
  } catch {
    throw new Error('Your browser did not allow clipboard access. Press Ctrl+V (⌘V on Mac) instead, or choose a file.');
  }
  for (const item of items) {
    const type = item.types.find((entry) => /^image\//i.test(entry));
    if (type) return nameMapFile(await item.getType(type));
  }
  throw new Error('There is no image on the clipboard. Copy a map image, then paste again.');
}
