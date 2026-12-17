/* global document, window, performance, GPUCommandEncoder */
import Playback from '../../src/Animation/Playback';
import { seededRandom } from '../../src/Animation/Simulation';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { cache, check, fixture, verifyAuthoring } from './scene.mjs';

const modes = ['scene', 'camera', 'output'];
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const constant = value => ({ value: [value, value] });

async function build() {
  const data = fixture(4);
  for (const component of data.components) component.props.translate = [0, 0, 0];
  for (const id of [2, 3]) {
    data.components[id - 1].props.translate[2] = 5;
    data.objects[id - 1].components.push('Camera');
    data.components.push({ sceneObjectId: id, type: 'Camera', props: { nearClip: 0.125, farClip: 2000 } });
  }
  data.objects[3].components.push('ParticleSystem');
  data.components.push({ sceneObjectId: 4, type: 'ParticleSystem', props: {
    duration: 60, loop: false, lifetime: constant(60), maxPoints: 256,
    shape: { type: 'Box' }, renderer: { enabled: true, mode: 'Billboard', renderAlignment: 'View' },
    emissions: { rate: 0, bursts: [{ time: 0, count: constant(256), cycles: 1, probability: 1, interval: 1 }] },
    startSpeed: constant(0), startSize: { type: 'Constant', separateAxes: false, values: Array(3).fill(constant(0.1)) },
  } });
  const scene = cache(data);
  check(await scene.pushTree(1, 1), scene.treeError);
  const [preview, output, emitter] = scene.root.children;
  scene.bindDefaultCamera({ defaultCamera: { instancePath: [], nodeId: output.id }, defaultCameraRevision: 1 });
  // Equal geometry in every mode. Floor and overlay isolation are tested in the editor fixture.
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  renderer.camera.rotateX = 0;
  renderer.setCanvas(canvas);
  renderer.addSceneNode(scene.root.renderNode);
  renderer.playback = new Playback(scene.root, {});
  renderer.previewCamera = preview.cameraRuntime;
  const system = emitter.particleSystem;
  system.resetSimulation(seededRandom(17));
  let tick = 0;
  async function frame(x) {
    if (renderer.viewMode === 'scene') renderer.camera.position[0] = x;
    else (renderer.viewMode === 'camera' ? preview : output).transformRuntime.setPosition(x, 0, 5);
    await renderer.renderFrame(++tick * 1000 / 60, 1 / 60);
  }
  await frame(0);
  await frame(0);
  check(system.particles.size === 256, 'Expected a full burst');
  return { scene, renderer, canvas, system, frame };
}

// Instrument separately so the hooks do not affect timing.
async function verifySwitches({ renderer, system, frame, scene }) {
  const queue = gpu.device.queue;
  const buffers = renderer.frameBindGroup.buffer.slice(0, 5);
  const counts = { writes: 0, passes: 0, submits: 0, simulations: 0, presentations: 0, instances: 0 };
  const drawable = system.particles.values().next().value.drawable.drawable;
  const undo = [];
  function watch(target, name, count) {
    const original = target[name];
    const own = Object.hasOwn(target, name);
    target[name] = function (...args) {
      count(...args);
      return original.apply(this, args);
    };
    undo.push(() => { if (own) target[name] = original; else delete target[name]; });
  }
  watch(drawable, 'render', () => { counts.instances += drawable.numInstances; });
  watch(queue, 'writeBuffer', buffer => { if (buffers.includes(buffer)) counts.writes++; });
  watch(queue, 'submit', () => counts.submits++);
  watch(GPUCommandEncoder.prototype, 'beginRenderPass', () => counts.passes++);
  watch(system, 'simulate', () => counts.simulations++);
  watch(system, 'present', () => counts.presentations++);
  const report = {};
  let passes;
  async function verify(x, kind) {
    for (const key of Object.keys(counts)) counts[key] = 0;
    await frame(x);
    passes ??= counts.passes;
    check(passes > 0 && counts.passes === passes && counts.submits === 1, 'Extra or missing viewport passes');
    check(counts.simulations === 1 && counts.presentations === 1 && counts.instances === 256,
      'Expected one simulation, presentation and 256 billboards');
    const mode = renderer.viewMode;
    const view = mode === 'scene' ? renderer.view : renderer.sceneView;
    const expected = mode === 'scene' ? renderer.camera : scene.root.children[mode === 'camera' ? 0 : 1].cameraRuntime;
    check(view.hasPose(expected) && Math.abs(view.position[0] - x) < 1e-5, 'Stale pose after switch');
    const row = report[mode] ??= {};
    row[kind] ??= counts.writes;
    check(counts.writes === row[kind], 'Inconsistent uniform writes');
    if (kind !== 'switch') check(counts.writes === (kind === 'still' ? 0 : 3), 'Unexpected uniform writes');
  }
  try {
    for (let cycle = 0; cycle < 20; cycle++) {
      for (const mode of ['camera', 'output', 'scene']) {
        renderer.viewMode = mode;
        await verify(0, 'switch');
        await verify(0, 'still');
        await verify(0.1, 'move');
        await verify(0, 'move');
      }
      await queue.onSubmittedWorkDone();
    }
    return { passes, writes: report };
  } finally {
    for (const restore of undo) restore();
  }
}

async function measure({ renderer, frame }, motion) {
  const cpu = [], drained = [], gpuMs = [];
  const batch = 12;
  const run = i => frame(motion && i % 2 === 0 ? 0.1 : 0);
  for (let pass = 0; pass < 9; pass++) {
    const start = performance.now();
    for (let i = 0; i < batch; i++) await run(i);
    const encoded = performance.now();
    await gpu.device.queue.onSubmittedWorkDone();
    if (pass < 2) continue;
    cpu.push((encoded - start) / batch);
    drained.push((performance.now() - start) / batch);
  }
  // Separate single-frame samples through the editor's timestamp query path.
  if (renderer.supportsGpuTiming) {
    for (let i = 0; i < 9; i++) {
      const { promise, resolve } = Promise.withResolvers();
      const stop = renderer.startGpuTiming(resolve);
      try {
        await run(i);
        const sample = await promise;
        check(sample && sample.passes.length, 'Missing GPU timestamps');
        gpuMs.push(sample.frameMs);
      } finally {
        stop();
      }
    }
  }
  return { mode: renderer.viewMode, motion, cpuMs: median(cpu), drainedMs: median(drained),
    gpuMs: gpuMs.length ? median(gpuMs) : null };
}

window.measureViewport = async () => {
  check(await gpu.ready(), 'WebGPU unavailable');
  gpu.device.pushErrorScope('validation');
  const test = await build();
  const { renderer, scene, canvas } = test;
  try {
    const counts = await verifySwitches(test);
    const rows = [];
    for (const mode of modes) {
      renderer.viewMode = mode;
      for (const moving of [false, true]) rows.push(await measure(test, moving));
    }
    check(test.system.particles.size === 256, 'Particle population changed');
    verifyAuthoring();
    const error = await gpu.device.popErrorScope();
    check(!error, error?.message);
    return { rows, counts };
  } finally {
    renderer.previewCamera = undefined;
    renderer.playback = undefined;
    renderer.removeSceneNode(scene.root.renderNode);
    renderer.clearCanvas(canvas);
    scene.dispose();
  }
};
