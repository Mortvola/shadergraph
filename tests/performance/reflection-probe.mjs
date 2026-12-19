/* global GPUBufferUsage, GPUMapMode, window, document, performance, setTimeout */
import { center, review } from './probe-review.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { probeResidentBytes, probeSize as size } from '../../src/Renderer/ProbeCapture';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { environmentLimits } from '../../src/Environment/EnvironmentMemory';
import { check } from '../inspector/input.mjs';
import { room, createViewport, waitForMeshes } from './room-fixture.mjs';
import { gpuTimes, stats } from './frame-times.mjs';

async function readFaces(device, cube, mipLevel) {
  const width = size >> mipLevel;
  const bytesPerRow = Math.ceil(width * 8 / 256) * 256;
  const buffer = device.createBuffer({ size: bytesPerRow * width * 6,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: cube, mipLevel }, { buffer, bytesPerRow, rowsPerImage: width },
      [width, width, 6]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const data = new Float16Array(buffer.getMappedRange());
    return Array.from({ length: 6 }, (_, face) => {
      let sum = 0, peak = 0;
      for (let y = 0; y < width; y++) {
        const row = (face * width + y) * bytesPerRow / 2;
        for (let x = 0; x < width; x++) {
          const i = row + x * 4;
          const value = Math.max(data[i], data[i + 1], data[i + 2]);
          sum += value;
          peak = Math.max(value, peak);
        }
      }
      check(Number.isFinite(sum) && sum > 0, 'Empty or invalid face ' + face);
      return { meanMaxChannel: +(sum / width ** 2).toFixed(5), peak };
    });
  } finally {
    buffer.destroy();
  }
}

window.probeStudy = async (project, scene, options) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const { device } = gpu;
  const origin = options ? center : [0, 1.25, 0];
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const start = performance.now();
  const fixture = await room(renderer, project, scene);
  device.pushErrorScope('validation');
  try {
    await waitForMeshes(fixture.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing global environment');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const resident = environmentCubes.usage.residentBytes + probeResidentBytes;
    check(resident <= environmentLimits.steadyBytes, 'Probe exceeds steady limit');
    const result = { adapter: device.adapterInfo.architecture, size, origin, resident,
      sampledTextureLimit: device.limits.maxSampledTexturesPerShaderStage };
    const samples = [];
    const timing = [];
    for (let i = 0; i < 7; i++) {
      window.probeTimes = { faces: [] };
      timing.push(window.probeTimes);
      const begin = performance.now();
      const pending = renderer.refreshProbe(origin, () => true);
      check(!renderer.probeBinding, 'Published during refresh');
      await pending;
      const { submitted, captured } = window.probeTimes;
      samples.push([submitted - begin, captured - begin, performance.now() - captured]);
      check(environmentCubes.usage.residentBytes === resident, 'Unexpected probe residency');
    }
    const { cube } = renderer.probeBinding;
    result.peak = environmentCubes.usage.peakBytes;
    check(result.peak <= environmentLimits.peakBytes, 'Probe exceeded peak budget');
    result.firstMs = samples.shift();
    result.firstBreakdownMs = timing.shift();
    result.warmFaceHost = stats(timing.flatMap(t => t.faces));
    result.warm = ['submit', 'capture', 'filter'].reduce((out, key, i) => {
      out[key] = stats(samples.map(s => s[i]));
      return out;
    }, {});
    result.faces = await readFaces(device, cube, 0);
    check(result.faces.some(face => face.peak > 1), 'Lost HDR highlights');
    result.filtered = [];
    for (let level = 1; level < cube.mipLevelCount; level++) {
      result.filtered.push(await readFaces(device, cube, level));
    }
    check(result.filtered.length === 8, 'Incomplete GGX chain');
    canvas.width = 1400;
    canvas.height = 1050;
    renderer.setViewportPixelSize(canvas.width, canvas.height, 4 / 3);
    if (options) {
      const report = await review(fixture, renderer, canvas, device, options);
      const error = await device.popErrorScope();
      check(!error, error?.message);
      return { ...result, ...report };
    }
    fixture.select('Reference Photo');
    const draw = async () => {
      await renderer.drawScene(0);
      await device.queue.onSubmittedWorkDone();
    };
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d', { willReadFrequently: true });
    const pixels = async () => {
      await renderer.drawScene(0);
      context.drawImage(canvas, 0, 0);
      return context.getImageData(0, 0, copy.width, copy.height).data;
    };
    let baseline;
    result.trials = [];
    for (const local of [false, true, true, false]) {
      renderer.updateProbeSettings({
        enabled: local, sizeX: 5.2, sizeY: 3, sizeZ: 6.4, fadeDistance: 0.3, intensity: 1,
      });
      const begin = performance.now();
      await draw();
      const firstMs = performance.now() - begin;
      const timing = await gpuTimes(renderer, draw, 21, true);
      check(timing, 'GPU timestamps required');
      const data = await pixels();
      baseline ??= data;
      let changed = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== baseline[i] || data[i + 1] !== baseline[i + 1] || data[i + 2] !== baseline[i + 2]) changed++;
      }
      check(local ? changed > 0 : changed === 0, 'Probe or global fallback failed');
      result.trials.push({ local, firstMs, changed, timing });
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return result;
  } finally {
    fixture.dispose();
    renderer.clearCanvas(canvas);
    canvas.remove();
    renderer.clearProbe();
  }
};
