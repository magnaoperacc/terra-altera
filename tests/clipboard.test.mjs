import assert from 'node:assert/strict';
import { mapImageFromPaste, readMapImageFromClipboard } from '../src/altera/clipboard.js';

const png = (name) => new File(['x'], name, { type: 'image/png' });
const paste = ({ files = [], text = '', editable = false }) => ({
  target: { closest: () => (editable ? {} : null) },
  clipboardData: { files, getData: () => text }
});

// Copied bitmaps get a usable name; copied files keep theirs.
assert.equal(mapImageFromPaste(paste({ files: [png('image.png')] })).name, 'Pasted map.png');
assert.equal(mapImageFromPaste(paste({ files: [png('Kaiserreich.png')] })).name, 'Kaiserreich.png');

// Text and non-image files are not maps.
assert.equal(mapImageFromPaste(paste({ text: 'iso,value' })), null);
assert.equal(mapImageFromPaste(paste({ files: [new File(['x'], 'a.csv', { type: 'text/csv' })] })), null);
assert.equal(mapImageFromPaste({ target: null, clipboardData: null }), null);

// Text aimed at a field (e.g. spreadsheet cells, which also carry a picture) stays there.
assert.equal(mapImageFromPaste(paste({ files: [png('image.png')], text: 'a\tb', editable: true })), null);
assert.ok(mapImageFromPaste(paste({ files: [png('image.png')], editable: true })));

// Paste button.
const item = (type) => ({ types: ['text/html', type], getType: async (t) => new Blob(['x'], { type: t }) });
const read = await readMapImageFromClipboard({ read: async () => [item('image/png')] });
assert.equal(read.name, 'Pasted map.png');
assert.equal(read.type, 'image/png');
await assert.rejects(readMapImageFromClipboard({ read: async () => [item('text/plain')] }), /no image/);
await assert.rejects(readMapImageFromClipboard({ read: async () => { throw new Error('denied'); } }), /did not allow/);

console.log('PASS clipboard map paste');
