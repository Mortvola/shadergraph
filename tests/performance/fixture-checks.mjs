import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { loads, replay, seed } from './arena-model.mjs';
import { summarizeTrial } from './sustained-checks.mjs';

const archive = JSON.parse(readFileSync(new URL('rendering-r8.6.json', import.meta.url)));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function reviewRooms(rooms) {
  assert.deepEqual(Object.keys(rooms), ['control', 'direct', 'unassigned', 'static', 'probe', 'full']);
  const report = {};
  for (const [name, room] of Object.entries(rooms)) {
    const { motion, frames, ...meta } = room;
    const mode = ['unassigned', 'static'].includes(name) ? 'direct' : name;
    const saved = archive.trials.find(t => t.mode === mode);
    assert.equal(room.mode, name);
    assert.equal(room.inputs, saved.inputs);
    assert.deepEqual(room.before, room.after);
    assert.deepEqual(room.resources, saved.resources);
    assert.equal(frames.length, 3);
    for (const [i, frame] of frames.entries()) {
      const match = saved.frames[i];
      for (const key of ['camera', 'png', 'ev', 'bake']) assert.deepEqual(frame[key], match[key]);
      assert.deepEqual(frame.reflections, name === 'unassigned'
        ? { ...match.reflections, probe: null } : match.reflections);
    }
    const tasks = name === 'direct' ? ['camera', 'table', 'still'] :
      name === 'control' ? ['still', 'table', 'camera'] : ['table'];
    assert.deepEqual(Object.keys(motion), tasks);
    const trials = {};
    for (const [i, task] of tasks.entries()) {
      const t = trials[task] = summarizeTrial(motion[task], 600, 121 + 721 * i, task);
      if (t.gpu === 'supported') assert.equal(t.rebuilds, task === 'table' ? 1800 : 0);
      assert(t.writes.indexed > 0);
    }
    report[name] = { ...meta, frames, trials };
  }
  return report;
}

export function checkRestarts(cycles) {
  assert.equal(cycles.length, 24);
  for (const [i, row] of cycles.entries()) {
    const n = i + 1;
    assert.equal(row.requests, n * 3);
    assert.equal(row.accepted, n);
    assert.equal(row.rejected, n * 2);
    for (const key of ['pending', 'geometry', 'systems', 'buffers', 'instances']) assert.equal(row[key], 0, key);
    assert(row.allocated.buffers > 0 && row.allocated.instanceBuffers > 0);
  }
}

export function checkReplay(load, outcome) {
  const expected = replay(load, 60);
  for (const hz of [30, 144]) {
    const actual = replay(load, hz);
    for (const key of ['events', 'actors', 'shots']) assert.deepEqual(actual[key], expected[key]);
  }
  // Browser records ticks 0..840 including setup, warmup and the priming frame.
  expected.step();
  assert.deepEqual(outcome.events, expected.events);
  assert.equal(outcome.events.length, 14 * load.shots);
  assert.equal(outcome.actors.length, load.actors);
  for (const [i, actor] of outcome.actors.entries()) {
    const a = expected.actors[i];
    assert.equal(actor.hits, a.hits);
    assert(Math.abs(actor.x - a.x) < 1e-12 && Math.abs(actor.z - a.z) < 1e-12);
  }
  const bursts = [];
  for (let tick = 0; tick < 840; tick += 120) {
    bursts.push([tick + 35, load.shots, ...Array(load.emitters).fill(32)],
      [tick + 119, 0, ...Array(load.emitters).fill(0)]);
  }
  assert.deepEqual(outcome.bursts, bursts);
  return { hits: outcome.actors.map(a => a.hits), trace: hash(JSON.stringify(outcome.events)) };
}

export const budgets = { normal: { host: 5, frame: 16.67 }, stress: { host: 10, frame: 33.33 } };

export function reviewArena(data) {
  assert.deepEqual(Object.keys(data), Object.keys(loads));
  const cases = {};
  for (const [name, { trial, outcome, image, cycles, ...meta }] of Object.entries(data)) {
    const load = loads[name];
    assert.deepEqual(meta.load, load);
    if (name === 'normal') checkRestarts(cycles);
    else assert.equal(cycles.length, 0);
    assert.equal(meta.peak.cubes, 5 + load.actors + load.shots);
    assert.equal(meta.peak.batches, 1);
    assert.equal(meta.peak.shots, load.shots);
    assert.deepEqual(meta.peak.live, Array(load.emitters).fill(32));
    assert.equal(meta.idle.shots, 0);
    assert.deepEqual(meta.idle.live, Array(load.emitters).fill(0));
    assert.equal(meta.end.shots, 0);
    assert.deepEqual(meta.end.live, meta.peak.live);
    assert.equal(meta.inputs, hash('[]'));
    assert.match(image, /^data:image\/webp;base64,/);
    const sample = summarizeTrial(trial, 600, 241, name, 1);
    if (sample.gpu === 'supported') assert.equal(sample.rebuilds, 600);
    const misses = {};
    for (const [tier, limits] of Object.entries(budgets)) {
      misses[tier] = Object.keys(limits).filter(key => sample.metrics[key] && sample.metrics[key].p95Ms > limits[key]);
    }
    cases[name] = { ...meta, ...checkReplay(load, outcome), image: hash(image), sample, misses };
  }
  return { seed, budgets, cases, restarts: data.normal.cycles.at(-1) };
}
