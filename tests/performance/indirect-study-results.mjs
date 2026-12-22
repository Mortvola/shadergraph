import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const trials = argv.length > 2 ? argv.slice(2).map(path => read(join(path, 'report.json')))
  : read(new URL('./rendering-r6.3.json', import.meta.url));
const rows = [];
const methods = ['hybrid', 'probes', 'dense', 'fine', 'hybridHQ', 'fineHQ', 'runtime8', 'runtime32'];
for (const [index, trial] of trials.entries()) {
  const { inputs, results, preparation, leak, spill, convergence } = trial;
  assert.deepEqual(inputs, trials[0].inputs);
  for (const key of ['leak', 'spill', 'convergence']) assert.deepEqual(trial[key], trials[0][key]);
  assert.equal(inputs.geometry.placements, 1083);
  assert.equal(inputs.geometry.triangles, 142384);
  assert.deepEqual(inputs.density.map(entry => entry.pages), [1, 1, 4]);
  assert.equal(spill.closed, 0);
  assert(spill.gap > 0 && spill.passage > 0 && Math.abs(spill.open - spill.gap - spill.passage) < 0.0001);
  assert.equal(leak.atlas.max, 0);
  assert.equal(leak.inside.max, 0);
  assert(leak.straddling.count > 0 && leak.straddling.max > 0);
  assert(convergence.rgb.relative < 0.01 && convergence.contact.relative < 0.03);
  for (const { size, gpu, bytes } of Object.values(preparation)) {
    assert.equal(bytes, size.reduce((a, b) => a*b, 8));
    assert.equal(gpu.samples, 5);
  }
  for (const name of methods) {
    const { floor, moving, temporal, timing } = results[name];
    for (const key of ['floor', 'moving', 'temporal']) {
      assert.deepEqual(results[name][key], trials[0].results[name][key], name + ' changed ' + key);
    }
    for (const error of [...Object.values(floor), moving, temporal]) {
      assert(Number.isFinite(error.meanAbsolute) && Number.isFinite(error.relative) && error.relative >= 0);
    }
    assert.equal(timing.samples, 21);
    assert(timing.p95Ms >= timing.medianMs && timing.medianMs >= 0);
    if (name.startsWith('runtime')) assert(temporal.relative > 0);
    else assert.equal(temporal.relative, 0);
    rows.push({ trial: index + 1, name, rgb: floor.rgb.relative, contact: floor.contact.relative,
      wood: floor.wood.relative, moving: moving.relative, median: timing.medianMs, p95: timing.p95Ms });
  }
  assert.deepEqual(results.hybrid.moving, results.probes.moving);
  assert(results.hybridHQ.floor.rgb.relative < results.hybrid.floor.rgb.relative);
  assert(results.hybridHQ.floor.contact.relative < results.probes.floor.contact.relative);
  assert(results.hybridHQ.floor.wood.relative < results.probes.floor.wood.relative);
  assert(results.fineHQ.floor.rgb.relative < results.fine.floor.rgb.relative);
  assert(results.runtime32.floor.rgb.relative < results.runtime8.floor.rgb.relative);
}
console.table(rows);
