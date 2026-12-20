// Verify the archived review offline or check all frames in a fresh output directory.
import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const previous = read(new URL('./rendering-r2.8.0.json', import.meta.url));
const { base, lights, studies } = read(argv[2] ? join(argv[2], 'report.json') :
  new URL('./rendering-r3.1.json', import.meta.url));
for (const [id, control] of Object.entries(previous.projects)) assert.deepEqual(base.projects[id], control);
assert.deepEqual(base.baseline.captures, previous.baseline.captures);
assert.deepEqual(base.baseline.writes, previous.baseline.writes);
assert.deepEqual(base.audit.counts, previous.audit.counts);
assert.deepEqual(base.audit.source, previous.audit.copy);
assert.deepEqual(base.runs.map(r => [r.project, r.scene, r.reverse]), [
  [20, 259, false], [21, 260, false], [21, 260, true], [20, 259, true],
]);
assert.equal(lights.length, 22);
assert.deepEqual(lights.filter(l => l.transform.enabled !== false).map(l => l.name).sort(),
  [...previous.baseline.lights].sort());
const rows = [];
for (const mode of ['original', 'clean']) {
  const { cameras, hashes, card, white, settings, measures, replaced } = studies[mode];
  assert.deepEqual(cameras, base.baseline.cameras);
  assert.deepEqual(replaced, mode === 'clean' ? [657, 658, 659, 711, 712] : []);
  assert.equal(card.length, 4);
  for (const [i, { distance, lux, diffuse, specular }] of card.entries()) {
    assert.equal(distance, 2 ** i);
    assert(Math.abs(lux - 100 / distance ** 2) < 0.0001);
    assert(Math.abs(diffuse - 0.18 * 0.96 / (Math.PI * distance ** 2)) < 1e-6);
    assert(Math.abs(specular - 0.01 / (Math.PI * distance ** 2)) < 1e-6);
  }
  assert(Math.abs(white[0] * 0.2126 + white[1] * 0.7152 + white[2] * 0.0722 - 1) < 1e-6);
  assert.equal(Object.keys(hashes).length, 56);
  for (const label of ['saved', 'fixture', 'upper', 'passage', 'ambient', 'unshadowed',
    'flux40', 'flux60', 'flux80', 'halfScale', 'doubleScale', 'fluxUpper', 'fluxPassage', 'combined']) {
    const setting = settings[label];
    if (setting.flux) {
      assert.equal(setting.flux, 3000 * setting.transmission);
      assert.equal(setting.cd, setting.flux / (4 * Math.PI));
    }
    for (const i of [1, 2, 3, 4]) {
      const key = label + '-' + i;
      assert.match(hashes[key], /^[a-f0-9]{64}$/);
      if (argv[2]) {
        const file = join(argv[2], mode + '-' + key + '.webp');
        assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hashes[key], file);
      }
      if (i < 4 && label === 'saved') {
        if (mode === 'original') assert.equal(hashes[key], base.baseline.captures['archive-' + i]);
        else assert.notEqual(hashes[key], studies.original.hashes[key]);
      }
      for (const patch of Object.values(measures[key])) {
        assert(patch.count > 0 && patch.mean >= 0 && patch.mean <= 255 && patch.clipped <= patch.count);
      }
    }
    const piano = measures[label + '-1'], floor = measures[label + '-2'], bowl = measures[label + '-4'].bowl;
    assert.equal(bowl.count, measures['saved-4'].bowl.count);
    rows.push({ mode, label, wall: piano.wall.mean, shadow: piano.pianoShadow.mean, score: piano.score.mean,
      detail: piano.score.deviation, carpet: floor.carpet.mean, foot: floor.tableFoot.mean,
      mirror: measures[label + '-3'].mirrorWall.mean, bowlClipPct: +(100 * bowl.clipped / bowl.count).toFixed(1) });
  }
  for (const i of [1, 2, 3]) {
    for (const variant of ['upper', 'passage', 'saved']) {
      assert.notEqual(hashes[variant + '-' + i], hashes['fixture-' + i]);
    }
    assert.notEqual(hashes['unshadowed-' + i], hashes['saved-' + i]);
  }
}
assert.deepEqual(studies.original.settings, studies.clean.settings);
console.table(rows);
