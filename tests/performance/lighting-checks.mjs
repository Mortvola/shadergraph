import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { loads, seed } from './arena-model.mjs';
import { checkReplay } from './fixture-checks.mjs';
import { stats } from './frame-times.mjs';
import { arenaModes, arenaOptions, extraPasses, lightingOrder, roomModes } from './lighting-plan.mjs';
import { compare, summarizeTrial } from './sustained-checks.mjs';

const baseline = JSON.parse(readFileSync(new URL('rendering-r8.5.json', import.meta.url)));
const frames = 600;
const warmup = 120;
const blocks = 6;
const size = mode => mode === 'half' ? [700, 525] : [1400, 1050];

export function lightingTrial(t, index, arena) {
  const count = arena ? Number(t.mode !== 'unshadowed') : 3;
  const start = arena ? 120 : 0;
  const first = (arena ? index % arenaModes.length : index) * (start + warmup + frames + 1) + start + warmup + 1;
  const offset = 7 + count;
  const gpu = t.gpu && { ...t.gpu, samples: t.gpu.samples.map(row => row.slice(0, offset)) };
  const trial = summarizeTrial({ ...t, gpu }, frames, first, t.mode, count);
  if (t.mode === 'plain') return trial;
  assert.equal(trial.gpu, 'supported');
  assert.equal(trial.rebuilds, arena ? count * frames : 0);
  for (const row of t.gpu.samples) assert.equal(row.length, offset + extraPasses.length);
  for (const [i, pass] of extraPasses.entries()) {
    const samples = t.gpu.samples.map(row => row[offset + i]);
    const optional = pass === 'Bloom blur' || pass === 'Exposure meter';
    assert(samples.every(ms => (optional && ms === null) || (Number.isFinite(ms) && ms >= 0)), pass);
    const active = samples.filter(ms => ms !== null);
    if (active.length) trial.metrics[pass] = { ...stats(samples.map(ms => ms ?? 0)), active: active.length };
  }
  const bloom = arena && !['noParticles', 'noBloom'].includes(t.mode);
  // First measured tick is 241. Each burst submits billboard draws at
  // phases 0..60, including the boundary tick of the next cycle.
  const blur = offset + extraPasses.indexOf('Bloom blur');
  for (const [i, row] of t.gpu.samples.entries()) {
    assert.equal(row[blur] !== null, bloom && (i + 1) % 120 <= 60, 'Unexpected bloom activity');
  }
  assert(!trial.metrics['Exposure meter']);
  return trial;
}

function checkArena(t) {
  const { mode, peak, idle, end } = t;
  const load = { ...loads.stress, emitters: mode === 'noParticles' ? 0 : 16 };
  assert.deepEqual(t.lighting, arenaOptions(mode));
  assert.deepEqual(t.lights, ['point', ...Array(mode === 'single' ? 0 : 7).fill('spot')]);
  assert.equal(peak.batches, mode === 'mixed' ? 2 : 1);
  assert.equal(peak.cubes, 5 + loads.stress.actors + loads.stress.shots);
  assert.equal(peak.shots, loads.stress.shots);
  assert.deepEqual(peak.live, Array(load.emitters).fill(32));
  assert.equal(idle.shots, 0);
  assert.deepEqual(idle.live, Array(load.emitters).fill(0));
  assert.equal(end.shots, 0);
  assert.deepEqual(end.live, peak.live);
  checkReplay(load, t.outcome);
}

// Preserve chronological pairs in the report. Within each reversed block
// pair, alternate reference-first and candidate-first for the decision rule.
export function relativeOrder(groups, mode) {
  const order = groups.map((_, i) => i);
  for (let i = 0; i < groups.length; i += 2) {
    const keys = Object.keys(groups[i]);
    assert.deepEqual(Object.keys(groups[i + 1]), keys.toReversed());
    if (keys.indexOf('base') > keys.indexOf(mode)) [order[i], order[i + 1]] = [i + 1, i];
  }
  return order;
}

function summarize(groups, mode) {
  const trials = groups.map(g => g[mode]);
  const metrics = Object.keys(trials[0].metrics);
  for (const trial of trials) assert.deepEqual(Object.keys(trial.metrics), metrics);
  const medianP95 = Object.fromEntries(metrics.map(key => [key,
    stats(trials.map(t => t.metrics[key].p95Ms)).medianMs]));
  const late = trials.reduce((n, t) => n + t.late, 0);
  const result = { medianP95, late, writes: trials[0].writes };
  if (mode === 'base' || mode === 'repeat') return result;
  const order = relativeOrder(groups, mode);
  const paired = order.map(i => groups[i]);
  const deltas = {};
  for (const key of ['host', 'interval', 'frame', 'lighting', 'geometry', 'shadows', 'Final composite']) {
    if (!metrics.includes(key)) continue;
    const { pairs, ...comparison } = compare(paired, mode, 'base', key, 'base');
    deltas[key] = { ...comparison, pairs: groups.map((_, i) => pairs[order.indexOf(i)]) };
  }
  return { ...result, baseFirst: order.filter((_, i) => i % 2 === 0), deltas };
}

export function reviewLighting(run, arena) {
  const { trials, product, adapter, inputs, coverage } = run;
  const modes = arena ? arenaModes : roomModes;
  assert.equal(run.warmup, warmup);
  assert.equal(run.frames, frames);
  assert.equal(trials.length, modes.length * blocks);
  if (arena) {
    assert.equal(inputs, createHash('sha256').update('[]').digest('hex'));
    assert.equal(run.seed, seed);
    assert(coverage.narrow > 0 && coverage.base > coverage.narrow && coverage.base <= 1400 * 1050);
  } else {
    assert.equal(inputs, baseline.inputs);
    assert.deepEqual(run.before, baseline.frames.slice(0, 3).map(f => f.webp));
    assert.deepEqual(run.after, run.before);
  }
  const groups = Array.from({ length: blocks }, () => ({}));
  const hashes = {};
  for (const [i, t] of trials.entries()) {
    const block = Math.floor(i / modes.length);
    const mode = lightingOrder(modes, block)[i % modes.length];
    assert.equal(t.block, block);
    assert.equal(t.mode, mode);
    assert.deepEqual(t.size, size(mode));
    assert.match(t.hash, /^[0-9a-f]{64}$/);
    hashes[mode] ??= t.hash;
    assert.equal(t.hash, hashes[mode], 'Changed image for ' + mode);
    if (arena) checkArena(t);
    else assert.deepEqual(t.writes, { draws: 255, indexed: 253, bufferWrites: 1, bufferBytes: 4, textureWrites: 0 });
    groups[block][mode] = lightingTrial(t, i, arena);
    assert.deepEqual(t.writes, groups[0][mode].writes);
  }
  for (const mode of ['plain', 'repeat']) {
    assert.equal(hashes[mode], hashes.base);
    assert.deepEqual(groups[0][mode].writes, groups[0].base.writes);
  }
  if (!arena) assert.equal(hashes.base, run.before[2]);
  if (arena) {
    assert.equal(hashes.noBloom, hashes.base);
    assert.equal(groups[0].base.writes.draws - groups[0].noBloom.writes.draws, 10);
  }
  assert.equal(new Set(Object.values(hashes)).size, modes.length - (arena ? 3 : 2));
  const summary = Object.fromEntries(modes.map(mode => [mode, summarize(groups, mode)]));
  return { product, adapter, inputs, ...(arena ? { coverage } : {}), hashes, summary, groups };
}
