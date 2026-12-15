import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPreset, copyTracks, createClip, deleteSelection, editSelection, insertKey,
  moveSelection, pasteTracks, rootPosition, selectedTracks,
} from '../src/Animation/Clip.ts';
import ClipDocument from '../src/AnimationEditor/ClipDocument.ts';

const rotation = { ...rootPosition, property: 'rotate' };
const child = { ...rootPosition, nodeId: 4, instancePath: [2] };
let clip = insertKey(createClip(4), 'x', 0, 10);
clip = insertKey(clip, 'y', 0.25, 1, rotation);
clip = insertKey(clip, 'z', 0.5, 3, child);
clip = insertKey(clip, 'z', 1.5, 5, child);
const ids = new Set(clip.tracks.map(track => Object.values(track.channels)[0][0].id));
const times = source => source.tracks.map(track => Object.values(track.channels)[0].map(key => key.time));
const move = delta => editSelection(clip, ids, (current, target) => moveSelection(current, target, ids, delta));

test('cross-track moves preserve spacing and reject collisions on the last track atomically', () => {
  assert.equal(move(1), clip);
  assert.equal(move(3.75), clip);
  assert.equal(move(-0.25), clip);
  assert.deepEqual(times(move(0.5)), [[0.5], [0.75], [1, 1.5]]);
  assert.deepEqual(times(clip), [[0], [0.25], [0.5, 1.5]]);
});

test('multi-property paste uses a shared origin and preserves object addresses', () => {
  const copied = copyTracks(clip, ids);
  const rejected = pasteTracks(clip, child, copied, 1);
  assert.equal(rejected.clip, clip);
  assert.equal(rejected.ids.size, 0);
  const result = pasteTracks(clip, child, copied, 2);
  assert.deepEqual(times(result.clip), [[0, 2], [0.25, 2.25], [0.5, 1.5, 2.5]]);
  assert.equal(result.ids.size, 3);
  assert.deepEqual(selectedTracks(result.clip, result.ids).map(t => t.target), [rootPosition, rotation, child]);
  assert.deepEqual(editSelection(result.clip, result.ids,
    (current, target) => deleteSelection(current, target, result.ids)), clip);
  assert.deepEqual(times(pasteTracks(clip, child, [copied[0]], 2).clip), [[0], [0.25], [0.5, 1.5]]);
  assert.equal(pasteTracks(clip, child, [copied[0]], 2).clip.tracks[2].channels.x[0].time, 2);
});

test('one gesture undoes all tracks, including removal of empty properties', () => {
  const doc = new ClipDocument({ id: -1, revision: 0, descriptor: clip }, 'Test');
  doc.begin();
  doc.change(move(0.25));
  doc.change(move(0.5));
  doc.finish();
  doc.history(false);
  assert.equal(doc.clip, clip);
  const stepped = editSelection(clip, ids, (current, target) => applyPreset(current, target, ids, 'step'));
  assert.ok(copyTracks(stepped, ids).every(group => group.entries[0].key.interpolation === 'step'));
  doc.change(editSelection(clip, ids, (current, target) => deleteSelection(current, target, ids)));
  assert.deepEqual(times(doc.clip), [[1.5]]);
  doc.history(false);
  assert.equal(doc.clip, clip);
});
