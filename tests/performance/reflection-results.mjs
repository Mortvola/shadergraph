// Offline verification. Pass the directory produced by the two review runners
// to check fresh measurements, or omit it to inspect the archived trials.
import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = (name, suffix) => JSON.parse(readFileSync(argv[2] ? join(argv[2], name + '.json')
  : new URL('./rendering-r2.7.5' + suffix + '.json', import.meta.url), 'utf8'));
const { projects, trials } = read('report', '');
const visuals = read('visuals', '-visuals');
assert.deepEqual(visuals.projects, projects);
for (const id of [12, 14, 17, 18, 19]) assert(projects[id], 'Missing control project ' + id);
assert.equal(trials.length, 16);
for (const mode of ['mirror', 'global', 'local', 'none', 'hdr']) {
  const { hashes, measurements, released, resize, peakBytes } = visuals.reviews[mode];
  assert(released);
  assert.deepEqual(resize.map(r => [r.width, r.height, r.bytes]),
    [[700, 525, mode === 'mirror' ? 2396160 : 736400], [1400, 1050, peakBytes]]);
  const poses = ['moving', 'opening', 'exit-0.75', 'exit-1.35', 'exit-1.95'];
  for (let i = 0; i < 3; i++) {
    for (let step = -3; step <= 3; step++) poses.push(i + '-' + step);
  }
  for (const pose of poses) {
    const frame = measurements[pose];
    if (mode === 'mirror') {
      assert.equal(hashes[pose + '-off'], visuals.reviews.global.hashes[pose + '-off']);
      if (!frame.passes) assert.equal(frame.changed, 0);
    }
    const layers = ['off', 'on', 'difference'];
    if (mode !== 'mirror') layers.push('confidence');
    for (const layer of layers) {
      const key = pose + '-' + layer;
      assert.match(hashes[key], /^[a-f0-9]{64}$/);
      if (argv[2]) {
        const file = join(argv[2], mode + '-' + key + '.webp');
        assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hashes[key], file);
      }
    }
  }
  if (mode !== 'mirror' && mode !== 'hdr') {
    const sweep = measurements.fixtureExit;
    assert(sweep[0].changed > 0 && !sweep.at(-1).visible);
    for (const frame of sweep) if (!frame.visible) assert.equal(frame.changed, 0);
  }
}
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return +((sorted[1] + sorted[2]) / 2).toFixed(3);
};
const rows = [];
for (const mode of ['mirror', 'global', 'local', 'none']) {
  const runs = trials.filter(t => t.mode === mode);
  assert.deepEqual(runs.map(t => [t.frames, t.reverse]), [[180, false], [180, true], [360, false], [360, true]]);
  const { measurements, peakBytes } = visuals.reviews[mode];
  for (const trial of runs) {
    assert.deepEqual(trial.cameras, trials[0].cameras);
    assert.equal(trial.bytes, peakBytes);
    assert(trial.resident + peakBytes <= 24 * 1024 ** 2);
  }
  for (const [i, scene] of ['piano', 'map', 'entrance', 'moving'].entries()) {
    const off = runs.map(t => t.views[scene + 'Off']);
    const on = runs.map(t => t.views[scene + 'On']);
    const cost = on.map((v, j) => v.gpu[1] - off[j].gpu[1]);
    const visible = mode !== 'mirror' || i >= 2;
    const frame = measurements[i === 3 ? 'moving' : i + '-0'];
    assert.equal(frame.passes, Number(visible));
    for (const [j, v] of on.entries()) {
      const trial = runs[j];
      for (const view of [off[j], v]) {
        assert.equal(view.playback.host.samples, trial.frames);
        assert.equal(view.playback.interval.samples, trial.frames);
        assert.equal(view.shadowPasses, i === 3 ? 63 : 0);
      }
      if (!visible) assert.deepEqual(v.writes, off[j].writes);
      assert.equal(v.writes.draws - off[j].writes.draws, !visible ? 0 : mode === 'mirror' ? trial.batches + 1 : 1);
    }
    const worst = fn => Math.max(...on.map(fn));
    rows.push({ mode, scene, off: median(off.map(v => v.gpu[1])), on: median(on.map(v => v.gpu[1])),
      delta: median(cost), aboveHalf: cost.filter(d => d > 0.5).length,
      gpu: worst(v => v.gpu[1]), host: worst(v => v.playback.host.p95Ms),
      callback: worst(v => v.playback.interval.p95Ms),
      latePercent: +worst(v => 100 * v.playback.over25ms / v.playback.interval.samples).toFixed(2),
      drain: worst(v => v.playback.drainMs), changed: frame.changed, strong: frame.strong });
  }
}
console.table(rows);
