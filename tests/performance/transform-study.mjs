/* global window, performance, setTimeout */
import { mat4, vec4 } from 'wgpu-matrix';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import TransformRuntime from '../../src/Renderer/TransformRuntime';
import MeshBinding from '../../src/Renderer/MeshBinding';
import CubeRuntime from '../../src/Renderer/CubeRuntime';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';

const ray = [0, 0, -1, 0];
const close = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-5);

// Compose every connected node from local channels, without consulting cached
// matrices, revisions, dirty flags, ancestor visibility or inverse getters.
function reference(root) {
  const records = new Map();
  function visit(node, parent, enabled, valid) {
    const m = mat4.translate(parent, node.translate);
    mat4.multiply(m, mat4.fromQuat(node.qRotate), m);
    mat4.scale(m, node.scale, m);
    for (const post of node.postTransforms) mat4.multiply(m, post, m);
    const active = enabled && node.enabled;
    const invertible = valid && node.scale[0] !== 0 && node.scale[1] !== 0 && node.scale[2] !== 0;
    records.set(node, { m, active, inverse: invertible ? mat4.inverse(m) : null });
    for (const child of node.nodes) visit(child, m, active, invertible);
  }
  visit(root, mat4.identity(), true, true);
  return records;
}

function verifyBounds(binding, m) {
  const local = binding.drawable.drawable.mesh.bounds;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let bits = 0; bits < 8; bits++) {
    const v = [0, 1, 2].map(i => (bits & (1 << i) ? local.max : local.min)[i]);
    for (let i = 0; i < 3; i++) {
      const x = m[12 + i] + m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2];
      low[i] = Math.min(low[i], x);
      high[i] = Math.max(high[i], x);
    }
  }
  const bounds = binding.worldBounds;
  check(close(low, bounds.min) && close(high, bounds.max) && binding.worldBounds === bounds, 'Incorrect world bounds');
}

function verifyPick(root, records, visible, origin) {
  let best;
  for (const [node, binding] of visible) {
    const { inverse, m } = records.get(node);
    if (!inverse) continue;
    const mesh = binding.drawable.drawable.mesh;
    const hit = mesh.hitTest(vec4.transformMat4(origin, inverse), vec4.transformMat4(ray, inverse));
    if (hit && (!best || hit.t < best.t)) best = { node, t: hit.t, point: vec4.transformMat4(hit.point, m) };
  }
  const actual = root.modelHitTest(origin, ray);
  check(actual?.node === best?.node && (!best || Math.abs(actual.t - best.t) < 1e-5 &&
    close(actual.point, best.point)), 'Picking disagrees with full recomputation');
  return Number(!!best);
}

function collect(scene, visit) {
  const batches = new Set();
  const pass = { addDrawable(component, batch) {
    batches.add(batch);
    visit(component.renderNode);
  } };
  try {
    scene.addInstanceInfo({ deferredRenderPass: pass, unlitRenderPass: pass });
  } finally {
    for (const batch of batches) batch.numInstances = 0;
    scene.finishInstances();
  }
}

function verify(scene, bindings) {
  const root = scene.rootRenderNode;
  const records = reference(root);
  const expected = new Map();
  let bounds = 0, refreshed = 0;
  for (const [node, { m, active, inverse }] of records) {
    // Check before lazy access can repair a missed invalidation.
    check(!node.dirty && close(node.transform, m) && node.invertible === !!inverse &&
      close(node.inverseTransform, inverse ?? mat4.identity()) && node.active === active, 'Incorrect world state');
    const binding = bindings.get(node);
    if (!binding) continue;
    if (binding.bounds?.revision !== node.worldRevision) refreshed++;
    verifyBounds(binding, m);
    bounds++;
    if (active && binding.drawable.enabled) expected.set(node, binding);
  }
  const visible = new Set();
  collect(scene, node => {
    check(expected.has(node) && !visible.has(node), 'Unexpected placement');
    visible.add(node);
  });
  check(visible.size === expected.size && !scene.traversal?.some(Boolean), 'Missing placement or retained traversal');
  const origins = [[0.1, 0.2, 10, 1], [2000, 0, 10, 1]];
  if (expected.size) {
    const m = records.get([...expected.keys()].at(-1)).m;
    origins.push([m[12] + 0.1, m[13] + 0.2, 10, 1]);
  }
  const hits = origins.reduce((n, origin) => n + verifyPick(root, records, expected, origin), 0);
  return { nodes: records.size, bounds, refreshed, visible: visible.size, rays: origins.length, hits };
}

