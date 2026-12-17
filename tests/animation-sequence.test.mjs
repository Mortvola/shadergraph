import test from 'node:test';
import assert from 'node:assert/strict';
import { createClip, setClipTiming } from '../src/Animation/Clip.ts';
import {
  SequenceSamples, activeClips, compileSequence, crossings, dispatchCrossing,
} from '../src/Animation/Sequence.ts';

const event = (name, time) => ({ id: name, kind: 'event', name, time });
const nest = (clipId, time) => ({ id: String(clipId) + '-' + time, kind: 'clip', clipId, time });
const marker = { id: 'marker', kind: 'marker', name: 'Intro', time: 0.25 };
const clip = (duration, sequence, loop = false) => ({ ...createClip(duration), sequence, loop });
const names = (root, from, to) => crossings(root, from, to).map(hit => hit.cue.name);

test('loop crossings include start and end once each, ignore markers and agree across frame schedules', () => {
  const main = clip(2, [event('end', 2), marker, event('start', 0), event('mid', 1)], true);
  const { root } = compileSequence(1, main, () => undefined);
  const expected = ['start', 'mid', 'end', 'start', 'mid', 'end', 'start'];
  assert.deepEqual(names(root, -1, 4.2), expected);
  const times = [-1, 0, 0.25, 1, 1, 1.9, 2, 2.5, 3, 4, 4.2];
  assert.deepEqual(times.flatMap((to, i) => i ? names(root, times[i - 1], to) : []), expected);
  assert.deepEqual(names(root, 2, 0), []);
  assert.throws(() => setClipTiming(main, 1, 30), /sequence/);
});

test('nested loops stop at the parent boundary and events interleave in time order', () => {
  const child = clip(1, [event('enter', 0), event('leave', 1)], true);
  const main = clip(2, [event('beat', 0.5), nest(2, 0)], true);
  const { root } = compileSequence(1, main, () => child);
  assert.deepEqual(names(root, -1, 2), ['enter', 'beat', 'leave', 'enter', 'leave', 'enter']);
  assert.deepEqual(names(root, 1, 2), ['leave', 'enter']);
  assert.deepEqual(activeClips(root, 1.25).get(child), [0.25]);
});

test('successive instances share a clip without conflicts and nested tracks use local time', () => {
  const grandchild = clip(0.5, [event('pulse', 0.25)]);
  const child = clip(1, [nest(3, 0.5)]);
  const main = clip(2, [nest(2, 0), nest(2, 1)]);
  const { root, missing } = compileSequence(1, main, id => id === 2 ? child : grandchild);
  assert.equal(missing, 0);
  assert.deepEqual(activeClips(root, 1).get(child), [0]);
  assert.deepEqual(activeClips(root, 1.75).get(grandchild), [0.25]);
  assert.deepEqual(activeClips(root, 2).get(grandchild), [0.5]);
  assert.deepEqual(crossings(root, -1, 3).map(hit => hit.elapsed), [0.75, 1.75]);
});

test('missing assets and direct and indirect cycles are reported without recursion', () => {
  const main = clip(2, [nest(1, 0), nest(2, 0), nest(3, 0)]);
  const child = clip(1, [nest(1, 0), event('valid', 0.5)]);
  const tree = compileSequence(1, main, id => [undefined, main, child][id]);
  assert.equal(tree.missing, 3);
  assert.deepEqual(names(tree.root, -1, 1), ['valid']);
});

test('named event actions receive the originating player, preview flag and clip identity', () => {
  const player = {};
  const hit = { clipId: 4, elapsed: 2, cue: event('flash', 1) };
  const received = [];
  globalThis.window = new globalThis.EventTarget();
  try {
    globalThis.window.addEventListener('animation-event', e => received.push(e.detail));
    dispatchCrossing(hit, player, true);
    assert.deepEqual(received, [{ ...hit, name: 'flash', player, preview: true }]);
  } finally {
    delete globalThis.window;
  }
});

test('decimal clip boundaries hand off without overlapping or losing events', () => {
  const child = clip(0.2, [event('end', 0.2)]);
  const main = clip(0.5, [nest(2, 0.1), nest(2, 0.3)]);
  const { root } = compileSequence(1, main, () => child);
  assert.deepEqual(activeClips(root, 0.3).get(child), [0]);
  assert.deepEqual(names(root, 0, 0.3), ['end']);
  assert.deepEqual(names(root, 0.3, 0.4), []);
});

test('reused sequence samples match fresh nested evaluation across overlaps, releases and seeks', () => {
  const leaf = clip(0.5, []);
  const branch = clip(1, [nest(3, 0), nest(3, 0.25)]);
  const parent = clip(2, [nest(2, 0.25), nest(2, 1)]);
  const { root } = compileSequence(1, parent, id => id === 2 ? branch : leaf);
  const samples = new SequenceSamples();
  let first;
  for (const time of [0.25, 0.5, 0.75, 1, 1.125, 2, 0, 0.5, 0.25]) {
    samples.update(root, time);
    const expected = activeClips(root, time);
    assert.equal(samples.active.length, expected.size);
    for (const item of [parent, branch, leaf]) {
      const row = samples.get(item);
      const times = expected.get(item);
      assert.equal(row?.time, times?.[0]);
      if (times) assert.equal(row.repeated, times.length > 1);
      if (item === leaf && row) {
        first ??= row;
        assert.equal(row, first);
      }
    }
  }
});
