/* global window, GPUBufferUsage, GPUMapMode, performance, setTimeout */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';

// Read through a cube view with independent world directions rather than
// duplicating the converter's face coordinate math in the test.
async function sample(view, directions) {
  const device = gpu.device;
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { entryPoint: 'main', module: device.createShaderModule({ code: `
      @group(0) @binding(0) var cube: texture_cube<f32>;
      @group(0) @binding(1) var linearSampler: sampler;
      @group(0) @binding(2) var<storage, read_write> data: array<vec4f>;
      @compute @workgroup_size(1)
      fn main(@builtin(global_invocation_id) id: vec3u) {
        data[id.x] = textureSampleLevel(cube, linearSampler, data[id.x].xyz, 0.0);
      }` }) },
  });
  const size = directions.length * 16;
  const data = device.createBuffer({
    size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const output = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    device.queue.writeBuffer(data, 0, new Float32Array(directions.flatMap(v => [...v, 0])));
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
    pass.dispatchWorkgroups(directions.length);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, output, 0, size);
    device.queue.submit([encoder.finish()]);
    await output.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(output.getMappedRange());
    return directions.map((_, i) => [...values.slice(i * 4, i * 4 + 4)]);
  } finally {
    data.destroy();
    output.destroy();
  }
}

function close(actual, expected, tolerance, label) {
  check(actual.every((v, i) => Math.abs(v - expected[i]) < tolerance),
    label + ' got ' + actual + ' expected ' + expected);
}

async function waitFor(condition) {
  const deadline = performance.now() + 8000;
  while (!condition()) {
    check(performance.now() < deadline, 'Environment timeout');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

window.verifyCubes = async ([compass, gradient, seam, medium, large]) => {
  check(await gpu.ready(), 'No WebGPU device');
  const device = gpu.device;
  const compile = device.createComputePipelineAsync;
  const write = device.queue.writeTexture;
  let compilations = 0;
  let uploads = 0;
  device.createComputePipelineAsync = function(...args) {
    compilations++;
    return compile.apply(this, args);
  };
  async function inspect(asset, resolution, verify) {
    const before = uploads;
    const first = environmentCubes.acquire(asset, () => {}, resolution);
    const second = environmentCubes.acquire(asset, () => {}, resolution);
    try {
      await waitFor(() => first.state.status !== 'loading');
      check(first.state.status === 'ready', first.state.error?.message || 'Cube not ready');
      const cube = first.state.resource;
      first.release();
      check(uploads === before + 1 && cube === second.state.resource, 'Duplicate conversion');
      check(cube.resolution === (resolution ?? asset.width / 4), 'Wrong face resolution');
      const resident = cube.resolution ** 2 * 6 * 8;
      await waitFor(() => environmentCubes.usage.allocatedBytes === resident);
      check(environmentCubes.usage.residentBytes === resident, 'Wrong resident bytes');
      await verify(cube.view);
    } finally {
      first.release();
      second.release();
    }
    await waitFor(() => !environmentCubes.usage.allocatedBytes);
  }

  device.pushErrorScope('validation');
  try {
    // Fail after both textures have been allocated, before any submission.
    device.queue.writeTexture = () => { throw new Error('Injected upload failure'); };
    const failed = environmentCubes.acquire(compass, () => {});
    try {
      await waitFor(() => failed.state.status === 'error');
      check(failed.state.error.message === 'Injected upload failure', 'Unexpected preparation error');
      await waitFor(() => !environmentCubes.usage.allocatedBytes);
      device.queue.writeTexture = write;
      failed.retry();
      await waitFor(() => failed.state.status === 'ready');
    } finally {
      failed.release();
    }
    await waitFor(() => !environmentCubes.usage.allocatedBytes);
    device.queue.writeTexture = function(...args) {
      uploads++;
      return write.apply(this, args);
    };
    const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    await inspect(compass, 33, async view => {
      const colors = await sample(view, axes);
      const rgb = [[192, 32, 192], [32, 32, 192], [192, 32, 32], [32, 192, 32], [192, 160, 32], [32, 192, 192]];
      colors.forEach((color, i) => close(color, [...rgb[i].map(c => (c + 0.5) / (i === 4 ? 16 : 128)), 1],
        0.005, 'Axis ' + axes[i]));
    });
    await inspect(gradient, undefined, async view => {
      const directions = [];
      for (const x of [-1, -0.4, 0, 0.4, 1]) {
        for (const y of [-1, -0.4, 0, 0.4, 1]) {
          for (const z of [-1, -0.4, 0, 0.4, 1]) {
            if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) === 1) directions.push([x, y, z]);
          }
        }
      }
      const colors = await sample(view, directions);
      directions.forEach((v, i) => {
        const rgb = v.map(c => (128.5 + 100 * c / Math.hypot(...v)) / 64);
        close(colors[i], [...rgb, 1], 0.025, 'Direction ' + v);
      });
    });
    await inspect(seam, 65, async view => {
      const [left, center, right] = await sample(view, [[-0.03, 0, 1], [0, 0, 1], [0.03, 0, 1]]);
      close(center, [112.5 / 32, 64.5 / 32, 112.5 / 32, 1], 0.01, 'Longitude wrap');
      check(left[0] > center[0] && right[0] < center[0], 'Incorrect seam orientation');
    });
    for (const asset of [medium, large]) {
      await inspect(asset, undefined, async view => {
        const colors = await sample(view, axes);
        for (const color of colors) close(color, [192.5 / 16, 64.5 / 16, 32.5 / 16, 1], 0.001, 'HDR range');
      });
    }
    check(compilations === 1, 'Conversion pipeline was not reused');
    check(environmentCubes.usage.peakBytes === 28 * 1024 ** 2, 'Wrong peak allocation');
  } finally {
    device.createComputePipelineAsync = compile;
    device.queue.writeTexture = write;
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }

  // The live lease must rebuild its texture and pipeline on the new device.
  const lease = environmentCubes.acquire(gradient, () => {});
  try {
    await waitFor(() => lease.state.status !== 'loading');
    check(lease.state.status === 'ready', 'Failed to reacquire cube');
    const original = lease.state.resource;
    device.destroy();
    await waitFor(() => lease.state.status === 'waiting');
    check(await gpu.ready(), 'Replacement device unavailable');
    await waitFor(() => lease.state.status !== 'loading');
    check(lease.state.status === 'ready' && lease.state.resource !== original,
      lease.state.error?.message || 'Stale environment after device replacement');
    const [center] = await sample(lease.state.resource.view, [[0, 0, -1]]);
    close(center, [128.5 / 64, 128.5 / 64, 28.5 / 64, 1], 0.025, 'Replacement cube');
  } finally {
    lease.release();
  }
  await waitFor(() => !environmentCubes.usage.allocatedBytes);
};
