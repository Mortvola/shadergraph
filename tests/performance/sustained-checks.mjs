import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { stats } from './frame-times.mjs';
import { order } from './sustained-plan.mjs';

const baseline = JSON.parse(readFileSync(new URL('rendering-r8.5.json', import.meta.url)));
const round = value => +value.toFixed(3);
const duration = ms => Number.isFinite(ms) && ms >= 0;
const columns = { frame: 1, geometry: 2, lighting: 3, shadows: 4, point0: 7, point1: 8, spot: 9 };

export function summarizeTrial(trial, frames, first, mode, shadowCount = 3) {
  const { playback, rows, gpu, writes } = trial;
  assert.equal(trial.mode, mode);
  assert.equal(trial.first, first);
  assert.equal(rows.length, frames);
  let late = 0, streak = 0, longest = 0;
  for (const [i, row] of rows.entries()) {
    assert.equal(row.length, 3);
    assert.equal(row[0], first + i, 'Mismatched playback frame');
    assert(duration(row[1]) && duration(row[2]), 'Invalid host or interval sample');
    if (row[2] > 25) {
      late++;
      longest = Math.max(longest, ++streak);
    } else streak = 0;
  }
  const metrics = { host: stats(rows.map(r => r[1])), interval: stats(rows.map(r => r[2])) };
  assert.deepEqual(metrics.host, playback.host);
  assert.deepEqual(metrics.interval, playback.interval);
  assert.equal(late, playback.over25ms);
  assert(duration(playback.drainMs) && duration(playback.elapsedMs) && playback.elapsedMs > 0);
  const result = { mode, metrics, late, lateFraction: late / frames, longest,
    elapsedMs: playback.elapsedMs, drainMs: playback.drainMs, ...(writes ? { writes } : {}) };
  if (mode === 'plain') {
    assert.equal(gpu, undefined);
    return result;
  }
  assert(gpu && ['supported', 'unsupported'].includes(gpu.status), gpu?.error || 'Invalid timing status');
  assert.deepEqual(gpu.lost, [], 'Lost GPU samples');
  if (gpu.status === 'unsupported') {
    assert.deepEqual(gpu.samples, []);
    return { ...result, gpu: 'unsupported' };
  }
  assert.equal(gpu.samples.length, frames, 'Missing GPU samples');
  let rebuilds = 0;
  for (const [i, row] of gpu.samples.entries()) {
    assert.equal(row[0], rows[i][0], 'Mismatched GPU frame');
    assert.equal(row.length, 7 + shadowCount);
    assert(row.slice(1, 5).every(duration), 'Invalid GPU sample');
    const shadows = row.slice(7).filter(ms => ms !== null);
    assert.equal(row[6], shadowCount);
    assert.equal(row[5], shadows.length);
    assert(shadows.every(duration));
    assert.equal(row[4], shadows.reduce((sum, ms) => sum + ms, 0));
    rebuilds += shadows.length;
  }
  // A cache hit costs zero rebuild time. Pass ranges may overlap on the GPU.
  for (const [key, column] of Object.entries(columns)) {
    if (column >= 7 + shadowCount) continue;
    metrics[key] = stats(gpu.samples.map(row => row[column] ?? 0));
  }
  return { ...result, gpu: gpu.status, rebuilds };
}

// Use the largest absolute paired A/A p95 difference before evaluating any
// candidate. Require both order medians to exceed it in the same direction.
export function compare(blocks, candidate, reference, metric, control = 'unassigned') {
  const delta = (block, a, b) => round(block[a].metrics[metric].p95Ms - block[b].metrics[metric].p95Ms);
  const noise = Math.max(...blocks.map(b => Math.abs(delta(b, 'repeat', control))));
  const pairs = blocks.map(b => delta(b, candidate, reference));
  const [forward, reverse] = [0, 1].map(order => stats(pairs.filter((_, i) => i % 2 === order)).medianMs);
  const verdict = Math.min(forward, reverse) > noise ? 'higher'
    : Math.max(forward, reverse) < -noise ? 'lower' : 'inconclusive';
  return { noise, pairs, forward, reverse, verdict };
}

export function review(table) {
  const { blocks, warmup, frames, trials, inputs, camera, size, placements, product, adapter } = table;
  assert.equal(inputs, baseline.inputs);
  assert.equal(camera, baseline.frames[2].metadata.camera.nodeId);
  assert.deepEqual(size, [1400, 1050]);
  assert.equal(placements, 1205);
  assert.deepEqual([blocks, warmup, frames], [6, 120, 600]);
  assert.equal(trials.length, blocks * order(0).length);
  const groups = Array.from({ length: blocks }, () => ({}));
  let index = 0;
  for (const [block, group] of groups.entries()) {
    for (const mode of order(block)) {
      const t = trials[index];
      assert.equal(t.block, block);
      assert(t.writes.draws > 0 && t.writes.indexed > 0 && t.writes.indexed <= t.writes.draws);
      for (const name of ['bufferWrites', 'bufferBytes', 'textureWrites']) {
        assert(Number.isSafeInteger(t.writes[name]) && t.writes[name] >= 0);
      }
      assert.equal(t.hash, baseline.frames[mode === 'refreshed' ? 5 : 2].webp);
      group[mode] = summarizeTrial(t, frames, index * (warmup + frames + 1) + warmup + 1, mode);
      assert.deepEqual(t.writes, groups[0][mode].writes);
      index++;
    }
    for (const mode of ['plain', 'repeat', 'assigned', 'refreshed']) {
      assert.deepEqual(group[mode].writes, group.unassigned.writes);
    }
  }
  const status = groups[0].unassigned.gpu;
  for (const group of groups) for (const trial of Object.values(group)) {
    if (trial.mode !== 'plain') assert.equal(trial.gpu, status);
  }
  const comparisons = {};
  for (const [candidate, reference] of [
    ['unassigned', 'plain'], ['static', 'unassigned'], ['assigned', 'unassigned'], ['refreshed', 'assigned'],
  ]) {
    const metrics = Object.keys(groups[0][reference].metrics);
    comparisons[candidate] = { reference, metrics: Object.fromEntries(metrics.map(metric =>
      [metric, compare(groups, candidate, reference, metric)])) };
  }
  const summary = {};
  for (const mode of order(0)) {
    const runs = groups.map(group => group[mode]);
    const medianP95 = {};
    for (const key of Object.keys(runs[0].metrics)) {
      medianP95[key] = stats(runs.map(run => run.metrics[key].p95Ms)).medianMs;
    }
    summary[mode] = {
      medianP95, late: runs.reduce((sum, run) => sum + run.late, 0),
      hostMisses: runs.filter(run => run.metrics.host.p95Ms > 5).length,
      gpuMisses: runs[0].gpu === 'supported' ? runs.filter(run => run.metrics.frame.p95Ms > 16.67).length : null,
    };
  }
  return { product, adapter, status, inputs, camera, placements, size, frames, warmup, summary, comparisons, groups };
}
