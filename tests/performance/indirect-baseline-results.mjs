import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const baseline = read(new URL('./rendering-r6.0.json', import.meta.url));
const original = read(new URL('./rendering-r5.0.json', import.meta.url));
const report = argv[2] ? read(argv[2]) : baseline;
assert.deepEqual(report.room, original.room);
assert.equal(report.controls, 16);
assert.deepEqual(report.views.map(v => v.hash), original.views.map(v => v.hash));
assert.deepEqual(report.views, baseline.views, 'Lighting samples or camera changed');
for (const { rects, on, off } of report.views) {
  for (const patch of Object.keys(rects)) {
    for (const sample of [on[patch], off[patch]]) {
      assert.equal(sample.linear.length, 3);
      assert(sample.linear.every(Number.isFinite));
      assert(sample.display >= 0 && sample.display <= 255);
    }
  }
}
const entrance = report.views[2];
assert(entrance.on.mirrorWall.linear[0] > entrance.off.mirrorWall.linear[0] * 10);
assert.deepEqual(entrance.on.table, entrance.off.table);
assert.deepEqual(report.motion.map(m => m.layers), [0, 5]);
console.table(report.motion.map(({ timing, playback, submissions, writes, layers }, i) => {
  assert.equal(timing.samples, 21);
  assert.equal(playback.host.samples, 180);
  assert.equal(playback.interval.samples, 180);
  assert.equal(submissions.length, layers);
  assert.deepEqual(submissions, baseline.motion[i].submissions);
  const runs = submissions.reduce((sum, layer) => sum + layer.runs, 0);
  assert.equal(runs, i ? 913 : 0);
  assert.deepEqual(writes, { ...original.views[2].present,
    draws: 253 + runs, indexed: 251 + runs });
  const gpu = timing.p95Ms;
  const host = playback.host.p95Ms;
  assert(Number.isFinite(gpu) && gpu > 0 && Number.isFinite(host) && host > 0);
  return { moving: !!i, draws: writes.draws, gpu, host, interval: playback.interval.p95Ms,
    over25ms: playback.over25ms, investigate: gpu > 16.67 || host > 5 || playback.over25ms > 0 };
}));
