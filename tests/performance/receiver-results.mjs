import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const reference = read(new URL('./rendering-r6.0.json', import.meta.url));
const trials = argv.length > 2 ? argv.slice(2).map(read) : read(new URL('./rendering-r6.4.0.json', import.meta.url));
assert(trials.length);
const rows = [];
const mib = 1024 * 1024;
const order = ['disabled', 'probes', 'selective', 'hybrid'];
for (const [index, trial] of trials.entries()) {
  const { control, restored, results, lifecycle } = trial;
  const { hybrid, selective, disabled, probes } = results;
  if (index === 1) assert.deepEqual(Object.keys(results), Object.keys(trials[0].results).reverse());
  assert.deepEqual(trial.views, reference.views.map(({ hash }) => ({ hash })));
  assert.deepEqual(restored, control);
  assert.deepEqual(control, reference.motion[0].writes);
  assert.equal(disabled.delta, 0);
  assert.equal(disabled.target, 0);
  assert.equal(probes.bytes, 48 * 64 * 17 * 3 * 8);
  assert.equal(probes.target, 0);
  assert.equal(hybrid.geometry.receivers, 1083);
  assert.equal(hybrid.geometry.triangles, 142384);
  assert(selective.geometry.receivers > 0 && selective.geometry.draws < hybrid.geometry.draws);
  assert(trial.difference > 0 && trial.selectiveDifference > 0);
  const resized = 1600 * 1200 * 8;
  assert.equal(lifecycle.resize, hybrid.bytes + hybrid.target + resized);
  assert.equal(lifecycle.replacement, 2 * (hybrid.bytes + resized));
  assert.equal(lifecycle.sharedTarget, 2 * hybrid.bytes + resized);
  // Even with two targets and the entire upload staged, the one-page
  // alternative should fit when the two-page stress case overflows.
  assert(lifecycle.replacement > 64 * mib);
  assert(selective.bytes + resized <= 32 * mib);
  assert(2 * (selective.bytes + resized) + selective.upload <= 64 * mib);
  assert(lifecycle.resize < 64 * mib && lifecycle.sharedTarget < 64 * mib);
  for (const mode of order) {
    const result = results[mode];
    assert.equal(result.delta, trials[0].results[mode].delta);
    assert.deepEqual(result.geometry, trials[0].results[mode].geometry);
    const extra = result.geometry?.draws ?? 0;
    if (mode !== 'disabled') {
      assert(result.delta > 0);
      assert.equal(result.bytes, result.upload + result.buffers);
      assert(result.bytes <= 32 * mib);
    }
    if (extra) {
      assert(result.geometry.draws >= result.geometry.active && result.geometry.active <= result.geometry.batches);
      assert.equal(result.target, 1400 * 1050 * 8);
      assert.equal(result.upload, 12 * 16 * 9 * 3 * 8 + (mode === 'hybrid' ? 2 : 1) * 11184808);
    }
    const expected = c => ({ ...c, draws: c.draws + extra, indexed: c.indexed + extra });
    assert.deepEqual(result.counts, expected(control));
    assert.equal(result.motion.length, 2);
    for (const [i, { timing, playback, writes }] of result.motion.entries()) {
      const base = disabled.motion[i];
      if (i) assert(base.writes.draws > control.draws);
      else assert.deepEqual(base.writes, control);
      assert.deepEqual(writes, expected(base.writes));
      assert.equal(timing.samples, 21);
      assert.equal(playback.host.samples, 180);
      assert.equal(playback.interval.samples, 180);
      assert(timing.p95Ms >= timing.medianMs && timing.medianMs > 0);
      const delta = +(timing.p95Ms - base.timing.p95Ms).toFixed(3);
      const gpu = timing.p95Ms, host = playback.host.p95Ms;
      rows.push({ trial: index + 1, mode, moving: !!i, draws: writes.draws, median: timing.medianMs,
        gpu, delta, host, late: playback.over25ms, drain: playback.drainMs,
        investigate: gpu > 16.67 || delta > 0.5 || host > 5 || host > 1.25 * base.playback.host.p95Ms
          || playback.over25ms > 0 });
    }
  }
}
console.table(rows);
