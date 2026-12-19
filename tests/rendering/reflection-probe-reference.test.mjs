import assert from 'node:assert/strict';
import test from 'node:test';
import { projectReflection } from './reflection-probe-reference.mjs';

const project = (position, ray, fade = 1) => projectReflection(position, ray, [2, 1, -3], [4, 1, 3], fade);

test('centered rays keep their direction, including negative and parallel axes', () => {
  for (const ray of [[1, 0, 0], [0, -1, 0], [0, 0, -1], [4, 1, 3]]) {
    assert.deepEqual(project([2, 1, -3], ray, 4),
      { direction: ray.map(x => x / Math.hypot(...ray)), weight: 1 });
  }
});

test('off-center rays sample the exit point relative to the capture origin', () => {
  assert.deepEqual(project([5, 1, -3], [0, 0, -1]),
    { direction: [3 / Math.hypot(3, 3), 0, -3 / Math.hypot(3, 3)], weight: 1 });
  const diagonal = project([2, 1, -3.5], [1, 2, 1]);
  assert.deepEqual(diagonal.direction, [0.5 / Math.hypot(0.5, 1), 1 / Math.hypot(0.5, 1), 0]);
});

test('nearest wall controls fade and exact boundaries always fall back', () => {
  assert.equal(project([5.75, 1, -3], [-1, 0, 0]).weight, 0.25);
  assert.equal(project([5.75, 1, -3], [-1, 0, 0], 0).weight, 1);
  assert.equal(project([6, 1, -3], [-1, 0, 0], 0), null);
  assert.equal(project([2, 1, -7], [0, 0, 1]), null);
});
