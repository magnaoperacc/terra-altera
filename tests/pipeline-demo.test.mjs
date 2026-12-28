// Guards the homepage's self-running import — `src/site/pipelineDemo.js`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEMO_LENGTH, STAGES, coastPath, demoFrame } from '../src/site/pipelineDemo.js';

const data = JSON.parse(readFileSync('src/site/altera-demo.json', 'utf8'));
const inStage = (id, t) => demoFrame(data, STAGES.find((s) => s.id === id).start + t);

// The stages play in order and the loop closes on itself.
const order = [];
for (let t = 0; t < DEMO_LENGTH; t += 0.05) {
  const { stage } = demoFrame(data, t);
  if (order.at(-1) !== stage) order.push(stage);
}
assert.deepEqual(order, ['source', 'warp', 'polities']);
assert.deepEqual(demoFrame(data, DEMO_LENGTH + 1), demoFrame(data, 1));

// The cursor never jumps while it can be seen, across stage changes included,
// and stays on the stage.
let before = demoFrame(data, 0).cursor;
for (let t = 1 / 60; t < DEMO_LENGTH; t += 1 / 60) {
  const { cursor } = demoFrame(data, t);
  const step = Math.hypot(cursor.x - before.x, cursor.y - before.y);
  assert.ok(step < 40, `the cursor jumped ${step.toFixed(0)}px at ${t.toFixed(2)}s`);
  assert.ok(cursor.x >= 0 && cursor.x <= data.width && cursor.y >= 0 && cursor.y <= data.height, `cursor off stage at ${t.toFixed(2)}s`);
  before = cursor;
}

// Every named polity is read once, with the cursor on it.
const named = data.polities.filter((p) => p.at);
assert.equal(named.length, 4);
const read = [];
for (let t = 0; t < STAGES[2].length; t += 0.05) {
  const { active } = inStage('polities', t);
  if (active !== null && read.at(-1) !== active) read.push(active);
}
assert.deepEqual(read, [0, 1, 2, 3]);
named.forEach((polity, i) => {
  const frame = inStage('polities', 1.2 + i * 2.4 + 1.5);
  assert.equal(frame.active, i);
  assert.ok(Math.hypot(frame.cursor.x - polity.at[0], frame.cursor.y - polity.at[1]) < 1);
});

// Detection ends on the best candidate, drawn on the recorded coastline.
const last = data.candidates.length - 1;
assert.equal(Math.max(...data.candidates.map((c) => c.overlap)), data.candidates[last].overlap);
assert.equal(inStage('warp', 4.5).shape, last);
const settled = coastPath(data, { shape: last });
assert.ok(settled.startsWith(`M${data.coast.points[0].toFixed(1)} ${data.coast.points[1].toFixed(1)}`));
assert.notEqual(coastPath(data, { shape: 0 }), settled);
assert.equal(data.coast.points.length, 2 * data.coast.lengths.reduce((a, b) => a + b, 0));

// Pulling a pin moves nothing outside the region box. That is the feature.
const [x, y, w, h] = data.region.box;
for (const moved of [data.region.pulled, data.region.fitted]) {
  assert.ok(moved.length);
  for (let i = 0; i < moved.length; i += 3) {
    const px = data.coast.points[moved[i] * 2];
    const py = data.coast.points[moved[i] * 2 + 1];
    assert.ok(px >= x - 1 && px <= x + w + 1 && py >= y - 1 && py <= y + h + 1, 'the box leaked');
  }
}

console.log('pipeline-demo: ok');
