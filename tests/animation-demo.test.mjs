import test from 'node:test';
import assert from 'node:assert/strict';
import {
  axes, createClip, evaluate, insertKey, moveKeys, removeKeys, setInterpolation,
} from '../src/Animation/Clip.ts';
import { advance, pause, play, seek, stepFrame, stopped } from '../src/Animation/Transport.ts';

function slide() {
  return insertKey(insertKey(createClip(), 'x', 2, 10), 'x', 0, 0);
}

test('sample in seconds, hold endpoints and omit unkeyed channels', () => {
  const clip = insertKey(slide(), 'y', 1, 4);
  assert.deepEqual(evaluate(createClip(), 0), {});
  assert.deepEqual(evaluate(clip, -1), { x: 0, y: 4 });
  assert.deepEqual(evaluate(clip, 1), { x: 5, y: 4 });
  assert.deepEqual(evaluate(clip, 3), { x: 10, y: 4 });
  assert.deepEqual(evaluate(JSON.parse(JSON.stringify(clip)), 0.25), { x: 1.25, y: 4 });
});

test('step applies to the outgoing interval and switches at the exact next key', () => {
  const clip = setInterpolation(insertKey(slide(), 'x', 1, 6), ['x'], 0, 'step');
  assert.equal(evaluate(clip, 0.999999).x, 0);
  assert.equal(evaluate(clip, 1).x, 6);
  assert.equal(evaluate(clip, 1.5).x, 8);
  assert.equal(evaluate(setInterpolation(clip, ['x'], 0, 'linear'), 0.5).x, 3);
});

test('editing a key preserves identity and interpolation, deleting the final key clears the track', () => {
  const clip = setInterpolation(insertKey(createClip(), 'y', 1 / 30, 0), ['y'], 0.033333, 'step');
  const updated = insertKey(clip, 'y', 0.033333, 4);
  assert.equal(updated.tracks[0].id, clip.tracks[0].id);
  assert.deepEqual(updated.tracks[0].channels.y, [{ ...clip.tracks[0].channels.y[0], value: 4 }]);
  assert.deepEqual(removeKeys(updated, ['y'], 0.033333).tracks, []);
  assert.throws(() => insertKey(clip, 'x', 0, Infinity), RangeError);
  assert.throws(() => createClip(0), RangeError);
  assert.throws(() => createClip(1, 0), RangeError);
});

test('summary drag moves only keyed axes, preserves IDs and rejects collisions atomically', () => {
  const clip = insertKey(insertKey(slide(), 'y', 0, 0), 'z', 1, 2);
  const next = moveKeys(clip, axes, 0, 1);
  assert.equal(next.tracks[0].channels.x[0].id, clip.tracks[0].channels.x[0].id);
  assert.equal(next.tracks[0].channels.y[0].time, 1);
  assert.equal(next.tracks[0].channels.z, clip.tracks[0].channels.z);
  assert.equal(clip.tracks[0].channels.y[0].time, 0);
  assert.equal(moveKeys(clip, axes, 0, 2), clip);
  assert.equal(moveKeys(clip, axes, 0, 3), clip);
  assert.equal(moveKeys(clip, ['y'], 0, 2).tracks[0].channels.y[0].time, 2);
});

test('playback holds the end, restarts, pauses and resumes without counting paused time', () => {
  const clip = slide();
  const start = play(clip, stopped);
  const paused = pause(advance(clip, start, 0.25));
  assert.equal(advance(clip, paused, 30), paused);
  const resumed = play(clip, paused);
  assert.equal(advance(clip, resumed, 0.5).time, 0.75);
  const finished = advance(clip, resumed, 3);
  assert.deepEqual(finished, { time: 2, playing: false });
  assert.deepEqual(play(clip, finished), start);
});

test('seeking can inspect a loop endpoint and only advancing wraps across multiple loops', () => {
  const clip = { ...slide(), loop: true };
  const start = play(clip, stopped);
  assert.equal(seek(clip, 3).time, 2);
  assert.equal(seek(clip, -1).time, 0);
  assert.deepEqual(advance(clip, start, 2), start);
  assert.equal(evaluate(clip, advance(clip, start, 6.25).time).x, 1.25);
});

test('playback samples continuously independent of display rate, stepping lands on frame boundaries', () => {
  const clip = slide();
  const start = play(clip, stopped);
  for (const frameRate of [24, 30, 60]) {
    const config = { ...clip, frameRate };
    const time = advance(config, start, 0.125).time;
    assert.equal(evaluate(config, time).x, 0.625);
    assert.equal(stepFrame(config, 0, 1).time, 1 / frameRate);
    assert.equal(stepFrame(config, 2, 1).time, 2);
  }
  assert.equal(stepFrame(clip, 0.033333, -1).time, 0);
  assert.equal(stepFrame(clip, 0.066667, 1).time, 0.1);
  assert.equal(stepFrame(clip, 0.05, -1).time, 1 / 30);
});
