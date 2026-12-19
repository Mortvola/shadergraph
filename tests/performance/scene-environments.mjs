/* global GPUBufferUsage, GPUMapMode, GPUComputePassEncoder, document, window, performance, setTimeout */
import { brdfBytes, radianceBytes } from '../../src/Environment/EnvironmentMemory.ts';
import Playback from '../../src/Animation/Playback';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import Project from '../../src/Project/Types/Project';
import { cameraProperties } from '../../src/Properties/Components';
import { gpu } from '../../src/Renderer/Gpu';
import CubeProps from '../../src/Renderer/Properties/CubeProps';
import Renderer from '../../src/Renderer/Renderer';
import { store } from '../../src/State/store';
import { check } from '../inspector/input.mjs';
import { withDiffusePass } from '../rendering/diffuse-pass.mjs';
import { playbackTimes, stats } from './frame-times.mjs';

async function until(condition, message) {
  const deadline = performance.now() + 10000;
  while (!condition()) {
    check(performance.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}

// Count only the scene environment's allocations, even when a renderer also
// creates identically sized buffers and textures for other passes.
function instrument(device) {
  const counts = { lookups: 0, requests: 0, downloads: 0, uploads: 0, uniforms: 0, destroyed: 0, writes: 0,
    tables: 0, groups: 0, pipelines: 0, filters: 0, specularMips: 0 };
  const restore = [];
  function wrap(target, key, intercept) {
    const method = target[key];
    target[key] = intercept(method.bind(target));
    restore.push(() => { target[key] = method; });
  }
  wrap(Project.prototype, 'getItemByItemId', () => {
    const find = Project.prototype.getItemByItemId;
    return function(id, type) {
      if (type === 'environment') counts.lookups++;
      return find.call(this, id, type);
    };
  });
  wrap(window, 'fetch', fetch => (url, options) => {
    counts.requests++;
    if (/^\/api\/environments\/\d+\/file$/.test(url)) counts.downloads++;
    return fetch(url, options);
  });
  const dispatch = GPUComputePassEncoder.prototype.dispatchWorkgroups;
  GPUComputePassEncoder.prototype.dispatchWorkgroups = function(...args) {
    if (this.label.startsWith('Diffuse environment ')) counts.filters++;
    if (this.label === 'Specular environment') counts.specularMips++;
    return dispatch.apply(this, args);
  };
  restore.push(() => { GPUComputePassEncoder.prototype.dispatchWorkgroups = dispatch; });
  const label = 'Scene environment settings';
  wrap(device, 'createBindGroup', create => descriptor => {
    if (descriptor.label === 'Environment lighting') counts.groups++;
    return create(descriptor);
  });
  wrap(device, 'createRenderPipeline', create => descriptor => {
    if (descriptor.fragment?.module.label === 'Deferred environment lighting') counts.pipelines++;
    return create(descriptor);
  });
  wrap(device, 'createTexture', create => descriptor => {
    if (descriptor.label === 'Environment BRDF') counts.tables++;
    return create(descriptor);
  });
  wrap(device, 'createBuffer', create => descriptor => {
    const buffer = create(descriptor);
    if (descriptor.label === label) {
      check(buffer.size === 16, 'Unexpected environment uniform size');
      counts.uniforms++;
      const destroy = buffer.destroy.bind(buffer);
      buffer.destroy = () => { counts.destroyed++; destroy(); };
    }
    return buffer;
  });
  wrap(device.queue, 'writeTexture', write => (destination, ...args) => {
    if (destination.texture.label === 'Environment panorama') counts.uploads++;
    return write(destination, ...args);
  });
  wrap(device.queue, 'writeBuffer', write => (buffer, ...args) => {
    if (buffer.label === label) counts.writes++;
    return write(buffer, ...args);
  });
  return { counts, restore() { for (const reset of restore) reset(); } };
}

// Isolate the combine pass from geometry. Fill every pixel with the same
// material and alternate ordering to reduce bias from changes in GPU clocks.
async function measureLighting(device, binding) {
  if (!device.features.has('timestamp-query')) return null;
  const querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
  const resolve = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const timer = {
    writes: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
    async measure(encoder) {
      encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const [start, end] = new BigUint64Array(read.getMappedRange());
      read.unmap();
      return Number(end - start) / 1e6;
    },
  };
  const size = [1400, 1050];
  const variants = [
    ['plainDirect', undefined, 0], ['plainEnvironment', binding, 0],
    ['coatDirect', undefined, 255], ['coatEnvironment', binding, 255],
  ];
  const samples = Object.fromEntries(variants.map(([name]) => [name, []]));
  try {
    await withDiffusePass(async pixel => {
      for (let step = 0; step < 36; step++) {
        for (const [name, environment, coverage] of variants.reverse()) {
          const ms = await pixel(environment, { timer, coverage, lights: 2, coatRoughness: 0.2 });
          if (step >= 4) samples[name].push(ms);
        }
      }
    }, false, size);
    return { size, ...Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, stats(values)])) };
  } finally {
    querySet.destroy();
    resolve.destroy();
    read.destroy();
  }
}

