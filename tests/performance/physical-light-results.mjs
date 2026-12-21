// Verify the checked-in evidence or a new run from the local calibration project.
import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const { base } = read(new URL('./rendering-r3.1.json', import.meta.url));
const previous = read(new URL('./rendering-r3.2.json', import.meta.url));
function results(source) {
  if (!source) return previous;
  if (source === '--shadows') return read(new URL('./rendering-r3.3.json', import.meta.url));
  return { ...read(join(source, 'playback.json')), edits: read(join(source, 'edits.json')) };
}
const { projects, trials, edits } = results(argv[2]);
assert.deepEqual(projects, base.projects);
assert.deepEqual(trials.map(t => [t.frames, t.reverse]), [[180, false], [180, true], [360, false], [360, true]]);
const rows = [];
for (const trial of trials) {
  assert.deepEqual(trial.cameras, base.baseline.cameras);
  assert.equal(trial.batches, 251);
  assert.deepEqual(trial.hashes, previous.trials[0].hashes);
  for (const i of [1, 2, 3]) {
    const key = 'saved-' + i;
    assert.equal(trial.hashes[key], base.baseline.captures['archive-' + i]);
    assert.equal(new Set([key, 'physical-' + i, 'physicalProbe-' + i].map(k => trial.hashes[k])).size, 3);
    for (const mode of ['saved', 'physical', 'physicalProbe']) {
      const v = trial.views[mode + '-' + i];
      assert.deepEqual(v.writes, base.baseline.writes['global-' + i]);
      assert(v.resident <= 24 * 1024 ** 2);
      assert.equal(v.playback.interval.samples, trial.frames);
      rows.push({ mode, camera: i, frames: trial.frames, reverse: trial.reverse, gpu: v.gpu[1],
        host: v.playback.host.p95Ms, callback: v.playback.interval.p95Ms, slow: v.playback.over25ms,
        drain: v.playback.drainMs });
    }
  }
}
if (argv[2] === '--shadows') assert.ok(edits.moving.layers && edits.stationary.layers);
if (!edits.comparisons) assert.deepEqual(edits.branch.map(v => v.reverse), [false, false, false, true, true, true]);
for (const key of ['moving', 'stationary']) {
  const { pointShadows, spotShadow, layers, writes } = edits[key];
  assert.equal(pointShadows.length, 2);
  if (layers) {
    assert.equal(writes.draws, layers.reduce((n, l) => n + l.runs, 253));
    assert.equal(writes.bufferBytes, 198964);
    assert.equal(writes.bufferWrites, 755);
    assert.equal(layers.length > 0, key === 'moving');
    assert(layers.length < 13);
    assert(writes.draws < previous.edits.moving.writes.draws);
    for (const [index, owner] of [...pointShadows, spotShadow].entries()) {
      assert.equal(owner.rebuildMs !== undefined, layers.some(l => l.point === (index === 2 ? -1 : index)));
    }
  } else {
    for (const owner of [...pointShadows, spotShadow]) assert.equal(owner.rebuildMs !== undefined, key === 'moving');
  }
}
if (!edits.moving.layers) assert.equal(edits.moving.writes.draws, 3594);
if (edits.comparisons || argv[2] === '--shadows') {
  assert.equal(edits.comparisons.length, 16);
  assert.equal(edits.comparisons.at(-1).layers, 13);
  assert(edits.comparisons.every(c => c.layers > 0 && c.runs > 0));
  console.table(edits.moving.layers);
}
assert.equal(edits.stationary.writes.draws, 253);
console.table(rows);
if (edits.branch) console.table(edits.branch.map(({ name, reverse, control, current }) =>
  ({ name, reverse, control: control.p95Ms, current: current.p95Ms })));
