import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const dir = argv[2];
const baseline = read(new URL('./rendering-r3.3.json', import.meta.url));
const room = trial => read(join(dir, trial, 'room.json'));
const { edges, clean, original, forward, reverse } = dir ? {
  edges: read(join(dir, 'edges.json')), clean: room('clean'), original: room('original'),
  forward: room('forward'), reverse: room('reverse'),
} : read(new URL('./rendering-r3.6.json', import.meta.url));
const modes = ['control', 'ssao', 'gtao', 'dense', 'contact'];
for (const trial of [clean, original, forward, reverse]) {
  assert.deepEqual(trial.projects, baseline.projects);
  assert.deepEqual(trial.textures, trial === original ? [] : [657, 658, 659, 711, 712]);
}
for (const [surface, trial] of Object.entries({ original, clean })) {
  for (const i of [1, 2, 3]) {
    const control = 'night-control-' + i;
    if (surface === 'original') assert.equal(trial.hashes[control], baseline.trials[0].hashes['physical-' + i]);
    else assert.notEqual(trial.hashes[control], original.hashes[control]);
    for (const mode of modes) {
      for (const rig of ['night', 'hdr']) {
        const key = rig + '-' + mode + '-' + i;
        assert(trial.hashes[key]);
        assert.equal(trial.views[key].frame.changed > 0, mode !== 'control');
      }
    }
  }
  if (dir) for (const [key, hash] of Object.entries(trial.hashes)) {
    const file = join(dir, surface, key + (key.includes('motion') ? '.png' : '.webp'));
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hash);
  }
  for (const mode of ['ssao', 'gtao', 'dense']) {
    assert.equal(trial.views['night-' + mode + '-2'].foot.changed, 0);
    assert(trial.views['hdr-' + mode + '-2'].foot.drop > 0);
  }
}
assert.deepEqual(clean.motion.map(r => r.mm), [-6, -4, -2, 0, 2, 4, 6, 0]);
assert.deepEqual(clean.motion[3], clean.motion.at(-1));
for (const row of clean.motion) for (const mode of modes) {
  assert(clean.hashes[mode + '-motion-' + row.mm]);
  assert.equal(row.control.stand.changed, 0);
}
const names = baseline.trials[0].cameras.map(c => c.name);
const timings = [];
for (const trial of [forward, reverse]) {
  assert.deepEqual(trial.timings.map(t => t.name), trial === forward ? names : [...names].reverse());
  assert.equal(Object.keys(trial.hashes).length, 15);
  for (const [key, hash] of Object.entries(trial.hashes)) assert.equal(hash, clean.hashes[key]);
  for (const row of trial.timings) {
    assert.equal(row.reverse, trial === reverse);
    const result = { name: row.name, reverse: row.reverse };
    for (const mode of modes) {
      assert.equal(row[mode].samples, 21);
      assert(row[mode].p95Ms >= row[mode].medianMs && row[mode].medianMs > 0);
      result[mode] = row[mode].p95Ms;
    }
    timings.push(result);
  }
}
console.table(timings);
const rows = [];
for (const mode of modes.slice(1)) {
  for (const key of ['flat', 'remote', 'missing', 'thin', 'step']) {
    const samples = edges[mode][key];
    assert.equal(samples.length, 64);
    assert(samples.every(v => v >= 0 && v <= 1));
    assert(samples.slice(42).every(v => v === 1));
    if (['flat', 'remote', 'missing'].includes(key)) assert(samples.every(v => v === 1));
    else {
      assert(Math.min(...samples) < 1);
      rows.push({ mode, key, minimum: Math.min(...samples), affected: samples.filter(v => v < 0.999).length,
        lastPixel: samples.findLastIndex(v => v < 0.999) });
    }
  }
}
console.table(rows);
if (dir) {
  const html = readFileSync(new URL('./occlusion-review.html', import.meta.url), 'utf8');
  const metrics = { clean: clean.views, original: original.views };
  writeFileSync(join(dir, 'index.html'), html.replace('/*DATA*/ {}', JSON.stringify({ edges, metrics })));
}
