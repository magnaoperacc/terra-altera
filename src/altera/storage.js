import { vectorizePolityDocument } from './vectorize.js';

// ---------------------------------------------------------------------------
// Image loading, built-in CC0/Public-Domain example maps, and compact RLE
// serialization so editable Terra Altera worlds save cleanly inside local
// projects and exported JSON files.
// ---------------------------------------------------------------------------

export const EXAMPLE_MAPS = [
  {
    id: 'years-of-rice-and-salt',
    title: 'The Years of Rice and Salt',
    subtitle: 'Robinson oval · 5 major powers · CC0',
    url: 'examples/years-of-rice-and-salt.png',
    credit: 'Hibernian (Wikimedia Commons, CC0)'
  },
  {
    id: 'man-in-the-high-castle',
    title: 'The Man in the High Castle',
    subtitle: 'Cropped global · white ocean · Public domain',
    url: 'examples/man-in-the-high-castle.png',
    credit: 'SyL64 (Wikimedia Commons, Public domain)'
  },
  {
    id: 'lord-of-the-world',
    title: 'Lord of the World (3 Nations)',
    subtitle: 'Clean global · 3 superpowers · CC0',
    url: 'examples/lord-of-the-world.png',
    credit: 'Tpe.g5.stan (Wikimedia Commons, CC0)'
  }
];

const MAX_IMPORT_DIM = 2400;

/** Decode an HTMLImageElement into an RGBA buffer (capped to MAX_IMPORT_DIM). */
function decodeHtmlImage(img, name) {
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  if (!rawW || !rawH) throw new Error('Image has zero dimensions.');
  const scale = Math.min(1, MAX_IMPORT_DIM / Math.max(rawW, rawH));
  const width = Math.max(16, Math.round(rawW * scale));
  const height = Math.max(16, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = scale < 0.7;
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const previewUrl = canvas.toDataURL('image/png');

  return {
    name: name || 'Uploaded map',
    width,
    height,
    originalWidth: rawW,
    originalHeight: rawH,
    rgba: data,
    previewUrl
  };
}

/** Load a user-uploaded File (PNG, JPG, WebP, GIF) into an RGBA image object. */
export function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        resolve(decodeHtmlImage(img, file.name.replace(/\.[^.]+$/, '')));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file. Try a PNG, JPEG, WebP, or GIF.'));
    };
    img.src = url;
  });
}

/** Load an image by URL (used for built-in CC0/PD example maps). */
export function loadImageFromUrl(url, title) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        resolve(decodeHtmlImage(img, title));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error(`Could not load example map from ${url}.`));
    img.src = url;
  });
}

/** Run-length encode an Int16Array polity label grid into a compact flat array. */
export function encodeLabelGridRLE(labels) {
  const out = [];
  let i = 0;
  const n = labels.length;
  while (i < n) {
    const val = labels[i];
    let run = 1;
    while (i + run < n && labels[i + run] === val) run++;
    out.push(val, run);
    i += run;
  }
  return out;
}

/** Decode an RLE array back into an Int16Array of length `expectedLength`. */
export function decodeLabelGridRLE(rle, expectedLength) {
  const out = new Int16Array(expectedLength);
  let cursor = 0;
  for (let i = 0; i + 1 < rle.length && cursor < expectedLength; i += 2) {
    const val = rle[i];
    const run = Math.min(rle[i + 1], expectedLength - cursor);
    out.fill(val, cursor, cursor + run);
    cursor += run;
  }
  return out;
}

/** Serialize an imported Terra Altera world for project persistence or JSON export. */
export function serializeAlteraWorld(world) {
  if (!world || !world.doc) return null;
  return {
    version: 1,
    name: world.name || 'Alternate Earth',
    alignment: world.alignment || null,
    extractionOptions: world.extractionOptions || null,
    width: world.doc.width,
    height: world.doc.height,
    nextId: world.doc.nextId,
    // Provinces moved whole, so reopening keeps their real outlines.
    ...(world.doc.exactProvinces?.length ? { exactProvinces: [...world.doc.exactProvinces] } : {}),
    polities: world.doc.polities.map((p) => ({
      id: p.id,
      key: p.key,
      code: p.code,
      name: p.name,
      autoNamed: !!p.autoNamed,
      color: p.color,
      notes: p.notes || '',
      pixels: p.pixels || 0,
      areaKm2: p.areaKm2 || 0,
      territories: Array.isArray(p.territories) ? p.territories : [],
      centroid: p.centroid || [0, 0]
    })),
    labelsRLE: encodeLabelGridRLE(world.doc.labels)
  };
}

/**
 * Fast doc-only restore (~3 ms, zero vectorization) for opening Edit Polities
 * or inspecting metadata without blocking the UI thread.
 */
export function decodeAlteraWorldDoc(raw) {
  if (!raw || !raw.width || !raw.height || !Array.isArray(raw.labelsRLE) || !Array.isArray(raw.polities)) {
    return null;
  }
  const labels = decodeLabelGridRLE(raw.labelsRLE, raw.width * raw.height);
  const doc = {
    width: raw.width,
    height: raw.height,
    labels,
    polities: raw.polities.map((p) => ({ ...p })),
    nextId: raw.nextId || (Math.max(0, ...raw.polities.map((p) => p.id || 0)) + 1),
    ...(Array.isArray(raw.exactProvinces) ? { exactProvinces: [...raw.exactProvinces] } : {})
  };
  return {
    name: raw.name || 'Alternate Earth',
    alignment: raw.alignment || null,
    extractionOptions: raw.extractionOptions || null,
    doc
  };
}

const deserializeCache = new WeakMap();

/** Restore an editable PolityDocument + vectorized Terra Cognita regions from serialized state. */
export function deserializeAlteraWorld(raw, baseCountries = null, provinceRegions = null) {
  if (!raw || !raw.width || !raw.height || !Array.isArray(raw.labelsRLE) || !Array.isArray(raw.polities)) {
    return null;
  }
  const cacheKey = baseCountries?.length ? baseCountries : null;
  let byCountries = deserializeCache.get(raw);
  if (byCountries && byCountries.has(cacheKey)) {
    return byCountries.get(cacheKey);
  }

  const decoded = decodeAlteraWorldDoc(raw);
  if (!decoded) return null;
  const regions = vectorizePolityDocument(decoded.doc, cacheKey ? { baseCountries: cacheKey, provinceRegions } : {});
  const result = { ...decoded, regions };

  if (!byCountries) {
    byCountries = new Map();
    deserializeCache.set(raw, byCountries);
  }
  byCountries.set(cacheKey, result);
  return result;
}