function transitions(scene, bindings, group, leaves, runtimes) {
  const proto = RenderNode.prototype;
  const update = proto.updateTransforms, compute = proto.computeTransform;
  let visited, computed;
  const rows = {};
  function step(name, change) {
    visited = computed = 0;
    change?.();
    scene.updateTransforms();
    rows[name] = { visited, computed, ...verify(scene, bindings) };
  }
  const last = leaves.at(-1);
  const live = runtimes.at(-1);
  const pivot = group.nodes[0];
  const original = last.parentNode;
  proto.updateTransforms = function() { visited++; return update.call(this); };
  proto.computeTransform = function(parent) { computed++; return compute.call(this, parent); };
  try {
    step('initial');
    step('idle');
    for (const count of [1, 8, 64, leaves.length]) {
      step('edit' + count, () => {
        for (let i = 0; i < count; i++) runtimes[runtimes.length - 1 - i].translateBy(0, 0.01, 0);
      });
    }
    step('coalesced', () => {
      for (let i = 0; i < 100; i++) live.translateBy(0, 0.001, 0);
    });
    step('interleaved', () => {
      live.translateBy(0, 0.01, 0);
      last.updateTransforms();
      live.translateBy(0, -0.01, 0);
      runtimes[0].translateBy(0, 0.01, 0);
    });
    step('animation', () => live.setPreview({ position: [0, 0.5, 0], positionMask: 2 }));
    step('masked', () => live.translateBy(0, 0.125, 0));
    step('release', () => live.setPreview());
    step('parent', () => {
      live.translateBy(0, 0.01, 0);
      group.setPosition(0, 0, -1);
      group.setScale(-1, 1.5, 1);
      group.setFromAngles(0, 0.01, 0);
    });
    step('lazy', () => {
      group.setPosition(0, 0, -2);
      check(close(live.worldMatrix, reference(scene.rootRenderNode).get(last).m), 'Stale lazy child');
      group.setPosition(0, 0, -3);
    });
    step('singular', () => group.setScale(1, 0, 1));
    step('recover', () => group.setScale(1, 1, 1));
    step('post', () => last.addPostTransform(mat4.translation([0.05, 0, 0])));
    step('hide', () => { group.enabled = false; });
    check(!last.modelHitTest([0, 0, 10, 1], ray), 'Hidden ancestor pick');
    step('hiddenEdit', () => live.translateBy(0, -0.1, 0));
    step('show', () => { group.enabled = true; });
    step('disabledComponent', () => { bindings.get(last).drawable.enabled = false; });
    bindings.get(last).drawable.enabled = true;
    step('detachQueued', () => {
      live.translateBy(0, 0.01, 0);
      runtimes[0].translateBy(0, 0.01, 0);
      last.detachSelf();
    });
    check(last.dirty && !last.sceneGraph, 'Removed child visited by previous parent');
    original.addNode(last);
    step('reparent', () => {
      last.setScale(0.8, 1, 1);
      pivot.addNode(last);
    });
    step('return', () => original.addNode(last));
    step('remove', () => {
      live.translateBy(0.25, 0, 0);
      scene.removeNode(group);
    });
    check(!last.sceneGraph && last.dirty, 'Detached branch still visited');
    step('reattach', () => scene.addNode(group));
    step('settled');
    return rows;
  } finally {
    proto.updateTransforms = update;
    proto.computeTransform = compute;
  }
}

