// Check the archived visual review offline, or pass a fresh output directory
// to verify the generated WebPs as well.
import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const archive = version => new URL('./rendering-r' + version + '.json', import.meta.url);
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const { projects, reviews } = read(argv[2] ? join(argv[2], 'report.json') : archive('2.8.1'));
const baseline = read(archive('2.8.0'));
const night = read(archive('2.6.8.4'));
for (const [id, control] of Object.entries(baseline.projects)) assert.deepEqual(projects[id], control);
const rows = [];
for (const mode of ['saved', 'pbr']) {
  const { cameras, hashes, comparisons } = reviews[mode];
  assert.deepEqual(cameras, baseline.baseline.cameras);
  const verify = key => {
    assert.match(hashes[key], /^[a-f0-9]{64}$/);
    if (argv[2]) {
      const path = join(argv[2], (mode === 'saved' ? '' : 'pbr-') + key + '.webp');
      assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), hashes[key], path);
    }
  };
  if (mode === 'saved') verify('hidden-3');
  for (const i of [1, 2, 3]) {
    for (let step = -3; step <= 3; step++) {
      const pose = i + (step ? '_' + step : '');
      for (const lighting of ['global', 'local', 'hdr', 'rotated']) {
        const key = lighting + '-' + pose;
        verify(key);
        if (mode === 'saved' && ['global', 'local'].includes(lighting)) {
          assert.equal(hashes[key], night.captures[key], key);
        }
      }
      for (const test of ['probe', 'gain', 'rotation']) {
        const result = comparisons[test + '-' + pose];
        assert(result.changed > 0 && result.strong <= result.changed);
        if (!step) rows.push({ mode, i, test, strong: result.strong,
          bench: result.bench?.mean, leather: result.leather?.mean, tabletop: result.tabletop?.mean });
      }
    }
  }
}
const exit = reviews.saved.fixtureExit;
assert.equal(exit.length, 7);
assert(exit[0].visible && !exit.at(-1).visible && exit.every(frame => frame.response.changed));
for (const test of ['probe', 'rotation']) {
  for (const [i, material] of [[1, 'bench'], [3, 'leather']]) {
    const key = test + '-' + i;
    assert.equal(reviews.saved.comparisons[key][material].changed, 0);
    assert(reviews.pbr.comparisons[key][material].changed > 0);
  }
}
console.table(rows);
