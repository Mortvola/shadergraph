import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from 'wgpu-matrix';
import ShadowCasterCache, { shadowPlanes } from '../../src/Renderer/RenderPasses/ShadowCasterCache.ts';

const projection = mat4.perspective(Math.PI / 2, 1, 0.1, 10);
const front = shadowPlanes(projection);
const right = shadowPlanes(mat4.multiply(projection, mat4.lookAt([0, 0, 0], [1, 0, 0], [0, 1, 0])));
const views = [front, right];
const pose = (x, z) => mat4.translation([x, 0, z]);
const range = (firstInstance, count = 1) => ({ firstInstance, count });
function fixture(...transforms) {
  const mesh = {
    vertexBuffer: {}, indexBuffer: {},
    mesh: { indexCount: 36, bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] } },
    modelMatrices: new Float32Array(transforms.flatMap(m => [...m])),
  };
  const casters = new Map([[mesh, [range(0, transforms.length)]]]);
  const cache = new ShadowCasterCache();
  return { mesh, casters, cache, update: (reset = false) => cache.update(casters, views, reset),
    runs: i => cache.forLayer(casters, i).get(mesh) };
}

test('changed casters invalidate the union of old and new faces, including empty faces', () => {
  const { mesh, casters, update, runs } = fixture(pose(0, -4));
  const move = (x, z) => mesh.modelMatrices.set(pose(x, z));
  assert.equal(update(true), 3);
  assert.equal(update(), 0);
  const originalRuns = runs(0);
  move(1, -4);
  assert.equal(update(), 1);
  assert.equal(runs(0), originalRuns);
  move(4, -4);
  assert.equal(update(), 3);
  assert.deepEqual(runs(0), [range(0)]);
  assert.deepEqual(runs(1), [range(0)]);
  move(4, 0);
  assert.equal(update(), 3);
  assert.equal(runs(0), undefined);
  move(11, 0);
  assert.equal(update(), 2);
  assert.equal(runs(1), undefined);
  move(20, 0);
  assert.equal(update(), 0);
  move(0, -4);
  assert.equal(update(), 1);
  casters.clear();
  assert.equal(update(), 1);
  assert.equal(update(), 0);
  assert.equal(update(true), 3);
});

test('split visible runs preserve instance offsets, non-caster gaps and compacted batch indices', () => {
  const a = pose(0, -4), b = pose(4, 0);
  const { mesh, casters, update, runs } = fixture(b, a, a, b, a, a, a);
  casters.set(mesh, [range(1, 4), range(6)]);
  assert.equal(update(true), 3);
  assert.deepEqual(runs(0), [range(1, 2), range(4), range(6)]);
  assert.deepEqual(runs(1), [range(3)]);
  mesh.modelMatrices.copyWithin(0, 16);
  casters.set(mesh, [range(0, 4), range(5)]);
  assert.equal(update(), 0);
  assert.deepEqual(runs(0), [range(0, 2), range(3), range(5)]);
  mesh.modelMatrices.set(a, 16 * 2);
  assert.equal(update(), 3);
  assert.deepEqual(runs(0), [range(0, 4), range(5)]);
  assert.equal(runs(1), undefined);
  mesh.indexBuffer = {};
  assert.equal(update(), 1);
  mesh.mesh.indexCount = 18;
  assert.equal(update(), 1);
  mesh.vertexBuffer = {};
  mesh.mesh.bounds = { min: [4, 0, 4], max: [5, 1, 5] };
  assert.equal(update(), 3);
  assert.equal(runs(0), undefined);
  assert.deepEqual(runs(1), [range(0, 4), range(5)]);
});

test('boundary, near/far clipping, reflected and uncertain geometry are conservative', () => {
  const { mesh, update, runs } = fixture(pose(0, -10.5));
  update(true);
  assert.ok(runs(0));
  mesh.modelMatrices.set(pose(0, -10.6));
  assert.equal(update(), 1);
  assert.equal(runs(0), undefined);
  mesh.modelMatrices.set(mat4.scaling([0.01, 0.01, 0.01]));
  assert.equal(update(), 0);
  const shear = mat4.scale(pose(6, -4), [-2, 1, 1]);
  shear[4] = 3;
  mesh.modelMatrices.set(shear);
  assert.equal(update(), 3);
  assert.ok(runs(0) && runs(1));
  mesh.modelMatrices.set(pose(0, 30));
  assert.equal(update(), 3);
  mesh.mesh.bounds = undefined;
  mesh.vertexBuffer = {};
  assert.equal(update(), 3);
  assert.ok(runs(0) && runs(1));
  assert.equal(update(), 0);
});

