import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const reference = read(new URL('./rendering-r6.0.json', import.meta.url));
const trials = argv.length > 2 ? argv.slice(2).map(read) : read(new URL('./rendering-r6.6.json', import.meta.url));
assert.equal(trials.length, 2);
const rows = [];
const mib = 1024 * 1024;
const order = ['disabled', 'probes', 'hybrid'];
for (const [index, trial] of trials.entries()) {
  const { results, comparison } = trial;
  const { disabled, probes, hybrid } = results;
  const control = reference.motion[0].writes;
  assert.deepEqual(Object.keys(results), index ? [...order].reverse() : order);
  assert.deepEqual(trial.views, reference.views.map(({ hash }) => ({ hash })));
  assert.equal(comparison.samples, 128);
  assert.equal(comparison.mismatches, 0);
  assert(comparison.relative < 1e-5);
  assert.equal(disabled.delta, 0);
  assert.equal(disabled.bytes, 0);
  assert.equal(probes.bytes, 167480);
  assert.equal(hybrid.bytes, 23040468);
  assert(hybrid.bytes <= 32 * mib);
  assert(trial.difference > 0);
  for (const mode of order) {
    const result = results[mode];
    assert.equal(result.delta, trials[0].results[mode].delta);
    if (mode !== 'disabled') assert(result.delta > 0);
    const extra = mode === 'hybrid' ? 6 : 0;
    assert.equal(result.draws, extra);
    const expected = c => ({ ...c, draws: c.draws + extra, indexed: c.indexed + extra });
    assert.deepEqual(result.counts, expected(control));
    assert.equal(result.motion.length, 2);
    for (const [i, { timing, playback, writes }] of result.motion.entries()) {
      const base = disabled.motion[i];
      if (i) assert.equal(base.writes.draws, 373);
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
