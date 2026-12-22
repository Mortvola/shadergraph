/* global window, performance, GPUBufferUsage, GPUMapMode */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { brdfBytes, environmentLimits } from '../../src/Environment/EnvironmentMemory';
import { check } from '../inspector/input.mjs';
import { box, origin } from './environment-room.mjs';
import { measure, openLightingRoom, patches, retired } from './lighting-review.mjs';
import { counters } from './render-counters.mjs';
import { names } from './room-fixture.mjs';
import { recordLayers } from './shadow-updates.mjs';

const round = x => +x.toFixed(5);

// Untimed inspection only. Read the actual scene texture before the display
// transform, without adding copy flags or readbacks to production resources.
export async function scenePixels({ device, renderer, copy }, view = renderer.screenTextureView) {
  const { width, height } = copy;
  const size = width * height * 16;
  const pixels = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { entryPoint: 'inspect', module: device.createShaderModule({ code: `
        @group(0) @binding(0) var scene: texture_2d<f32>;
        @group(0) @binding(1) var<storage, read_write> result: array<vec4f>;
        @compute @workgroup_size(8, 8)
        fn inspect(@builtin(global_invocation_id) id: vec3u) {
          let size = textureDimensions(scene);
          if (all(id.xy < size)) {
            result[id.y * size.x + id.x] = textureLoad(scene, id.xy, 0);
          }
        }` }) },
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: { buffer: pixels } },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    pass.end();
    encoder.copyBufferToBuffer(pixels, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return new Float32Array(read.getMappedRange().slice(0));
  } finally {
    read.destroy();
    pixels.destroy();
  }
}

function range(data, [x, y, w, h]) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], clipped = [0, 0, 0];
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) for (let c = 0; c < 3; c++) {
      const v = data[(j * 1400 + i) * 4 + c];
      low[c] = Math.min(low[c], v);
      high[c] = Math.max(high[c], v);
      if (v === 255) clipped[c]++;
    }
  }
  check([...low, ...high].every(Number.isFinite), 'Nonfinite camera sample');
  return data instanceof Float32Array ? { low: low.map(round), high: high.map(round) } : clipped;
}

window.cameraReview = async () => {
  const { room, spot } = await openLightingRoom();
  const { renderer, study, env, draw, close, copy, device } = room;
  const images = window.cameraImages = {};
  const views = {}, firstUseMs = {};
  const memory = () => environmentCubes.usage;
  const resources = { global: memory() };
  const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
  const settings = lamp.sceneObject.components.Light;
  const saved = settings.toDescriptor();
  const owners = () => [...renderer.pointShadowOwners, renderer.spotShadowOwner];
  try {
    check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Expected the night setup');
    settings.applyModifications({ ...saved, lightingMode: 'Physical', luminousFlux: 1800,
      useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
    study.scene.defaultCameraRuntime.colorPipeline = 'Legacy';
    await draw();
    const original = owners();
    resources.legacy = await counters(device.queue, draw);
    resources.depthBytes = [...renderer.pointShadows.map(pass => pass.texture), spot]
      .reduce((sum, t) => sum + t.width * t.height * t.depthOrArrayLayers * 4, 0);
    check(resources.depthBytes === 16 * 1024 ** 2, 'Unexpected local depth cost');
    const layers = await recordLayers(renderer, async () => {
      for (const mode of ['legacy', 'manual', 'automatic', 'compensated']) {
        for (const [i, name] of names.entries()) {
          study.select(name);
          const camera = study.scene.defaultCameraRuntime;
          camera.colorPipeline = mode === 'legacy' ? 'Legacy' : 'Linear HDR';
          camera.whiteBalanceK = 3000;
          camera.tint = 0;
          camera.toneMapping = 'Reinhard Shoulder';
          camera.exposureMode = ['automatic', 'compensated'].includes(mode) ? 'Automatic' : 'Manual';
          camera.exposureEV = mode === 'compensated' ? -1 : 0;
          const start = performance.now();
          await draw();
          if (!i) firstUseMs[mode] = round(performance.now() - start);
          const key = mode + '-' + (i + 1);
          images[key] = await draw(true);
          const data = copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
          const rects = { ...patches[i] };
          if (i === 1) rects.carpet = [300, 851, 144, 120];
          if (i === 2) rects.cabinet = [10, 815, 95, 112];
          const linear = mode === 'manual' && await scenePixels(room);
          const results = views[key] = {};
          for (const [label, rect] of Object.entries(rects)) {
            results[label] = { ...measure(data, rect), channels: range(data, rect) };
            if (linear) results[label].scene = range(linear, rect);
          }
        }
      }
      // Revisit each shot in reverse after changing compensation. The first
      // frame of a cut must reproduce the image without any settling frames.
      for (const i of [2, 1, 0]) {
        study.select(names[i]);
        study.scene.defaultCameraRuntime.exposureEV = 0;
        check(await draw(true) === images['automatic-' + (i + 1)], 'Camera history leaked into ' + names[i]);
      }
    });
    check(!layers.length && owners().every((o, i) => o === original[i]), 'Camera edits changed local shadows');
    // Vary only the fixture in a continuous shot. Sample at zero elapsed
    // time, then one and four adaptation half-lives in each direction.
    study.select(names[2]);
    check(await draw(true) === images['automatic-3'], 'Entrance cut did not initialize');
    const transition = async times => {
      const samples = [];
      for (const t of times) {
        await draw(true, t);
        const data = copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
        samples.push(measure(data, patches[2].mirrorWall).rgb);
      }
      return samples;
    };
    try {
      lamp.lightRuntime.luminousFlux = 450;
      resources.dimming = await transition([0, 1000, 4000]);
    } finally {
      lamp.lightRuntime.luminousFlux = 1800;
    }
    resources.brightening = await transition([4000, 4250, 5000]);
    check(await draw(true) === images['automatic-3'], 'Backward time did not restore the reference');
    const start = performance.now();
    await renderer.refreshProbe(origin, () => true, box);
    await device.queue.onSubmittedWorkDone();
    resources.probeMs = round(performance.now() - start);
    resources.prepared = memory();
    const probe = renderer.probeBinding;
    check(probe, 'Missing prepared probe');
    await draw();
    const switched = await recordLayers(renderer, async () => {
      for (const mode of ['Manual', 'Automatic']) {
        study.scene.defaultCameraRuntime.exposureMode = mode;
        await draw();
        check(renderer.probeBinding === probe, 'Camera replaced the probe');
      }
    });
    check(!switched.length && owners().every((o, i) => o === original[i]), 'Prepared shadows changed');
    renderer.clearProbe();
    resources.cleared = await retired(resources.global.residentBytes);
    check(memory().peakBytes <= environmentLimits.peakBytes && resources.prepared.residentBytes
      <= environmentLimits.steadyBytes, 'Environment budget exceeded');
  } finally {
    await close();
  }
  resources.released = await retired(brdfBytes);
  return { views, resources, firstUseMs, keys: Object.keys(images), adapter: device.adapterInfo.architecture };
};
