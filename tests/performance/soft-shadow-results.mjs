import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const dir = argv[2];
const { local, directional, edges } = dir ? {
  local: read(join(dir, 'local', 'room.json')), directional: read(join(dir, 'directional', 'room.json')),
  edges: read(join(dir, 'edges.json')),
} : read(new URL('./rendering-r3.5.json', import.meta.url));
const baseline = read(new URL('./rendering-r3.3.json', import.meta.url));
const types = ['point', 'spot', 'directional'];
const widths = [];
for (const mode of ['control', 'fixed', 'small', 'contact']) {
  const rows = edges[mode];
  assert.deepEqual(rows.filter(r => r.kind === 'edge').map(r => r.gap), [0, 0.01, 0.1, 1, 1.5]);
  for (const type of types) {
    const w = [];
    for (const row of rows.filter(r => r.kind === 'edge')) {
      const profile = row[type];
      assert.equal(profile.length, 129);
      assert(profile.every((v, i) => v >= 0 && v <= 1 && (!i || v >= profile[i - 1])));
      assert.equal(profile.at(-1), 1);
      if (!row.gap) {
        assert(profile.every(v => v === 1));
        continue;
      }
      assert.equal(profile[0], 0);
      assert.equal(profile[64], 0.5);
      w.push(profile.findIndex(v => v >= 0.9) - profile.findIndex(v => v >= 0.1));
    }
    if (mode === 'fixed' || mode === 'control') assert.equal(new Set(w).size, 1);
    else assert(w[0] < w[2] && w[2] <= w[3]);
    const strip = rows.filter(r => r.kind === 'strip').map(r => r[type]);
    assert.equal(strip.length, 2);
    assert(strip.every(v => v >= 0 && v <= 1));
    if (mode === 'contact') assert(strip[0] < strip[1] && strip[0] < 0.2);
    // The unmodified depth bias at 2 m is ~0.079, 0.159 and 0.8 mm respectively.
    const bias = rows.filter(r => r.kind === 'bias').map(r => r[type]);
    assert.deepEqual(bias, { point: [0, 0, 0], spot: [1, 0, 0], directional: [1, 1, 0] }[type]);
    widths.push({ mode, type, cm1: w[0], cm10: w[1], cm100: w[2], cm150: w[3],
      contactVisibility: strip[0], distantVisibility: strip[1] });
  }
}
console.table(widths);
for (const [rig, study] of Object.entries({ local, directional })) {
  const night = rig === 'local';
  const modes = night ? ['control', 'fixed', 'small', 'contact', 'point', 'spot'] : ['control', 'fixed', 'contact'];
  assert.deepEqual(study.projects, baseline.projects);
  for (const i of night ? [1, 2, 3] : [1]) {
    if (night) assert.equal(study.hashes['control-' + i], baseline.trials[0].hashes['physical-' + i]);
    for (const mode of modes) {
      const label = mode + '-' + i;
      assert(study.hashes[label]);
      assert.equal(study.views[label].frame.changed > 0, mode !== 'control');
    }
  }
  for (const mode of modes.filter(m => m !== 'point' && m !== 'spot')) {
    const frames = study.motion[mode];
    assert.deepEqual(frames.map(f => f.cm), [-6, -4, -2, 0, 2, 4, 6, 0]);
    assert(frames.every(f => f.repeat === 0 && study.hashes[mode + '-blinds-' + f.cm]));
    assert.deepEqual(frames[3], frames.at(-1));
  }
  if (dir) for (const [key, hash] of Object.entries(study.hashes)) {
    const file = join(dir, rig, key + (key.includes('blinds') ? '.png' : '.webp'));
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hash);
  }
  const names = baseline.trials[0].cameras.map(c => c.name).slice(0, night ? 3 : 1);
  assert.deepEqual(study.timings.map(t => t.name), [...names, ...names.reverse()]);
  console.table(study.timings.map((row, i) => {
    assert.equal(row.reverse, i >= names.length);
    const result = { rig, camera: row.name, reverse: row.reverse };
    for (const m of modes) {
      assert.equal(row[m].samples, 21);
      assert(row[m].p95Ms >= row[m].medianMs && row[m].medianMs > 0);
      result[m] = row[m].p95Ms;
    }
    return result;
  }));
}
if (dir) {
  const html = readFileSync(new URL('./shadow-review.html', import.meta.url), 'utf8');
  writeFileSync(join(dir, 'index.html'), html.replace('/*EDGES*/ {}', JSON.stringify(edges)));
}
