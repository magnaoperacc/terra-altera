import { decodeLabelGridRLE, encodeLabelGridRLE, loadImageFromUrl } from './storage.js';

// An unfinished import, or unapplied border edits, in a form the browser can
// keep: the picture as a PNG and the grid run-length encoded, a few hundred
// kilobytes in place of some twenty megabytes. Neither is ever sent anywhere.

export function packDraft({ image, doc, ...rest }) {
  const { rgba, ...picture } = image || {};
  const { labels, ...outline } = doc || {};
  return { ...rest, image: image ? picture : null, doc: doc ? { ...outline, labelsRLE: encodeLabelGridRLE(labels) } : null };
}

export async function unpackDraft({ image, doc, ...rest }) {
  const { labelsRLE, ...outline } = doc || {};
  return {
    ...rest,
    image: image ? { ...image, rgba: (await loadImageFromUrl(image.previewUrl, image.name)).rgba } : null,
    doc: doc ? { ...outline, labels: decodeLabelGridRLE(labelsRLE, outline.width * outline.height) } : null
  };
}
