import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const archive = suffix => read(new URL('./rendering-r4.' + suffix + '.json', import.meta.url));
const [visual, manual, automatic] = argv.slice(2);
const controls = { manual: archive(4), automatic: archive(5) };
const load = path => ({ ...read(join(path, 'playback.json')), linearEdits: read(join(path, 'linear-edits.json')) });
const review = visual ? {
  ...read(join(visual, 'review.json')), investigation: read(join(visual, 'investigation.json')),
  manual: load(manual), automatic: load(automatic),
} : archive(6);
const { resources, hashes, views } = review;
// Project 21 had a new fingerprint before this review. Require the same
// input throughout both trials and retain all earlier rendered controls.
const expected = { ...controls.automatic.projects };
expected[21] = { ...expected[21], sha256: '23b47c033f74511420215e274a1d8c97c237b0f3ecabbfe5e6d9f1e526e29244' };
assert.deepEqual(review.projects, expected);
assert.deepEqual(resources.legacy, {
  draws: 253, indexed: 251, bufferWrites: 755, bufferBytes: 198964, textureWrites: 0,
});
assert.equal(resources.depthBytes, 16 * 1024 ** 2);
assert.equal(resources.cleared.allocatedBytes, resources.global.residentBytes);
assert.equal(resources.released.allocatedBytes, 256 * 1024);
assert(resources.released.peakBytes <= 64 * 1024 ** 2);
assert(resources.prepared.residentBytes <= 24 * 1024 ** 2);
assert(resources.probeMs > 0);
const [dark, rising, adapted] = resources.dimming;
const [bright, falling, restored] = resources.brightening;
assert(dark < rising && rising < adapted && bright > falling && falling > restored);
assert(Math.abs(restored - views['automatic-3'].mirrorWall.rgb) < 2);

const rows = [];
for (const mode of ['manual', 'automatic']) {
  const { projects, trials, linearEdits } = review[mode];
  const reference = controls[mode];
  assert.deepEqual(projects, review.projects);
  assert.equal(trials.length, 4);
  for (const [i, trial] of trials.entries()) {
    const previous = reference.trials[i];
    for (const field of ['group', 'frames', 'reverse', 'cameras', 'batches', 'hashes']) {
      assert.deepEqual(trial[field], previous[field], mode + ' ' + field);
    }
    assert.equal(trial.adapter, review.adapter);
    assert.equal(trial.batches, 251);
    for (const [key, prior] of Object.entries(previous.views)) {
      const { writes, resident, playback, gpu, passes } = trial.views[key];
      assert.deepEqual(writes, prior.writes);
      assert.equal(resident, key.startsWith('physicalProbe') ? resources.prepared.residentBytes
        : resources.global.residentBytes);
      assert.equal(playback.host.samples, trial.frames);
      assert.equal(playback.interval.samples, trial.frames);
      assert.equal(!!passes['Exposure meter'], mode === 'automatic');
      const control = review.manual.trials[i].views[key];
      const host = playback.host.p95Ms, interval = playback.interval.p95Ms;
      const slow = playback.over25ms;
      rows.push({ mode, frames: trial.frames, reverse: trial.reverse, key, gpu: gpu[1],
        delta: +(gpu[1] - control.gpu[1]).toFixed(3), meter: passes['Exposure meter']?.[1],
        host, interval, slow, drain: playback.drainMs,
        miss: gpu[1] > 16.67 || host > 5 || interval > 17 || slow > trial.frames * 0.01 });
    }
  }
  assert.deepEqual(linearEdits.comparisons, reference.linearEdits.comparisons);
  for (const key of ['stationary', 'moving']) {
    const edit = linearEdits[key];
    assert.deepEqual(edit.layers, reference.linearEdits[key].layers);
    assert.deepEqual(edit.writes, reference.linearEdits[key].writes);
    assert.equal(edit.timing.samples, 21);
    assert.equal(edit.playback.interval.samples, 180);
  }
}
console.table(rows);
const repeated = Object.keys(review.manual.trials[0].views).filter(key =>
  rows.filter(row => row.key === key && row.delta > 0.5).length >= 2);
