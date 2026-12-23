import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { compare, review } from './sustained-checks.mjs';
import { checkShadows } from './shadow-checks.mjs';

const [pilot, audit, output] = argv.slice(2);
const local = file => new URL(file, import.meta.url);
const read = file => JSON.parse(readFileSync(file));
const data = pilot ? { ...read(pilot), ...read(audit) }
  : JSON.parse(gunzipSync(readFileSync(local('rendering-r9.4.samples.json.gz'))));
const { table, room, arena } = data;
const { groups, comparisons, ...setup } = review(table);
assert.equal(setup.status, 'supported');
assert.equal(room.inputs, setup.inputs);
assert.equal(room.hash, table.trials.find(t => t.mode === 'unassigned').hash);
for (const trial of [room, arena]) {
  assert.equal(trial.adapter, setup.adapter);
  assert.equal(trial.product, setup.product);
}
// Rotation crosses the pair boundary in blocks 2 and 3. Group p95 deltas
// by actual relative order as well as by the protocol's rotation direction.
const paired = [0, 1, 3, 2, 4, 5].map(i => groups[i]);
for (const [i, group] of paired.entries()) {
  const keys = Object.keys(group);
  assert.equal(keys.indexOf('unassigned') < keys.indexOf('static'), i % 2 === 0);
}
const byOrder = Object.fromEntries(Object.keys(comparisons.static.metrics).map(metric =>
  [metric, compare(paired, 'static', 'unassigned', metric)]));
const writes = Object.fromEntries(['unassigned', 'static'].map(k => [k, groups[0][k].writes]));
const results = checkShadows(data);
for (const group of groups) for (const mode of Object.keys(writes)) {
  assert.equal(group[mode].rebuilds, 3 * setup.frames);
}
assert.equal(writes.unassigned.draws - writes.static.draws,
  results.transitions.movable3.draws - results.transitions.static3.draws);
const report = { ...setup, writes, rotation: comparisons.static.metrics, byOrder, ...results };
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(data)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
if (!pilot) assert.deepEqual(report, read(local('rendering-r9.4.json')));
console.log(report.study, report.actors, byOrder);
