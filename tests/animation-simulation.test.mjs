import test from 'node:test';
import assert from 'node:assert/strict';
import { seededRandom, Simulation } from '../src/Animation/Simulation.ts';

test('fixed replay agrees across frame schedules, pauses and backward seeks', async () => {
  const simulation = new Simulation();
  let random, values, resets = 0;
  async function sample(seconds) {
    const done = await simulation.advance(seconds, () => {
      random = seededRandom(17);
      values = [];
      resets++;
    }, async (time, delta) => {
      assert.equal(delta, time === 0 ? 0 : 1 / 60);
      values.push([time, random()]);
    });
    assert.ok(done);
    return [...values];
  }
  const initial = await sample(1);
  assert.equal(initial.length, 61);
  assert.deepEqual(await sample(1), initial);
  assert.equal(resets, 1);
  await sample(0);
  for (const t of [0.1, 0.34, 0.52, 0.917]) await sample(t);
  assert.deepEqual(await sample(1), initial);
  assert.equal(resets, 2);
});

test('long seeks yield, and invalidating a pending step discards its progress', async () => {
  const simulation = new Simulation();
  const steps = [];
  const step = async time => steps.push(time);
  assert.equal(await simulation.advance(4, () => {}, step), false);
  assert.equal(steps.length, 120);
  assert.equal(await simulation.advance(4, () => {}, async () => simulation.invalidate()), false);
  assert.equal(await simulation.advance(0, () => {}, step), true);
  assert.equal(steps.at(-1), 0);
});