async function fixture(deep) {
  const scene = new SceneGraph();
  const group = new RenderNode();
  const leaves = [], runtimes = [], bindings = new Map();
  let parent = group;
  // A separate sibling is the reparenting destination in both shapes.
  group.addNode(new RenderNode());
  for (let i = 0; i < 512; i++) {
    if (deep && i % 2 === 0) {
      const next = new RenderNode();
      parent.addNode(next);
      parent = next;
    }
    const node = new RenderNode();
    parent.addNode(node);
    const runtime = new TransformRuntime(node);
    runtime.setPosition(i * 1.5, 0, 0);
    leaves.push(node);
    runtimes.push(runtime);
    bindings.set(node, new MeshBinding(node, new CubeRuntime(undefined, true), () => {}, () => {}, () => {}));
  }
  scene.addNode(group);
  const deadline = performance.now() + 10000;
  while ([...bindings.values()].some(b => b.loading)) {
    check(performance.now() < deadline, 'Loading cubes timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  check([...bindings.values()].every(b => b.drawable), 'Missing cubes');
  return { scene, group, leaves, runtimes, bindings };
}

// Time without the counter wrappers, reference traversal or heap profiler.
// A recording pass consumes actual packed placements without GPU submissions.
function workloads(scene, group, runtimes, bindings) {
  const origin = [0.1, 0.2, 10, 1];
  const meshes = [...bindings.values()];
  const batches = new Set();
  const pass = { addDrawable(component, batch) { batches.add(batch); } };
  const renderer = { deferredRenderPass: pass, unlitRenderPass: pass };
  let tick = 0;
  const tasks = {
    idle: [10000, () => scene.updateTransforms()],
    parent: [100, () => {
      group.setPosition(0, 0, ++tick % 2);
      scene.updateTransforms();
    }],
    cachedBounds: [500, () => {
      for (const mesh of meshes) void mesh.worldBounds;
    }],
    visible: [100, () => {
      scene.addInstanceInfo(renderer);
      for (const batch of batches) batch.numInstances = 0;
      scene.finishInstances();
    }],
    pick: [20, () => { scene.rootRenderNode.modelHitTest(origin, ray); }],
  };
  for (const n of [1, 8, 64, runtimes.length]) {
    tasks['edit' + n] = [n <= 8 ? 500 : 100, () => {
      const delta = ++tick % 2 ? 0.125 : -0.125;
      for (let i = runtimes.length - n; i < runtimes.length; i++) runtimes[i].translateBy(0, delta, 0);
      scene.updateTransforms();
    }];
  }
  return tasks;
}

function checkRays(drawable) {
  const origins = [[0, 0, 0, 1], [0.5, 0.5, 1, 1], [0.5001, 0, 1, 1], [1, -2, 3, 1], [-1, 0, 0, 1]];
  const directions = [[0, 0, 0, 0], ray, [0, 0, 1, 0], [-1, 2, -3, 0], [1, 0, 0, 0], [1e-8, 0, -1, 0]];
  let tested = 0;
  function compare(o, d) {
    const actual = drawable.hitTest(o, d);
    const expected = drawable.mesh.hitTest(o, d);
    check(actual?.t === expected?.t, 'Bounds rejected a triangle hit');
    tested++;
  }
  for (const origin of origins) for (const direction of directions) compare(origin, direction);
  let seed = 9301;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  for (let i = 0; i < 2048; i++) {
    const origin = [next() * 3, next() * 3, next() * 3, 1];
    compare(origin, [next() - origin[0], next() - origin[1], next() - origin[2], 0]);
  }
  return tested;
}

window.studyTransforms = async deep => {
  check(await gpu.ready(), 'WebGPU required');
  const { scene, group, leaves, runtimes, bindings } = await fixture(deep);
  const rows = transitions(scene, bindings, group, leaves, runtimes);
  const rays = checkRays(bindings.get(leaves[0]).drawable.drawable);
  const failure = new Error('Interrupted collection');
  try {
    collect(scene, () => { throw failure; });
    throw new Error('Expected collection to fail');
  } catch (error) {
    check(error === failure && !scene.traversal?.some(Boolean), 'Failed collection retained a node');
  }
  const tasks = workloads(scene, group, runtimes, bindings);
  window.sampleTraversal = key => {
    const [count, run] = tasks[key];
    const start = performance.now();
    for (let i = 0; i < count; i++) run();
    return performance.now() - start;
  };
  const timing = {};
  for (const [key, [count]] of Object.entries(tasks)) {
    window.sampleTraversal(key);
    timing[key] = { count, ms: Array.from({ length: 7 }, () => +window.sampleTraversal(key).toFixed(3)) };
  }
  window.releaseStudy = () => {
    verify(scene, bindings);
    scene.removeNode(group);
    for (const binding of bindings.values()) binding.dispose();
    delete window.sampleTraversal;
    delete window.releaseStudy;
  };
  return { rows, rays, timing, adapter: gpu.device.adapterInfo.architecture };
};
