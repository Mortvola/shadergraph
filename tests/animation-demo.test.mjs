import test from 'node:test';
import assert from 'node:assert/strict';
import { examples, move, sample } from '../src/AnimationEditor/demo.ts';

test('sample interpolates unsorted keys and holds the endpoints', () => {
  const track = new Map([[50, 10], [10, 0]]);
  assert.deepEqual([0, 10, 30, 50, 60].map(time => sample(track, time)), [0, 0, 5, 10, 10]);
  assert.equal(sample(new Map(), 12), 0);
});

test('a summary drag moves only the keyed axes and preserves the source', () => {
  const [{ tracks }] = examples();
  const next = move(tracks, -1, 60, 58.5);
  assert.equal(next[0].get(58.5), 10);
  assert.equal(next[2].get(58.5), 0);
  assert.equal(next[0].has(60), false);
  assert.equal(next[1], tracks[1]);
  assert.equal(tracks[0].get(60), 10);
});

test('reject collisions for the entire group but allow independent axes', () => {
  const [{ tracks }] = examples();
  assert.equal(move(tracks, -1, 0, 12), tracks);
  assert.equal(move(tracks, -1, 0, 61), tracks);
  assert.equal(move(tracks, 0, 0, 12)[0].get(12), 0);
});
