import test from 'node:test';
import assert from 'node:assert/strict';
import { ReferenceRemapper } from '../src/Scene/ReferenceRemapper.ts';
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

test('shared targets require agreement and recover when scope returns', () => {
  const remapper = new ReferenceRemapper();
  const a = node(1, 10, node(42));
  const b = node(1, 20, node(42));
  const address = { instancePath: [], nodeId: 42 };
  const shared = remapper.track([a, b], address);
  const single = remapper.track([a], address);
  const wrap = root => {
    const wrapped = node(2, 30, root.children[0]);
    wrapped.parent = root;
    root.children = [wrapped];
    remapper.moved();
  };
  wrap(a);
  assert.equal(shared.current.status, 'conflict');
  assert.equal(shared.current.address, address);
  assert.deepEqual(single.current.address.instancePath, [30]);
  wrap(b);
  assert.equal(shared.current.status, 'resolved');
  assert.deepEqual(shared.current.address, single.current.address);
  const outside = a.children.pop();
  outside.parent = undefined;
  remapper.moved();
  assert.equal(shared.current.status, 'missing');
  assert.equal(single.current.status, 'missing');
  outside.parent = a;
  a.children.push(outside);
  remapper.moved();
  assert.equal(shared.current.status, 'resolved');
  single.dispose();
  remapper.clear();
  assert.equal(shared.current.status, 'missing');
  assert.equal(single.current.status, 'resolved');
});

test('deletion requires matching replay and object identity even if IDs are reused', () => {
  const remapper = new ReferenceRemapper();
  const child = node(2);
  child.sceneObject.id = 5;
  const root = node(1, undefined, child);
  const address = referenceFor(root, child);
  const tracked = remapper.track([root], address);
  root.children = [];
  child.parent = undefined;
  remapper.removed(child, 'deletion');
  const replacement = node(2);
  replacement.sceneObject.id = 6;
  replacement.parent = root;
  root.children.push(replacement);
  remapper.restored(replacement, 'unrelated');
  assert.equal(tracked.current.status, 'missing');
  remapper.restored(replacement, 'deletion');
  assert.equal(tracked.current.status, 'missing');
  const permanent = remapper.track([root], address);
  remapper.removed(replacement);
  remapper.moved();
  assert.equal(permanent.current.status, 'missing');
});

test('ambiguous addresses cannot acquire a replacement by elimination', () => {
  const root = node(1, undefined, node(42), node(42));
  const remapper = new ReferenceRemapper();
  const tracked = remapper.track([root], { instancePath: [], nodeId: 42 });
  assert.equal(tracked.current.status, 'ambiguous');
  remapper.removed(root.children.pop());
  assert.equal(tracked.current.status, 'ambiguous');
});

test('nullable slots distinguish self, malformed addresses and missing nodes before compatibility', () => {
  const root = node(1, undefined, node(2), node(2));
  root.active = true;
  const index = indexFor(root);
  const incompatible = () => assert.fail('Only unique placements can be checked for compatibility');
  assert.equal(index.bind(null, incompatible).status, 'unassigned');
  assert.equal(index.bind({ instancePath: [3], nodeId: null }, incompatible).status, 'invalid');
  assert.equal(index.bind({ instancePath: [], nodeId: 3 }, incompatible).status, 'missing');
  assert.equal(index.bind({ instancePath: [], nodeId: 2 }, incompatible).status, 'ambiguous');
  assert.equal(index.bind({ instancePath: [], nodeId: null }).node, root);
  assert.equal(index.repair(root.children[0], incompatible), undefined);
  assert.equal(index.repair(node(1)), undefined);
});

test('explicit repair requires a unique compatible target and keeps the chosen live node', t => {
  const first = node(42, 10);
  const second = node(42, 20);
  const root = node(1, undefined, first, second);
  const index = indexFor(root);
  const accepts = target => !!target.camera;
  const missing = { instancePath: [99], nodeId: 42 };
  assert.equal(index.bind(missing, accepts).status, 'missing');
  assert.equal(index.repair(second, accepts), undefined);
  second.camera = { value: 0 };
  second.active = false;
  const address = index.repair(second, accepts);
  assert.deepEqual(address, { instancePath: [20], nodeId: 42 });
  assert.deepEqual(missing.instancePath, [99]);
  const binding = index.bind(address, accepts);
  const lookup = t.mock.method(index, 'lookup');
  assert.equal(binding.status, 'inactive');
  second.camera = undefined;
  assert.equal(binding.status, 'incompatible');
  second.camera = { value: 0 };
  second.active = true;
  assert.equal(binding.status, 'resolved');
  assert.equal(binding.node, second);
  assert.equal(lookup.mock.callCount(), 0);
});
