/* global window, GPUTextureUsage, GPUBufferUsage, GPUMapMode, performance */
import { brdfPipeline, brdfTable, drawBrdf } from '../../src/Environment/BrdfTable';
import { brdfBytes, brdfSize } from '../../src/Environment/EnvironmentMemory';
import { environmentMemory } from '../../src/Environment/EnvironmentManager';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { brdf } from './specular-reference.mjs';

const size = brdfSize;
const probes = [[0, 0], [1, 1], [0.25, 0.5], [0.5, 0.75], [0.0078125, 0.125]];

// Read every center and several interpolated coordinates through the same
// clamp-to-edge linear sampler that deferred reflections will use.
async function read(device, view) {
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { entryPoint: 'main', module: device.createShaderModule({ code: `
      @group(0) @binding(0) var table: texture_2d<f32>;
      @group(0) @binding(1) var linearSampler: sampler;
      @group(0) @binding(2) var<storage, read_write> data: array<vec2f>;
      @compute @workgroup_size(64)
      fn main(@builtin(global_invocation_id) id: vec3u) {
        let i = id.x;
        if (i >= arrayLength(&data)) { return; }
        let n = textureDimensions(table).x;
        let center = (vec2f(vec2u(i % n, i / n)) + 0.5) / f32(n);
        data[i] = textureSampleLevel(table, linearSampler, select(data[i], center, i < n*n), 0.0).rg;
      }` }) },
  });
  const bytes = (size * size + probes.length) * 8;
  const data = device.createBuffer({
    size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const output = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    device.queue.writeBuffer(data, size * size * 8, new Float32Array(probes.flat()));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
        { binding: 2, resource: { buffer: data } },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(bytes / 8 / 64));
    pass.end();
    encoder.copyBufferToBuffer(data, 0, output, 0, bytes);
    device.queue.submit([encoder.finish()]);
    await output.mapAsync(GPUMapMode.READ);
    return new Float32Array(output.getMappedRange()).slice();
  } finally {
    data.destroy();
    output.destroy();
  }
}

function references() {
  const values = new Map();
  function center(x, y) {
    const i = y * size + x;
    if (!values.has(i)) values.set(i, brdf((x + 0.5) / size, (y + 0.5) / size));
    return values.get(i);
  }
  for (const x of [0, 1, 4, 8, 12, 13, 20, 40, 80, 127, 192, 255]) {
    for (const y of [0, 12, 13, 20, 32, 64, 100, 128, 175, 220, 255]) center(x, y);
  }
  const clamp = i => Math.min(size - 1, Math.max(0, i));
  // All probes lie on texel boundaries.
  const interpolated = probes.map(([u, v]) => {
    const corners = [-1, 0].flatMap(dx => [-1, 0].map(dy => center(clamp(u * size + dx), clamp(v * size + dy))));
    return [0, 1].map(c => corners.reduce((sum, point) => sum + point[c], 0) / 4);
  });
  return data => {
    let maximum = 0, grazing = 0, ordinary = 0, interpolation = 0;
    for (let i = 0; i < size * size; i++) {
      const a = data[2 * i], b = data[2 * i + 1];
      check(a >= 0 && b >= 0 && a + b <= 1.005, 'Invalid BRDF at ' + i);
      maximum = Math.max(maximum, a + b);
    }
    const error = (i, [a, b]) => Math.max(Math.abs(a - data[2 * i]), Math.abs(b - data[2 * i + 1]));
    for (const [i, expected] of values) {
      const delta = error(i, expected);
      if ((i % size + 0.5) / size < 0.05) grazing = Math.max(grazing, delta);
      else ordinary = Math.max(ordinary, delta);
    }
    interpolated.forEach((expected, i) => {
      interpolation = Math.max(interpolation, error(size * size + i, expected));
    });
    return { centers: values.size, maximum, grazing, ordinary, interpolation };
  };
}

window.verifyBrdf = async () => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  const ledger = environmentMemory(device);
  const budget = ledger.availableResidentBytes;
  const start = performance.now();
  const pending = brdfTable();
  check(pending === brdfTable(), 'Duplicate pending request');
  const table = await pending;
  await device.queue.onSubmittedWorkDone();
  const firstMs = performance.now() - start;
  check(await brdfTable() === table, 'Table not shared');
  check(ledger.availableResidentBytes === budget && ledger.usage.residentBytes === brdfBytes, 'Table budget');
  const compare = references();
  const accuracy = compare(await read(device, table));
  check(accuracy.grazing <= 0.015 && accuracy.ordinary <= 0.005 && accuracy.interpolation <= 0.005,
    'BRDF mismatch ' + JSON.stringify(accuracy));
  const trials = [];
  const texture = device.createTexture({
    size: [size, size], format: 'rg16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  try {
    const view = texture.createView();
    for (const steps of [16, 32, 64]) {
      const pipeline = await brdfPipeline(device, steps);
      const durations = [];
      for (let i = 0; i < 6; i++) {
        const begin = performance.now();
        const encoder = device.createCommandEncoder();
        drawBrdf(encoder, pipeline, view);
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
        if (i) durations.push(performance.now() - begin);
      }
      const medianMs = durations.sort((a, b) => a - b)[2];
      trials.push({ samples: steps ** 2, medianMs, ...compare(await read(device, view)) });
    }
  } finally {
    texture.destroy();
  }
  gpu.d = null;
  await device.queue.onSubmittedWorkDone();
  check(!ledger.usage.allocatedBytes, 'Retained table on invalidation');
  gpu.d = device;
  const stale = brdfTable();
  gpu.d = null;
  const reason = await stale.then(() => '', e => e.message);
  check(reason === 'BRDF device replaced.' && !ledger.usage.allocatedBytes, 'Stale table published');
  return { adapter: device.adapterInfo.architecture, firstMs, accuracy, trials, usage: ledger.usage };
};
