import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { compare as drift } from './calibration-metrics.mjs';
import { stats } from './frame-times.mjs';
import { selected, targets } from './reflection-settings.mjs';
import { compare, review } from './sustained-checks.mjs';

const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const baseline = load('rendering-r8.5.json');
const reference = load('rendering-r8.4.json').runs[selected];
const direct = baseline.frames[2].webp;
const reflected = baseline.frames[5].webp;
const bytes = 4194320;

export function checkRefresh({ states, refreshes }) {
  const empty = states.assigned.memory;
  function verifyMemory(memory, bound) {
    const delta = bound ? bytes : 0;
    assert.equal(memory.residentBytes, empty.residentBytes + delta);
    assert.equal(memory.allocatedBytes, empty.allocatedBytes + delta);
    assert.equal(memory.available, empty.available - delta);
  }
  assert.equal(refreshes.length, 11);
  for (const row of refreshes) {
    verifyMemory(row.memory, true);
    assert.equal(row.hash, reflected);
    assert.equal(row.facesMs.length, 6);
    assert([row.wallMs, row.filterMs, ...row.facesMs].every(v => v > 0 && Number.isFinite(v)));
    assert(row.allocatedBytes > row.memory.allocatedBytes);
    assert.equal(row.allocatedBytes, refreshes[0].allocatedBytes);
  }
  function state(key, status, hash, ref = 'resolved') {
    const row = states[key];
    assert.equal(row.reference, ref, key);
    assert.equal(row.status, status, key);
    const bound = status !== 'Needs capture';
    assert.equal(row.bound, bound, key);
    verifyMemory(row.memory, bound);
    if (hash) assert.equal(row.hash, hash, key);
  }
  for (const k of ['assigned', 'displaced', 'returned', 'reassigned']) state(k, 'Needs capture', direct);
  for (const k of ['ready', 'restored', 'recaptured', 'recovered']) state(k, 'Ready', reflected);
  state('missing', 'Needs capture', direct, 'missing');
  for (const k of ['unassigned', 'cancelled']) state(k, 'Needs capture', direct, 'unassigned');
  state('stale', 'Stale');
  state('changed', 'Ready');
  state('restoring', 'Stale');
  assert.notEqual(states.stale.hash, reflected);
  assert.notEqual(states.stale.hash, states.changed.hash, 'New capture must reflect moved geometry');
  assert.notEqual(states.restoring.hash, reflected);
  const samples = refreshes.map(r => ({ wallMs: r.wallMs, filterMs: r.filterMs,
    sixFacesMs: r.facesMs.reduce((a, b) => a + b, 0) }));
  return { cold: samples[0], warm: Object.fromEntries(Object.keys(samples[0]).map(k =>
    [k, stats(samples.slice(1).map(r => r[k]))])), residentDelta: bytes,
    scratchDelta: refreshes[0].allocatedBytes - empty.allocatedBytes - bytes, states };
}

export function checkSurface({ frames, motion, rows, box, restored, controls }) {
  assert.deepEqual(box, baseline.box);
  assert.equal(restored, reflected);
  assert(controls > 0);
  assert.deepEqual(motion, reference.motion);
  assert.equal(frames.length, 14);
  let patchesChecked = 0;
  for (const [j, frame] of frames.entries()) {
    const { mode, i, dx, png } = reference.frames[j];
    assert.deepEqual([frame.mode, frame.i, frame.dx, frame.png], [mode, i, dx, png]);
    if (dx) continue;
    assert.deepEqual(frame.patches, baseline.frames[i + (mode === 'on' ? 3 : 0)].patches);
    if (mode === 'off') continue;
    for (const [name, original] of Object.entries(baseline.frames[i].patches)) {
      if (targets[i].includes(name)) continue;
      const current = frame.patches[name];
      for (const [metric, change] of Object.entries(drift(original, current))) {
        assert.equal(original[metric] === null, current[metric] === null);
        assert(!change?.changed, name + ' ' + metric);
      }
      patchesChecked++;
    }
  }
  assert.equal(rows.original.directY, baseline.frames[2].patches.tableHighlights.Y);
  assert.equal(rows.original.tableY, baseline.frames[5].patches.tableHighlights.Y);
  assert(rows.small.pixels < rows.original.pixels && rows.original.pixels < rows.large.pixels);
  assert.notEqual(rows['0.1'].tableY, rows['0.65'].tableY);
  const sweep = {};
  for (const [mode, { times, ...row }] of Object.entries(rows)) {
    assert(row.pixels > 0 && row.pixels <= 1400 * 1050 && row.meanMaxRGB > 0);
    assert.equal(times.length, 15);
    assert(times.every(t => t.length === 2 && t.every(v => Number.isFinite(v) && v > 0)));
    sweep[mode] = { ...row, frame: stats(times.map(t => t[0])), lighting: stats(times.map(t => t[1])) };
  }
  return { motion, controls, sweep, patchesChecked, imagesChecked: frames.length };
}

// Rotation can wrap a specific pair. Alternate reference-first and
// candidate-first blocks before applying the R9.0 A/A threshold.
function paired(groups, candidate, control) {
  const before = [], after = [];
  for (const [i, group] of groups.entries()) {
    const keys = Object.keys(group);
    (keys.indexOf(control) < keys.indexOf(candidate) ? before : after).push(i);
  }
  assert.equal(before.length, 3);
  const order = before.flatMap((i, j) => [i, after[j]]);
  const runs = order.map(i => groups[i]);
  const deltas = {};
  for (const key of ['host', 'interval', 'frame', 'lighting', 'geometry', 'shadows']) {
    const { pairs, ...result } = compare(runs, candidate, control, key);
    deltas[key] = { ...result, pairs: groups.map((_, i) => pairs[order.indexOf(i)]) };
  }
  return { control, controlFirst: before, deltas };
}

export function checkProbes({ table, refresh, surface }) {
  const { groups, summary, product, adapter, inputs, status } = review(table);
  assert.equal(status, 'supported');
  for (const run of [refresh, surface]) {
    assert.equal(run.product, product);
    assert.equal(run.adapter, adapter);
    assert.equal(run.inputs, inputs);
  }
  for (const group of groups) for (const mode of ['unassigned', 'assigned', 'refreshed', 'repeat']) {
    assert.equal(group[mode].rebuilds, 1800);
  }
  return { product, adapter, inputs, summary, writes: groups[0].assigned.writes,
    assignment: paired(groups, 'assigned', 'unassigned'), sampling: paired(groups, 'refreshed', 'assigned'),
    total: paired(groups, 'refreshed', 'unassigned'), refresh: checkRefresh(refresh), surface: checkSurface(surface) };
}
