/* global window, document, performance, setTimeout */
import Playback from '../../src/Animation/Playback';
import Project from '../../src/Project/Types/Project';
import { store } from '../../src/State/store';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import Renderer from '../../src/Renderer/Renderer';
import { maxInstances } from '../../src/Renderer/Constants';
import { gpu } from '../../src/Renderer/Gpu';
import { box, defaultBoxDefinition } from '../../src/Renderer/Drawables/Shapes/box';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';
import { check } from '../inspector/input.mjs';
import { projectedWindingDraws } from '../rendering/mesh-winding.mjs';
import { expectedMeshBatches } from '../rendering/mesh-batches.mjs';
import { trackGeometry } from '../rendering/geometry-probe.mjs';

const rounded = { ...defaultBoxDefinition, bevelRadius: 0.1, bevelSegments: 3 };

function statistics(samples) {
  samples.sort((a, b) => a - b);
  const middle = Math.floor(samples.length / 2);
  const median = samples.length % 2 ? samples[middle] : (samples[middle - 1] + samples[middle]) / 2;
  return {
    medianMs: +median.toFixed(3),
    p95Ms: +samples[Math.ceil(samples.length * 0.95) - 1].toFixed(3),
  };
}

function generation() {
  function batch() {
    const start = performance.now();
    let indices = 0;
    for (let i = 0; i < 64; i++) indices += box(rounded).indexCount;
    check(indices === 64 * 156 * 3, 'Unexpected rounded box topology');
    return performance.now() - start;
  }
  batch();
  return statistics(Array.from({ length: 9 }, batch)).medianMs;
}