test('changing the caster count clears departed faces and retains other batches on redraw', () => {
  const { mesh, casters, cache, update, runs } = fixture(pose(0, -4), pose(4, 0));
  const other = fixture(pose(3, 0)).mesh;
  casters.set(other, [range(0)]);
  assert.equal(update(true), 3);
  assert.equal(cache.forLayer(casters, 1).size, 2);
  casters.set(mesh, [range(0)]);
  assert.equal(update(), 3);
  assert.equal(runs(1), undefined);
  assert.deepEqual(cache.forLayer(casters, 1).get(other), [range(0)]);
  assert.equal(update(), 0);
  casters.set(mesh, [range(0, 2)]);
  assert.equal(update(), 3);
  assert.deepEqual(runs(1), [range(1)]);
  assert.equal(update(), 0);
});

test('static snapshots skip matrix reads until placement, revision or projection changes', () => {
  const { mesh, casters, cache, update, runs } = fixture(pose(0, -4));
  const fixed = [{ worldRevision: 1 }];
  casters.get(mesh)[0].fixed = fixed;
  assert.equal(update(true), 3);
  const data = mesh.modelMatrices;
  mesh.modelMatrices = new Proxy(data, { get() { throw new Error('Unexpected static matrix read'); } });
  assert.equal(update(), 0);
  assert.equal(cache.fixedDirty, 0);
  mesh.modelMatrices = data;
  data.set(pose(4, 0));
  fixed[0].worldRevision++;
  assert.equal(update(), 3);
  assert.equal(cache.fixedDirty, 3);
  assert.equal(cache.fixedLayers, 2);
  assert.equal(runs(0), undefined);
  // A different node can have the same world revision.
  fixed[0] = { worldRevision: 2 };
  data.set(pose(0, -4));
  assert.equal(update(), 3);
  assert.equal(cache.fixedLayers, 1);
  assert.equal(update(true), 3);
  mesh.vertexBuffer = {};
  assert.equal(update(), 1);
  assert.equal(cache.fixedDirty, 1);
  casters.clear();
  assert.equal(update(), 1);
  assert.equal(cache.fixedDirty, 1);
  assert.equal(cache.fixedLayers, 0);
});

test('mixed batches preserve gaps and invalidate cached depth on mobility transitions', () => {
  const a = pose(0, -4), b = pose(4, 0);
  const { mesh, casters, cache, update } = fixture(a, a, a, a, a, a, b);
  const node = { worldRevision: 1 };
  const first = { ...range(1, 3), fixed: [node, undefined, node] };
  casters.set(mesh, [first, { ...range(5, 2), fixed: [node] }]);
  const runs = kind => cache.forLayer(casters, 0, kind).get(mesh);
  update(true);
  assert.deepEqual(runs('all'), [range(1, 3), range(5)]);
  assert.deepEqual(runs('fixed'), [range(1), range(3), range(5)]);
  assert.deepEqual(runs('movable'), [range(2)]);
  const cached = runs('movable');
  mesh.modelMatrices.set(pose(1, -4), 32);
  assert.equal(update(), 1);
  assert.equal(cache.fixedDirty, 0);
  assert.equal(runs('movable'), cached);
  first.fixed[0] = undefined;
  assert.equal(update(), 1);
  assert.equal(cache.fixedDirty, 1);
  assert.deepEqual(runs('movable'), [range(1, 2)]);
  first.fixed[0] = node;
  assert.equal(update(), 1);
  assert.equal(cache.fixedDirty, 1);
  assert.deepEqual(runs('movable'), [range(2)]);
  mesh.modelMatrices.set(b, 32);
  assert.equal(update(), 3);
  assert.equal(cache.fixedDirty, 0);
  assert.equal(runs('movable'), undefined);
  cache.clear();
  assert.equal(cache.fixedLayers, 0);
  assert.equal(update(), 3);
});
