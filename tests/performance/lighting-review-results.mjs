import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const dir = argv[2];
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const archive = name => read(new URL('./rendering-' + name + '.json', import.meta.url));
const baseline = archive('r3.3');
const clean = archive('r3.6').clean;
const report = dir ? {
  ...read(join(dir, 'playback.json')), edits: read(join(dir, 'edits.json')), review: read(join(dir, 'review.json')),
} : archive('r3.7');
const { trials, edits, review, projects } = report;
assert.deepEqual(projects, baseline.projects);
assert.deepEqual(review.projects, projects);
assert.equal(trials.length, baseline.trials.length);
const rows = [];
const ranges = {};
for (const [i, trial] of trials.entries()) {
  const prior = baseline.trials[i];
  for (const key of ['frames', 'reverse', 'cameras', 'batches', 'hashes']) assert.deepEqual(trial[key], prior[key]);
  for (const [key, previous] of Object.entries(prior.views)) {
    const v = trial.views[key], p = v.playback;
    assert.deepEqual(v.writes, previous.writes);
    assert.equal(v.resident, previous.resident);
    assert.equal(p.host.samples, trial.frames);
    assert.equal(p.interval.samples, trial.frames);
    const gpu = v.gpu[1];
    const miss = gpu > 16.67 || p.host.p95Ms > 5 || p.interval.p95Ms > 17 || p.over25ms > trial.frames * 0.01;
    rows.push({ key, frames: trial.frames, reverse: trial.reverse, gpu, delta: +(gpu - previous.gpu[1]).toFixed(3),
      host: p.host.p95Ms, interval: p.interval.p95Ms, slow: p.over25ms, drain: p.drainMs, miss });
    (ranges[key] ??= []).push(gpu);
  }
}
console.table(rows);
for (const key of ['stationary', 'moving']) {
  assert.deepEqual(edits[key].writes, baseline.edits[key].writes);
  assert.deepEqual(edits[key].layers, baseline.edits[key].layers);
  assert.equal(edits[key].timing.samples, 21);
  assert.equal(edits[key].playback.interval.samples, 180);
}
assert.deepEqual(edits.comparisons, baseline.edits.comparisons);
console.table(['stationary', 'moving'].map(key => {
  const { timing, playback, writes } = edits[key];
  return { key, draws: writes.draws, gpu: timing.p95Ms, host: playback.host.p95Ms, slow: playback.over25ms };
}));

for (const study of [review.original, review.clean]) {
  const original = study === review.original;
  const { resources, hashes } = study;
  assert.deepEqual(study.textures, original ? [] : clean.textures);
  assert.deepEqual(study.cameras, trials[0].cameras);
  for (const mode of original ? ['saved', 'physical', 'physicalProbe'] : ['clean']) {
    for (const i of [1, 2, 3]) {
      const key = mode + '-' + i;
      assert.equal(hashes[key], original ? trials[0].hashes[key] : clean.hashes['night-control-' + i]);
      const poses = [-3, -2, -1, 1, 2, 3].map(step => hashes[key + '_' + step]);
      assert(poses.every(Boolean) && new Set([hashes[key], ...poses]).size === 7);
      const view = study.views[key];
      assert.equal(view.motion.length, 6);
      assert(view.motion.every(frame => frame.changed > 0));
      assert(Object.values(view.measures).every(m => m.rgb > 0 && m.rgb < 255 && m.clipped <= m.pixels));
    }
  }
  const prefix = original ? 'physical' : 'clean';
  const tableFrames = ['rest', 'rest-off', 'moved', 'moved-off'].map(pose => hashes[prefix + '-' + pose + '-3']);
  assert.equal(tableFrames[0], hashes[prefix + '-3']);
  assert(tableFrames.every(Boolean) && new Set(tableFrames).size === 4);
  if (dir) for (const [key, hash] of Object.entries(hashes)) {
    const file = readFileSync(join(dir, key + '.webp'));
    assert.equal(createHash('sha256').update(file).digest('hex'), hash);
  }
  const { table, global, cleared, released, refresh, depth } = resources;
  assert(table.casters > 0 && table.departed > 0 && table.entered > 0);
  assert.equal(table.rest.count - table.departed, table.moved.count - table.entered);
  assert.equal(depth.reduce((bytes, d) => bytes + d.bytes, 0), 16 * 1024 ** 2);
  assert.equal(global.residentBytes, trials[0].views['physical-1'].resident);
  assert.equal(cleared.allocatedBytes, global.residentBytes);
  assert.equal(released.allocatedBytes, 256 * 1024);
  assert(released.peakBytes <= 64 * 1024 ** 2);
  assert.equal(refresh.length, original ? 3 : 0);
  for (const r of refresh) {
    assert.equal(r.residentBytes, trials[0].views['physicalProbe-1'].resident);
    assert(r.residentBytes <= 24 * 1024 ** 2);
  }
}
const { live, pool } = review.original.resources;
assert.equal(pool.destroyed, 14);
assert.deepEqual([...pool.owners].sort(), [
  'Adjoining room above partition', 'Adjoining room through passage', 'Entrance fixture 3000 K',
]);
for (const field of ['luminousFlux', 'temperatureK', 'sourceRadius']) {
  const hash = review.original.hashes[field + '-3'];
  assert(hash && hash !== review.original.hashes['physical-3']);
  assert(live[field].delta.changed > 0 && live[field].layers === 0);
  assert.deepEqual(live[field].writes, edits.stationary.writes);
}
if (dir) {
  const html = readFileSync(new URL('./lighting-review.html', import.meta.url), 'utf8');
  const stats = Object.fromEntries(Object.entries(ranges).map(([key, values]) =>
    [key, Math.min(...values).toFixed(2) + '–' + Math.max(...values).toFixed(2)]));
  writeFileSync(join(dir, 'index.html'), html.replace('/*REPORT*/ {}', JSON.stringify(stats)));
}