console.log('Misses', rows.filter(row => row.miss).length, 'Repeated GPU increases over 0.5 ms', repeated);

const flagged = new Set([...repeated, ...rows.filter(row => row.miss).map(row => row.key)]);
assert.equal(review.investigation.pairs.length, flagged.size * 2);
for (const key of flagged) {
  const repeatHost = rows.some(r => r.key === key && (r.host > 5 || r.interval > 17 || r.slow > r.frames * 0.01));
  for (const reverse of [false, true]) {
    const pair = review.investigation.pairs.find(p => p.key === key && p.reverse === reverse);
    for (const mode of [pair.Manual, pair.Automatic]) {
      assert.equal(mode.frame.samples, 21);
      assert.equal(mode.composite.samples, 21);
      if (repeatHost) assert.equal(mode.playback.host.samples, 180);
    }
  }
}
console.table(review.investigation.pairs.map(({ key, reverse, Manual, Automatic }) => ({
  key, reverse, manual: Manual.frame.p95Ms, automatic: Automatic.frame.p95Ms,
  delta: +(Automatic.frame.p95Ms - Manual.frame.p95Ms).toFixed(3),
  manualHost: Manual.playback?.host.p95Ms, automaticHost: Automatic.playback?.host.p95Ms,
})));

const motion = [];
for (const mode of ['manual', 'automatic']) {
  const primary = review[mode].linearEdits;
  const repeat = review.investigation.motion[mode];
  for (const run of [primary, repeat].filter(Boolean)) {
    assert.deepEqual(run.comparisons, primary.comparisons);
    for (const key of ['stationary', 'moving']) {
      const { timing, playback, layers, writes } = run[key];
      assert.deepEqual(layers, primary[key].layers);
      assert.deepEqual(writes, primary[key].writes);
      motion.push({ mode, key, repeat: run === repeat, gpu: timing.p95Ms,
        host: playback.host.p95Ms, interval: playback.interval.p95Ms, slow: playback.over25ms });
    }
  }
}
console.table(motion);
assert.equal(Object.keys(hashes).length, 12);
for (const mode of ['legacy', 'manual', 'automatic', 'compensated']) {
  assert(review.firstUseMs[mode] > 0);
  for (const i of [1, 2, 3]) {
    const key = mode + '-' + i;
    const light = 'physical-' + i;
    if (mode === 'legacy') assert.equal(hashes[key], review.manual.trials[0].hashes['legacy-' + light]);
    else if (mode === 'compensated') assert.notEqual(hashes[key], hashes['automatic-' + i]);
    else assert.equal(hashes[key], review[mode].trials[0].hashes[light]);
    if (visual) {
      const file = readFileSync(join(visual, key + '.webp'));
      assert.equal(createHash('sha256').update(file).digest('hex'), hashes[key]);
    }
    for (const label of Object.keys(views['manual-' + i])) {
      const patch = views[key][label];
      assert(patch.deviation > 0 && patch.rgb > 0 && patch.rgb < 255);
      assert(patch.channels.every(n => n >= 0 && n <= patch.clipped));
      if (mode === 'manual') {
        assert(patch.scene.low.every((v, c) => Number.isFinite(v) && v <= patch.scene.high[c]));
      }
    }
  }
}
assert.equal(views['legacy-3'].mirrorWall.clipped, 12350);
for (const mode of ['manual', 'automatic', 'compensated']) {
  for (const [i, labels] of [[1, ['piano', 'score']], [2, ['carpet']], [3, ['mirrorWall', 'cabinet', 'blinds']]]) {
    for (const label of labels) {
      const patch = views[mode + '-' + i][label];
      assert.equal(patch.clipped, 0, mode + ' ' + label);
      assert(patch.deviation > 1, mode + ' lost detail in ' + label);
    }
  }
}
if (visual) writeFileSync(join(visual, 'rendering-r4.6.json'), JSON.stringify(review, null, 2) + '\n');
