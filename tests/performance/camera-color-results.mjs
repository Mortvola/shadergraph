// Compare identical camera, light, duration and traversal order across both color pipelines.
import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const baseline = read(new URL('./rendering-r3.7.json', import.meta.url));
const dir = argv[2];
const report = dir ? {
  ...read(join(dir, 'playback.json')), edits: read(join(dir, 'edits.json')),
  linearEdits: read(join(dir, 'linear-edits.json')),
} : read(new URL('./rendering-r4.1.json', import.meta.url));
assert.deepEqual(report.projects, baseline.projects);
assert.equal(report.trials.length, baseline.trials.length * 2);
const rows = [];
const linearHashes = report.trials.find(t => t.group === 'linear').hashes;
assert.equal(new Set(Object.values(linearHashes)).size, 9);
assert.notDeepEqual(linearHashes, baseline.trials[0].hashes, 'No visible effect from the HDR switch');
for (const control of baseline.trials) {
  const { frames, reverse } = control;
  const pair = report.trials.filter(t => t.frames === frames && t.reverse === reverse);
  assert.deepEqual(pair.map(t => t.group), reverse ? ['linear', 'physical'] : ['physical', 'linear']);
  const legacy = pair.find(t => t.group === 'physical');
  for (const trial of pair) {
    const linear = trial.group === 'linear';
    assert.deepEqual(trial.cameras, control.cameras);
    assert.equal(trial.batches, control.batches);
    assert.deepEqual(trial.hashes, linear ? linearHashes : control.hashes);
    for (const [key, prior] of Object.entries(control.views)) {
      const { gpu, playback, resident, writes } = trial.views[key];
      assert.deepEqual(writes, prior.writes);
      assert.equal(resident, prior.resident);
      assert.equal(playback.interval.samples, frames);
      assert.equal(playback.host.samples, frames);
      const host = playback.host.p95Ms, interval = playback.interval.p95Ms;
      // Legacy uses R3.7 as reference. Linear HDR uses this run's matching Legacy trial.
      const delta = gpu[1] - (linear ? legacy.views[key] : prior).gpu[1];
      rows.push({ pipeline: linear ? 'Linear HDR' : 'Legacy', frames, reverse, key, gpu: gpu[1],
        delta: +delta.toFixed(3), host, interval, slow: playback.over25ms, drain: playback.drainMs,
        miss: gpu[1] > 16.67 || host > 5 || interval > 17 || playback.over25ms > frames * 0.01 });
    }
  }
}
console.table(rows);
const motion = [];
for (const edits of [report.edits, report.linearEdits]) {
  assert.deepEqual(edits.comparisons, baseline.edits.comparisons);
  for (const key of ['stationary', 'moving']) {
    const { writes, layers, timing, playback } = edits[key];
    assert.deepEqual(writes, baseline.edits[key].writes);
    assert.deepEqual(layers, baseline.edits[key].layers);
    assert.equal(timing.samples, 21);
    assert.equal(playback.interval.samples, 180);
    motion.push({ pipeline: edits === report.edits ? 'Legacy' : 'Linear HDR', key, draws: writes.draws,
      layers: layers.length, gpu: timing.p95Ms, host: playback.host.p95Ms, slow: playback.over25ms });
  }
}
console.table(motion);
