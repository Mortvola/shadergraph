import test from 'node:test';
import assert from 'node:assert/strict';
import {
  descendants, referenceFor, referenceKey, SceneReferenceIndex,
} from '../src/Scene/SceneObjectReference.ts';
import { addressKey, bind, targetKey } from '../src/Animation/Clip.ts';

function node(id, modifier, ...children) {
  const result = { id, children, sceneObject: { name: { get: () => 'Camera' } } };
  if (modifier !== undefined) result.modifierNode = { id: modifier };
  for (const child of children) child.parent = result;
  return result;
}

const indexFor = root => new SceneReferenceIndex(descendants(root, false));

test('scene references round trip relative to each root and preserve clip keys', () => {
  const camera = node(42);
  const nested = node(7, 30, camera);
  const player = node(6, 20, nested);
  const scene = node(1, undefined, node(6, 30, node(7, 20, node(42))), player);
  for (const root of [scene, player, nested, camera]) {
    const index = indexFor(root);
    for (const entry of descendants(root)) {
      const address = referenceFor(root, entry.node);
      assert.deepEqual(address, entry.address);
      const saved = JSON.parse(JSON.stringify(address));
      const result = index.resolve(saved);
      assert.equal(result.status, 'resolved');
      assert.equal(result.node, entry.node);
    }
  }
  assert.deepEqual(referenceFor(camera, camera), { instancePath: [], nodeId: null });
  assert.deepEqual(referenceFor(player, nested), { instancePath: [30], nodeId: 7 });
  assert.equal(referenceFor(player, scene.children[0]), undefined);
  const target = bind(referenceFor(scene, camera), 'translate');
  assert.equal(referenceKey(target), '[[20,30],42]');
  assert.equal(addressKey(target), '[[20,30],42]');
  assert.equal(targetKey(target), '[[20,30],42]Transform.translate');
  assert.equal(indexFor(scene).resolve(target).node, camera);
});

test('ordinary moves preserve identity, crossing an instance boundary changes the address', () => {
  const leaf = node(42);
  const branch = node(2, undefined, leaf);
  const root = node(1, undefined, branch);
  const saved = referenceFor(root, leaf);
  branch.children = [];
  assert.equal(referenceFor(root, leaf), undefined);
  root.children.push(node(3, undefined, leaf));
  leaf.parent.parent = root;
  leaf.sceneObject.name.get = () => 'Renamed';
  assert.equal(indexFor(root).resolve(saved).node, leaf);
  leaf.parent.modifierNode = { id: 9 };
  const index = indexFor(root);
  assert.equal(index.resolve(saved).status, 'missing');
  assert.equal(index.resolve(referenceFor(root, leaf)).node, leaf);
});

test('ambiguous addresses stay ambiguous and malformed references cannot alias self', () => {
  const root = node(1, undefined, node(2), node(2), node(2));
  const index = indexFor(root);
  assert.equal(index.resolve({ instancePath: [], nodeId: 2 }).status, 'ambiguous');
  for (const invalid of [null, [], {}, { nodeId: null, instancePath: [3] },
    { instancePath: [] }, { nodeId: 2, instancePath: '3' },
    { nodeId: NaN, instancePath: [] }, { nodeId: 2, instancePath: [0.5] },
    { nodeId: Number.MAX_SAFE_INTEGER + 1, instancePath: [] }]) {
    assert.equal(index.resolve(invalid).status, 'invalid');
  }
});
