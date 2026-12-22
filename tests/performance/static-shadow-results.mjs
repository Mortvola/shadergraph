import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const reference = read(new URL('./rendering-r6.0.json', import.meta.url));
const trials = argv.length > 2 ? argv.slice(2).map(read) : read(new URL('./rendering-r6.2.json', import.meta.url));
const rows = [];
for (const [index, trial] of trials.entries()) {
  assert.equal(trial.marked, 1083);
  assert.deepEqual(trial.views, reference.views.map(({ name, hash }) => ({ name, hash })));
  assert.deepEqual(Object.keys(trial.results).sort(), ['cached', 'original', 'revisions']);
  for (const [mode, result] of Object.entries(trial.results)) {
    assert.equal(result.controls, 16);
    assert.equal(result.comparison.samples, 11);
    const cached = mode === 'cached';
    assert.equal(result.bytes, cached ? 8 * 1024 * 1024 : 0);
    if (cached) {
      assert.equal(result.copy.samples, 11);
      assert.equal(result.warm.motion.restored, 5);
      for (const key of ['hidden', 'ancestor', 'caster', 'light', 'mobility']) {
        assert(result.warm[key].layers > result.warm[key].restored, key);
      }
    }
    assert.deepEqual(result.motion.map(m => m.layers), [0, 5]);
    for (const [i, { submissions, writes, timing, playback }] of result.motion.entries()) {
      const control = reference.motion[i];
      const runs = submissions.reduce((n, l) => n + l.runs, 0);
      if (cached && i) {
        assert(submissions.every(l => l.mode === 'load'));
        assert.deepEqual(submissions.map(l => l.label), control.submissions.map(l => l.label));
        assert(runs > 0 && runs < 913);
      } else assert.deepEqual(submissions, control.submissions);
      assert.deepEqual(writes, { ...control.writes, draws: 253 + runs, indexed: 251 + runs });
      assert.equal(timing.samples, 21);
      assert.equal(playback.host.samples, 180);
      assert.equal(playback.interval.samples, 180);
      const gpu = timing.p95Ms, host = playback.host.p95Ms;
      rows.push({ trial: index + 1, mode, moving: !!i, draws: writes.draws, gpu, host,
        medianHost: playback.host.medianMs, compare: result.comparison.medianMs, copy: result.copy?.medianMs,
        investigate: gpu > 16.67 || host > 5 || playback.over25ms > 0 });
    }
  }
}
console.table(rows);