window.measureSceneEnvironments = async (fixtures, frames) => {
  const renderer = store.mainView = await Renderer.create(false);
  const device = gpu.device;
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.width = 800;
  canvas.height = 450;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(canvas.width, canvas.height, 16 / 9);
  const warmup = Math.min(frames, 30);
  const { counts, restore } = instrument(device);
  device.pushErrorScope('validation');

  async function open({ id, sceneId }) {
    const project = store.project = new Project();
    await project.open(id);
    const scene = store.scene = await project.getItemByItemId(sceneId, 'scene').getItem();
    scene.renderScene();
    return scene;
  }

  let table;
  let expectedMips = 0;
  async function ready(scene) {
    const live = scene.environmentRuntime;
    await until(() => {
      check(!live.error, live.error);
      return live.binding;
    }, 'Environment never became ready');
    table ??= live.binding.brdf;
    check(table && table === live.binding.brdf, 'BRDF table changed across scene loads');
    expectedMips += Math.floor(Math.log2(live.binding.cube.resolution));
    live.flush();
    await device.queue.onSubmittedWorkDone();
    check(environmentCubes.usage.allocatedBytes === radianceBytes(live.binding.cube.resolution) + 49152 + brdfBytes,
      'Temporary or previous cube retained');
  }

  const timing = {};
  const swaps = [];
  const switches = [];
  try {
    const [main, other] = fixtures;
    const scene = await open(main);
    const live = scene.environmentRuntime;
    await scene.setComponentPresence(scene.root, 'Camera', cameraProperties.decode());
    await scene.setDefaultCamera(scene.root);
    const cube = await scene.addChild({ type: 'Cube', props: new CubeProps() }, 'Sample', scene.root,
      { translate: [0, 0, -4], rotate: [0, 0, 0] });
    check(cube && scene.defaultCameraRuntime, 'Missing camera or cube');
    await until(() => cube.cubeDrawable, 'Cube failed to load');
    renderer.playback = new Playback(scene.root, store.project.clips);
    renderer.viewMode = 'output';

    async function measure(name, edit) {
      const binding = live.binding;
      const history = [scene.environmentRevision, scene.undoSceneLabel, scene.redoSceneLabel].join();
      let before;
      renderer.playback.play();
      try {
        const result = await playbackTimes(renderer, device, warmup, frames, edit, () => { before = { ...counts }; });
        const delta = Object.fromEntries(Object.keys(counts).map(k => [k, counts[k] - before[k]]));
        check(live.binding === binding && delta.writes === (edit ? frames : 0) &&
          Object.keys(delta).every(key => key === 'writes' || !delta[key]),
        name + ' repeated work ' + JSON.stringify(delta));
        check([scene.environmentRevision, scene.undoSceneLabel, scene.redoSceneLabel].join() === history,
          'Playback changed authoring history');
        timing[name] = { ...result, ...delta };
      } finally {
        renderer.playback.stop();
      }
    }

    async function assign(id) {
      const start = performance.now();
      const downloads = counts.downloads;
      scene.setEnvironmentAsset(id);
      await scene.pendingSaves;
      check(!scene.saveErrors.size && scene.environment.assetId === id, 'Failed to save assignment');
      await ready(scene);
      check(counts.downloads === downloads + 1, 'Expected one download per assignment');
      return performance.now() - start;
    }

    await measure('unassigned');
    check(!counts.uniforms && !counts.downloads && !live.binding, 'Unassigned resource work');
    check(!counts.tables && !counts.groups && !counts.pipelines, 'Unassigned lighting resources');
    const initialMs = await assign(main.asset);
    await measure('static');
    check(counts.groups === 1 && counts.pipelines === 1, 'Expected one lighting pipeline and group');
    await measure('intensity', i => { live.intensity = 1 + (i % 2); });
    await measure('rotation', i => { live.rotation = i * Math.PI / 180; });
    await measure('combined', i => {
      live.intensity = 0;
      live.intensity = 1 + (i % 2);
      live.rotation = -i * Math.PI / 180;
    });
    for (let i = 0; i < 3; i++) {
      await assign(main.alternate);
      swaps.push(await assign(main.asset));
    }
    const lighting = frames >= 180 ? await measureLighting(device, live.binding) : undefined;
    const revision = scene.environmentRevision;
    store.project.releaseScenes(scene);
    await until(() => environmentCubes.usage.allocatedBytes === brdfBytes, 'Initial project leaked');
    for (const fixture of [other, main, other, main]) {
      const start = performance.now();
      const previous = counts.downloads;
      const reopened = await open(fixture);
      check(reopened.environment.assetId === fixture.asset && reopened.environment.intensity === 1 &&
        reopened.environment.rotation === 0 && reopened.environmentRevision === (fixture === main ? revision : 1),
      'Wrong settings after reopen');
      await ready(reopened);
      const runtime = reopened.environmentRuntime;
      check(runtime.backgroundMode === (fixture === main ? 'Default' : 'Environment') &&
        runtime.backgroundIntensity === (fixture === main ? 1 : 0.25), 'Background leaked between projects');
      switches.push(performance.now() - start);
      const entry = store.project.getItemByItemId(fixture.asset, 'environment');
      const preview = environmentCubes.acquire(entry.item, () => {});
      try {
        check(preview.state.resource === reopened.environmentRuntime.binding.cube, 'Duplicate preview cube');
        store.project.releaseScenes(reopened);
        check(!renderer.environment && preview.state.status === 'ready' && counts.uniforms === counts.destroyed,
          'Wrong lifetime during project close');
      } finally {
        preview.release();
      }
      await until(() => environmentCubes.usage.allocatedBytes === brdfBytes, 'Project switch leaked');
      check(counts.downloads === previous + 1, 'Project switch repeated a download');
    }
    check(counts.downloads === counts.uploads && counts.uploads === counts.uniforms, 'Duplicate GPU preparation');
    check(counts.tables === 1, 'Expected one BRDF table per device');
    check(counts.specularMips === expectedMips, 'Expected one specular dispatch per filtered mip');
    check(counts.filters === 2 * counts.uploads, 'Expected one reduction and convolution per upload');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { adapter: device.adapterInfo.architecture, width: canvas.width, height: canvas.height, warmup, frames,
      lighting, timing, initialMs: +initialMs.toFixed(2), swap: stats(swaps), reopen: stats(switches),
      counts, usage: environmentCubes.usage };
  } finally {
    store.project?.releaseScenes(store.scene);
    restore();
    renderer.clearCanvas(canvas);
    canvas.remove();
  }
};
