import test from 'node:test';
import assert from 'node:assert/strict';
import { descendants } from '../src/Animation/Bindings.ts';
import {
  createClip, evaluate, insertKey, moveKeys, rebindTrack, removeKeys, removeTrack,
  rootPosition, setInterpolation, targetKey,
} from '../src/Animation/Clip.ts';

const spin = { ...rootPosition, property: 'rotate' };
const size = { ...rootPosition, property: 'scale', nodeId: 17, instancePath: [11, 12] };

test('a two-turn rotation remains unwrapped alongside sparse translation and scale', () => {
  let clip = insertKey(createClip(), 'y', 0, 0, spin);
  clip = insertKey(clip, 'y', 2, 4 * Math.PI, spin);
  clip = insertKey(clip, 'y', 1, 7);
  clip = insertKey(clip, 'x', 0, 2, size);
  clip = JSON.parse(JSON.stringify(clip));
  assert.deepEqual(evaluate(clip, 1), { y: 7 });
  assert.deepEqual(evaluate(clip, 1.5, spin), { y: 3 * Math.PI });
  assert.deepEqual(evaluate(clip, 2, spin), { y: 4 * Math.PI });
  assert.deepEqual(evaluate(clip, 1, size), { x: 2 });
});

test('grouped moves, interpolation, deletion and rebinding stay local to one property', () => {
  let clip = insertKey(createClip(), 'x', 0, 5);
  const original = clip.tracks[0];
  clip = insertKey(clip, 'x', 0, 1, size);
  clip = insertKey(clip, 'z', 0, 2, size);
  clip = insertKey(clip, 'z', 2, 3, size);
  assert.equal(moveKeys(clip, ['x', 'z'], 0, 2, size), clip);
  clip = moveKeys(clip, ['x', 'z'], 0, 1, size);
  clip = setInterpolation(clip, ['z'], 1, 'step', size);
  assert.deepEqual(evaluate(clip, 1.5, size), { x: 1, z: 2 });
  clip = removeKeys(clip, ['x'], 1, size);
  const other = { ...size, instancePath: [12, 11] };
  const moved = rebindTrack(clip, size, other);
  assert.equal(moved.tracks[1].id, clip.tracks[1].id);
  assert.equal(moved.tracks[1].channels, clip.tracks[1].channels);
  assert.deepEqual(evaluate(moved, 1, size), {});
  assert.deepEqual(evaluate(moved, 1, other), { z: 2 });
  const both = insertKey(moved, 'x', 1, 5, size);
  assert.equal(rebindTrack(both, size, other), both);
  assert.deepEqual(removeTrack(moved, other).tracks, [original]);
  assert.equal(moved.tracks[0], original);
});

test('nested prefab paths distinguish repeated leaves and exclude the player placement', () => {
  function node(id, modifier, ...children) {
    return { id, modifierNode: modifier && { id: modifier }, children, sceneObject: { name: { get: () => 'Cube' } } };
  }
  const leaf = node(17);
  const root = node(1, 100, node(2, 11, node(3, 12, leaf)), node(2, 12, node(3, 11, node(17))));
  const targets = () => descendants(root).map(({ address }) => ({ ...size, ...address }));
  const initial = targets();
  assert.deepEqual(initial[0], { ...size, nodeId: null, instancePath: [] });
  assert.deepEqual(initial[3], size);
  assert.notEqual(targetKey(initial[3]), targetKey(initial[6]));
  root.modifierNode.id = 200;
  leaf.sceneObject.name.get = () => 'Renamed';
  root.children[0].children[0].children = [node(99, undefined, leaf)];
  assert.deepEqual(targets()[4], size);
});
