import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const images = argv[2] ?? join(here, '../../docs/rendering-comparisons/table');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const baseline = read(join(here, 'rendering-r5.0.json'));
const { before, after, reopened } = read(argv[2] ? join(images, 'review.json') : join(here, 'rendering-r5.7.json'));
for (const [key, value] of Object.entries(baseline)) assert.deepEqual(before[key], value, key);
assert.equal(before.background.length, 3);
assert.deepEqual(after.background, before.background);
assert.deepEqual(reopened, after.views.map(v => v.hash));
assert.equal(after.views.length, 3);
assert.equal(after.top.placements, 2);
assert.deepEqual(after.top.shapes, { sweep: 1, box: 1 });
assert.equal(after.assembly.placements - after.furniture.placements, 13);
assert.equal(after.room.placements, before.room.placements - 14);
assert.deepEqual(after.feet, [0, 0, 0, 0]);
for (const scope of ['furniture', 'top', 'assembly']) {
  assert.deepEqual(after[scope].bounds, before[scope].bounds);
}
assert(after.top.triangles <= before.top.triangles && after.top.bufferBytes <= before.top.bufferBytes);
assert.equal(before.editing.widthEdits, 15);
assert.equal(after.editing.widthEdits, 1);
assert(Number.isFinite(after.editing.scallopMs));

const rows = [];
for (const [version, report] of [['original', before], ['sweep', after]]) {
  for (const [i, view] of report.views.entries()) {
    const bytes = readFileSync(join(images, version + '-' + (i + 1) + '.webp'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), view.hash);
    assert.equal(view.name, before.views[i].name);
    assert(view.present.draws <= 253 && view.present.draws - view.withoutTop.draws <= 3);
    assert.deepEqual(view.withoutTop, before.views[i].withoutTop);
    assert.deepEqual(view.hidden, before.views[i].hidden);
    assert.notEqual(before.views[i].hash, after.views[i].hash);
  }
  assert.equal(report.controls, 16);
  assert.deepEqual(report.motion.map(t => t.layers), [0, 5]);
  for (const [index, { timing, playback, writes }] of report.motion.entries()) {
    assert.equal(timing.samples, 21);
    assert.equal(playback.host.samples, 180);
    assert.equal(playback.interval.samples, 180);
    assert(index ? writes.draws > report.views[2].present.draws : writes.draws === report.views[2].present.draws);
    rows.push({ version, moving: !!index, draws: writes.draws, gpuP95: timing.p95Ms,
      hostP95: playback.host.p95Ms, cadenceP95: playback.interval.p95Ms, drain: playback.drainMs });
  }
}
console.table(rows);