function grid(renderer, kind) {
  const scene = {};
  function node(id, components) {
    const object = SceneObject.fromDescriptor({ id, name: 'Box ' + id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    return new SceneNode(id, 1, object, scene);
  }
  const root = scene.root = node(1, { Transform: {} });
  renderer.scene.addNode(root.renderNode);
  const nodes = Array.from({ length: 64 }, (_, i) => {
    const child = node(i + 2, {
      Transform: {
        translate: [(i % 8 - 3.5) * 1.2, (Math.floor(i / 8) - 3.5) * 1.2, 0],
        scale: [kind === 'mirrored' && i % 2 ? -1 : 1, 1, 1],
      },
      Mesh: {
        geometry: { ...rounded, width: kind === 'unique' ? 1 + i / 1000 : 1 },
        materialId: kind === 'mixed' ? 1 + i % 4 : undefined,
      },
    });
    root.addNode(child);
    return child;
  });
  return { nodes, dispose() {
    renderer.scene.removeNode(root.renderNode);
    for (const child of nodes) child.releaseBindings();
    root.releaseBindings();
  } };
}

async function musicRoom(renderer, projectId, sceneId) {
  const project = store.project = new Project();
  await project.open(projectId);
  const item = project.getAllItemsOfType('scene').find(entry => entry.itemId === sceneId);
  const scene = await item?.getItem();
  check(scene?.defaultCameraNode?.sceneObject.name.get() === 'Reference Photo', 'Missing Reference Photo camera');
  renderer.playback = new Playback(scene.root, project.clips);
  renderer.viewMode = 'output';
  renderer.setViewportPixelSize(1400, 1050, 4 / 3);
  scene.renderScene();
  const nodes = [];
  function visit(node) {
    if (node.cubeRuntime || node.meshRuntime) nodes.push(node);
    node.children.forEach(visit);
  }
  visit(scene.root);
  check(nodes.length === 331 && nodes.every(node => node.cubeRuntime), 'Room differs from M1 fixture');
  return { nodes, dispose: () => project.releaseScenes(scene) };
}

const bytes = buffers => [...buffers].reduce((sum, buffer) => sum + buffer.size, 0);

// Count each live instance buffer once on a separate warm frame. The two
// matrices and packed instance data use 64 + 64 + 32 bytes per placement.
async function measureUploads(queue, instances, draw, placements) {
  const write = queue.writeBuffer;
  const written = new Set();
  let bytes = 0;
  queue.writeBuffer = function(buffer, offset, data, start = 0, size) {
    if (instances.has(buffer)) {
      check(!written.has(buffer), 'Repeated instance upload in one frame');
      written.add(buffer);
      const stride = data.BYTES_PER_ELEMENT ?? 1;
      bytes += size === undefined ? data.byteLength - start * stride : size * stride;
    }
    return write.call(this, buffer, offset, data, start, size);
  };
  try {
    await draw();
    check(written.size === instances.size && bytes === placements * 160, 'Unexpected instance upload volume');
    return { writes: written.size, bytes };
  } finally {
    queue.writeBuffer = write;
  }
}

async function measure(renderer, kind, frames, projectId, sceneId) {
  const device = gpu.device;
  const room = kind === 'room';
  const { counts, live, instances, restore, checkBuffers, resetPeak } = trackGeometry(device);
  const peak = resetPeak();
  let fixture;
  try {
    fixture = room ? await musicRoom(renderer, projectId, sceneId) : grid(renderer, kind);
    const { nodes } = fixture;
    const drawable = node => node.meshDrawable ?? node.cubeDrawable;
    const deadline = performance.now() + 15000;
    while (nodes.some(node => node.meshLoading || !drawable(node))) {
      check(performance.now() < deadline, nodes[0].scene.treeError || 'Mesh setup timed out');
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    const batches = new Set(nodes.map(node => drawable(node).drawable));
    const cpuMatrixBytes = [...batches].reduce((sum, batch) =>
      sum + batch.modelMatrices.byteLength + batch.inverseModelMatrices.byteLength, 0);
    check(cpuMatrixBytes === batches.size * 2 * 16 * Float32Array.BYTES_PER_ELEMENT * maxInstances,
      kind + ' unexpected CPU matrix capacity');
    const materials = new Set(nodes.map(node => (node.meshRuntime ?? node.cubeRuntime).materialId));
    for (const id of materials) {
      const error = materialManager.getRenderError(id);
      check(!error, error);
    }
    const surfaces = new Set([...batches].map(batch => batch.mesh));
    const cpuBytes = [...surfaces].reduce((sum, surface) => sum +
      ['vertices', 'normals', 'texcoords', 'indices'].reduce((n, key) => n + surface.byteLength(key), 0), 0);
    const expected = kind === 'unique' ? 64 : 1;
    const expectedBytes = expected * (room ? 1032 : 8936);
    const expectedMaterials = room ? 24 : kind === 'mixed' ? 4 : 1;
    check(materials.size === expectedMaterials && surfaces.size === expected &&
      counts.builds === expected && counts.buffers === 4 * expected && counts.bytes === expectedBytes &&
      bytes(live) === expectedBytes && cpuBytes === expectedBytes, kind + ' cold geometry ' +
      JSON.stringify({ ...counts, cpuBytes, materials: materials.size }));
    const target = room ? 24 : kind === 'mixed' ? 4 : expected;
    check(batches.size === target, kind + ' expected ' + target + ' batches, got ' + batches.size);
    checkBuffers(expected, batches.size, kind + ' cold');
    async function draw() {
      const before = counts.instances;
      renderer.scene.updateTransforms();
      await renderer.drawScene(performance.now());
      await device.queue.onSubmittedWorkDone();
      check(counts.instances - before === nodes.length, kind + ' missing or duplicate placements');
    }
    await draw();
    const draws = counts.draws;
    check(draws === (kind === 'mirrored' ? 2 : target), kind + ' draws ' + draws);
    const cold = { ...counts };
    async function sample(move) {
      const times = [];
      for (let i = 0; i < frames; i++) {
        const start = performance.now();
        if (move) renderer.camera.position[0] = Math.sin(i * Math.PI / 20);
        const before = counts.draws;
        await draw();
        times.push(performance.now() - start);
        check(counts.draws - before === draws, kind + ' inconsistent draw count');
      }
      return statistics(times);
    }
    const still = await sample(false);
    const navigation = room ? undefined : await sample(true);
    const instanceUploads = await measureUploads(device.queue, instances, draw, nodes.length);
    check(counts.builds === cold.builds && counts.buffers === cold.buffers && !counts.writes &&
      bytes(live) === expectedBytes, kind + ' warm geometry churn');
    checkBuffers(expected, batches.size, kind + ' warm');
    check(peak.instanceBytes <= target * 160000 && [...batches].every(b => instances.has(b.modelMatrixBuffer)),
      kind + ' unnecessary instance allocations or batch churn');
    // Evaluate the reference partition outside measured frames. Winding can
    // still require several draws per compatible batch.
    const groups = expectedMeshBatches(nodes.map(drawable));
    check(groups.length === target && groups.every(group =>
      (room || group.length === nodes.length / target) && group.every(c => c.drawable === group[0].drawable)) &&
      new Set(groups.map(group => group[0].drawable)).size === target,
      kind + ' incorrect material or surface partition');
    const projectedDraws = projectedWindingDraws(groups);
    check(projectedDraws === draws, kind + ' projected draws ' + projectedDraws);
    return { kind, materials: materials.size, batches: batches.size, projectedBatches: groups.length, projectedDraws,
      cold, instanceUploads, cpuBytes,
      cpuMatrixBytes, gpuBytes: bytes(live), instanceBytes: bytes(instances), still, navigation };
  } finally {
    restore();
    fixture?.dispose();
    if (fixture) checkBuffers(0, 0, kind + ' disposal');
  }
}

window.measureMesh = async (frames, projectId, sceneId) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = projectId ? 1400 : 320;
  canvas.height = projectId ? 1050 : 200;
  renderer.setCanvas(canvas);
  renderer.camera.rotateX = 0;
  renderer.camera.offset = 14;
  const results = [];
  if (projectId) {
    results.push(await measure(renderer, 'room', frames, projectId, sceneId));
  } else {
    shaderManager.shaders.set(1, { id: 1, descriptor: litDescriptor });
    for (let id = 1; id <= 4; id++) {
      materialManager.materialItems.set(id, new MaterialItem(materialManager,
        { id, name: 'Fixture ' + id, shaderId: 1, properties: [] }));
    }
    for (const kind of ['shared', 'unique', 'mixed', 'mirrored']) results.push(await measure(renderer, kind, frames));
  }
  const error = await device.popErrorScope();
  check(!error, error?.message);
  return { adapter: device.adapterInfo?.architecture, width: canvas.width, height: canvas.height, frames,
    generation64MedianMs: projectId ? undefined : generation(), results };
};
