import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { compare, summarizeTrial } from './sustained-checks.mjs';
import { stats } from './frame-times.mjs';

const [pilot, audit, output] = argv.slice(2);
const local = file => new URL(file, import.meta.url);
const read = file => JSON.parse(readFileSync(file));
const baseline = read(local('rendering-r9.1.json'));
const data = pilot ? { ...read(pilot), ...read(audit) }
  : JSON.parse(gunzipSync(readFileSync(local('rendering-r9.2.samples.json.gz'))));
const { still, room, arena, replacement } = data;
const direct = baseline.rooms.direct;
assert.equal(still.inputs, direct.inputs);
assert.equal(room.inputs, direct.inputs);
assert.equal(still.hash, read(local('rendering-r8.5.json')).frames[2].webp);
assert.equal(createHash('sha256').update(arena.image).digest('hex'), baseline.arena.cases.stress.image);
assert.deepEqual(replacement.writes, Array(4).fill([[0, 32], [16, 4]]).flat());
const groups = Array.from({ length: 6 }, () => ({}));
assert.equal(still.trials.length, 18);
for (const [i, trial] of still.trials.entries()) {
  const { block, variant, writes } = trial;
  assert.equal(block, Math.floor(i / 3));
  const base = direct.trials.still.writes;
  assert.deepEqual(writes, variant === 'range' ? { ...base, bufferWrites: 1, bufferBytes: 4 } : base);
  const sample = summarizeTrial(trial, 600, i * 721 + 121, 'still');
  assert.equal(sample.rebuilds, 0);
  groups[block][variant] = sample;
}
const variants = ['full', 'range', 'repeat'];
assert.equal(new Set(groups.map(g => Object.keys(g).join())).size, 6);
for (const group of groups) assert.deepEqual(Object.keys(group).sort(), variants);
// compare() expects alternating orders. The six permutations put the
// reference first for the first three blocks and the candidate first for the last three.
const paired = [0, 3, 1, 4, 2, 5].map(i => groups[i]);
for (const [i, group] of paired.entries()) {
  const keys = Object.keys(group);
  assert.equal(keys.indexOf('full') < keys.indexOf('range'), i % 2 === 0);
}
const comparisons = {};
for (const metric of ['host', 'frame', 'interval']) {
  const p95 = Object.fromEntries(variants.map(key =>
    [key, stats(groups.map(g => g[key].metrics[metric].p95Ms)).medianMs]));
  comparisons[metric] = { ...compare(paired, 'range', 'full', metric, 'full'), p95 };
}

const time = { calls: 1, bytes: 4 };
const rows = room.rows;
assert.deepEqual(rows.still, { time });
assert.deepEqual(rows.one, { time, instance: time });
assert.deepEqual(rows.reset, rows.one);
assert.deepEqual(rows.held, { time });
assert(rows.parent.model.bytes > 0 && rows.parent.inverse.bytes > 0 && !rows.parent.instance);
assert(rows.camera.camera && rows.camera.light && !rows.camera.model);
assert.equal(rows.many.instance.calls, direct.resources.batches);
assert.deepEqual(rows.restored, rows.many);
assert(rows.independent.model.calls === direct.resources.batches && rows.independent.inverse.bytes > 0);
assert.deepEqual(rows.independent, rows.independentReset);
assert.equal(rows.material.material.calls, 1);
assert.equal(rows.materialEdit.material.calls, 1);
assert.equal(rows.first.model.bytes + rows.first.inverse.bytes + rows.first.instance.bytes, 1205 * 160);
assert(arena.rows.tick35.particle && arena.rows.tick35.light && arena.rows.tick35.shadow);
assert.deepEqual(arena.rows.overlay, { circles: { calls: 1, bytes: 6160 } });
assert.deepEqual(arena.rows.clear, { circles: time });
function summarize({ timing, rows }) {
  const { samples, batches, mirrorBytes } = timing;
  const median = Object.fromEntries(Object.entries(samples).map(([key, values]) => {
    assert.equal(values.length, 11);
    return [key, stats(values.slice(1)).medianMs];
  }));
  return { batches, mirrorBytes, median, rows };
}
const report = { product: still.product, adapter: still.adapter, inputs: still.inputs,
  comparisons, groups, room: summarize(room), arena: summarize(arena), replacement };
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(data)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
if (!pilot) assert.deepEqual(report, read(local('rendering-r9.2.json')));
console.log(comparisons, report.room.median, report.arena.median);
