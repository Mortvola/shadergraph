/* global window, GPUBufferUsage, GPUMapMode, performance, setTimeout */
import { radianceBytes } from '../../src/Environment/EnvironmentMemory.ts';
import { mipSizes, prefiltered } from './specular-reference.mjs';
import { irradianceOverPi } from './diffuse-reference.mjs';
import { environmentCubes, resolutionNotice } from '../../src/Environment/EnvironmentCube';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';

// Read through a cube view with independent world directions rather than
// duplicating the converter's face coordinate math in the test.
async function sample(view, directions, lod = 0) {
  const device = gpu.device;
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { entryPoint: 'main', module: device.createShaderModule({ code: `
      @group(0) @binding(0) var cube: texture_cube<f32>;
      @group(0) @binding(1) var linearSampler: sampler;
      @group(0) @binding(2) var<storage, read_write> data: array<vec4f>;
      @compute @workgroup_size(1)
      fn main(@builtin(global_invocation_id) id: vec3u) {
        data[id.x] = textureSampleLevel(cube, linearSampler, data[id.x].xyz, data[id.x].w);
      }` }) },
  });
  const size = directions.length * 16;
  const data = device.createBuffer({
    size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const output = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const inputs = directions.flatMap((v, i) => [...v, Array.isArray(lod) ? lod[i] : lod]);
    device.queue.writeBuffer(data, 0, new Float32Array(inputs));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: device.createSampler({
          minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear',
        }) },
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

function texelDirections(size, start = 0, end = size) {
  const directions = [];
  for (let row = start; row < end; row++) {
    const y = (row + 0.5) * 2 / size - 1;
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5) * 2 / size - 1;
      directions.push([1, -y, -x], [-1, -y, x], [x, 1, y], [x, -1, -y], [x, -y, 1], [-x, -y, -1]);
    }
  }
  return directions;
}

// Integrate the actual radiance cube so panorama interpolation errors do not
// affect the comparison with the CPU's unbinned, exact solid angles.
async function compareDiffuse(view, diffuse, size, normals, tolerance) {
  const source = await sample(view, texelDirections(size));
  const values = await sample(diffuse, normals);
  const expected = normals.map(n => irradianceOverPi(n.map(v => v / Math.hypot(...n)), size,
    (face, x, y) => source[(y * size + x) * 6 + face]));
  const peak = Math.max(...expected.flat());
  values.forEach((color, i) => close(color, [...expected[i], 1], tolerance * peak + 0.001,
    'Diffuse reference ' + size + ' at ' + normals[i]));
}

async function constantSpecular(specular, size, expected) {
  for (const [level, width] of mipSizes(size).entries()) {
    // Keep dispatches below the WebGPU limit even at the maximum face size.
    const rows = Math.floor(65535 / (6 * width));
    for (let y = 0; y < width; y += rows) {
      const directions = texelDirections(width, y, Math.min(y + rows, width));
      const colors = await sample(specular, directions, level);
      check(colors.every(color => color.every((v, i) =>
        Math.abs(v - expected[i]) <= (expected[i] ? 2 ** (Math.floor(Math.log2(expected[i])) - 10) : 0))),
      'Constant radiance changed at level ' + level);
    }
  }
}

async function compareSpecular(view, specular, size, patch) {
  const source = await sample(view, texelDirections(size));
  const sizes = mipSizes(size);
  const errors = [];
  for (const [level, width] of sizes.entries()) {
    const texels = texelDirections(width);
    // Probe face centers, edges and corners at exact mip texel centers.
    const mid = Math.floor(width / 2);
    const indices = [0, mid, width - 1, mid * width + mid, width * width - 1];
    const directions = [...new Set(indices)].flatMap(index => texels.slice(index * 6, index * 6 + 6));
    const actual = await sample(specular, directions, level);
    if (!level) {
      const original = await sample(view, directions);
      actual.forEach((color, i) => close(color, original[i], 1e-6, 'Changed level zero'));
      continue;
    }
    const expected = directions.map(d => prefiltered(d.map(v => v / Math.hypot(...d)),
      level / (sizes.length - 1), size, (face, x, y) => source[(y * size + x) * 6 + face]));
    const peak = Math.max(...expected.flat());
    const error = Math.max(...actual.map((color, i) =>
      Math.max(...expected[i].map((value, c) => Math.abs(value - color[c])))));
    check(error <= (patch ? 0.05 * peak + 0.001 : 0.02), 'Specular error ' + error + ' at level ' + level);
    errors.push(patch ? error / peak : error);
    const lower = await sample(specular, directions, level - 1);
    const halfway = await sample(specular, directions, level - 0.5);
    halfway.forEach((color, i) => close(color, lower[i].map((c, j) => (c + actual[i][j]) / 2),
      0.001 * peak + 0.001, 'Fractional specular LOD'));
  }
  return errors;
}

// Sweep the reflection through the bright panorama seam and both neighboring
// cube edges. Also sweep fractional LOD at the center of the highlight.
async function highlightSweep(view, last) {
  const directions = Array.from({ length: 1025 }, (_, i) => {
    const angle = (i - 512) * Math.PI / 1536;
    return [Math.sin(angle), 0, Math.cos(angle)];
  });
  let maxStep = 0, maxSpike = 0;
  for (let level = 0; level <= last; level += 0.5) {
    const colors = await sample(view, directions, level);
    const peak = Math.max(...colors.map(c => c[0]));
    check(peak > 0 && colors.every(c => c.every(v => v >= 0 && Number.isFinite(v))), 'Invalid highlight');
    for (let i = 1; i < colors.length - 1; i++) {
      const before = colors[i - 1][0], value = colors[i][0], after = colors[i + 1][0];
      maxStep = Math.max(maxStep, Math.abs(value - before) / peak);
      maxSpike = Math.max(maxSpike, (value - Math.max(before, after)) / peak);
    }
  }
  const center = directions.map(() => [0, 0, 1]);
  const levels = await sample(view, center, center.map((_, i) => i * last / (center.length - 1)));
  let maxLodError = 0;
  const endpoints = await sample(view, Array(last + 1).fill([0, 0, 1]), Array.from({ length: last + 1 }, (_, i) => i));
  for (const [i, color] of levels.entries()) {
    const lod = i * last / (levels.length - 1);
    const lo = endpoints[Math.floor(lod)][0], hi = endpoints[Math.ceil(lod)][0];
    const expected = lo + (hi - lo) * (lod - Math.floor(lod));
    maxLodError = Math.max(maxLodError, Math.abs(color[0] - expected) / Math.max(lo, hi));
  }
  // A 1/64 hardware interpolation step is visible on some adapters.
  check(maxStep < 0.05 && maxSpike < 0.01 && maxLodError < 0.02,
    'Discontinuous reflection ' + JSON.stringify({ maxStep, maxSpike, maxLodError }));
  return { maxStep, maxSpike, maxLodError };
}

async function verifySelection(first, second) {
  const leases = [];
  function acquire(asset, resolution) {
    const lease = environmentCubes.acquire(asset, () => {}, resolution);
    leases.push(lease);
    return lease;
  }
  try {
    const full = acquire(first);
    const reduced = acquire(second);
    const exact = acquire(second, 512);
    check(exact.state.status === 'error' && exact.state.error.message.includes('resident budget'),
      'Exact request did not respect queued reservations');
    await waitFor(() => reduced.state.status !== 'loading');
    check(full.state.resource?.resolution === 512 && reduced.state.resource?.resolution === 256,
      'Wrong automatic resolution');
    check(!resolutionNotice(full.state.resource, first.width) && resolutionNotice(reduced.state.resource, second.width),
      'Missing reduced resolution notice');
    full.release();
    const shared = acquire(second);
    check(shared.state.resource === reduced.state.resource, 'Changed resolution while active');
    reduced.release();
    shared.release();
    exact.retry();
    await waitFor(() => exact.state.status !== 'loading');
    check(exact.state.resource?.resolution === 512, exact.state.error?.message || 'Full retry failed');
    check(acquire(second).state.resource === exact.state.resource, 'Did not reuse full resolution');
  } finally {
    for (const lease of leases) lease.release();
  }
  await waitFor(() => !environmentCubes.usage.allocatedBytes);
}

window.verifyCubes = async ([compass, gradient, seam, medium, large, other, black, white, patch]) => {
  check(await gpu.ready(), 'No WebGPU device');
  const device = gpu.device;
  const compile = device.createComputePipelineAsync;
  const write = device.queue.writeTexture;
  const results = {};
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
      const resident = radianceBytes(cube.resolution) + 49152;
      await waitFor(() => environmentCubes.usage.allocatedBytes === resident);
      check(environmentCubes.usage.residentBytes === resident, 'Wrong resident bytes');
      await verify(cube.view, cube.diffuse, cube.specular);
    } finally {
      first.release();
      second.release();
    }
    await waitFor(() => !environmentCubes.usage.allocatedBytes);
  }

  device.pushErrorScope('validation');
  try {
    // Drop the final owner after filtering is submitted but before the
    // asynchronous validation scopes can publish either texture.
    const submit = device.queue.submit;
    let notified = false;
    const cancelled = environmentCubes.acquire(gradient, () => { notified = true; });
    try {
      device.queue.submit = function(commands) {
        submit.call(this, commands);
        cancelled.release();
      };
      await waitFor(() => cancelled.state.status === 'released');
      await waitFor(() => !environmentCubes.usage.allocatedBytes);
    } finally {
      device.queue.submit = submit;
      cancelled.release();
    }

    check(!notified, 'Published cancelled cube');

    // Fail after the textures and scratch buffer have been allocated.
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
    const normals = [...axes, [1, 1, 1], [-1, -1, -1], [0, 1, 1], [-1, 0, 1], [1, 0, 1], [0.01, 0, 1]];
    for (const [asset, expected] of [[black, 0], [white, 128.5 / 128]]) {
      await inspect(asset, undefined, async (_, diffuse, specular) => {
        await constantSpecular(specular, 1, [expected, expected, expected, 1]);
        for (const color of await sample(diffuse, texelDirections(32))) {
          close(color, [expected, expected, expected, 1], 0.001, 'Constant diffuse');
        }
      });
    }
    await inspect(black, 17, (_view, _diffuse, specular) => constantSpecular(specular, 17, [0, 0, 0, 1]));
    await inspect(white, 32, (_view, _diffuse, specular) =>
      constantSpecular(specular, 32, [128.5 / 128, 128.5 / 128, 128.5 / 128, 1]));
    await inspect(compass, 4, (view, diffuse) => compareDiffuse(view, diffuse, 4, normals, 0.005));
    await inspect(patch, 65, async (view, diffuse, specular) => {
      await compareDiffuse(view, diffuse, 65, normals, 0.05);
      results.patch = await compareSpecular(view, specular, 65, true);
      results.highlight = await highlightSweep(specular, mipSizes(65).length - 1);
    });
    await inspect(compass, 33, async (view, diffuse) => {
      await compareDiffuse(view, diffuse, 33, normals, 0.005);
      const colors = await sample(view, axes);
      const rgb = [[192, 32, 192], [32, 32, 192], [192, 32, 32], [32, 192, 32], [192, 160, 32], [32, 192, 192]];
      colors.forEach((color, i) => close(color, [...rgb[i].map(c => (c + 0.5) / (i === 4 ? 16 : 128)), 1],
        0.005, 'Axis ' + axes[i]));
    });
    await inspect(gradient, undefined, async (view, diffuse, specular) => {
      results.gradient = await compareSpecular(view, specular, 32, false);
      await compareDiffuse(view, diffuse, 32, normals, 0.003);
      const filtered = await sample(diffuse, normals);
      normals.forEach((v, i) => {
        const rgb = v.map(c => (128.5 + 100 * (2 / 3) * c / Math.hypot(...v)) / 64);
        close(filtered[i], [...rgb, 1], 0.01, 'Analytic diffuse ' + v);
      });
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
      await inspect(asset, undefined, async (view, diffuse, specular) => {
        await constantSpecular(specular, asset.width / 4, [192.5 / 16, 64.5 / 16, 32.5 / 16, 1]);
        for (const color of await sample(diffuse, texelDirections(32))) {
          [192.5 / 16, 64.5 / 16, 32.5 / 16, 1].forEach((v, i) =>
            close([color[i]], [v], 0.002 * v, 'Diffuse HDR'));
        }
        const colors = await sample(view, axes);
        for (const color of colors) close(color, [192.5 / 16, 64.5 / 16, 32.5 / 16, 1], 0.001, 'HDR range');
      });
    }
    check(compilations === 4, 'Conversion pipeline was not reused');
    check(environmentCubes.usage.peakBytes === 16 * 1024 ** 2 + radianceBytes(512) + 32 ** 2 * 6 * 40,
      'Wrong peak allocation');
    await verifySelection(large, other);
    await verifySelection(other, large);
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
    await compareDiffuse(lease.state.resource.view, lease.state.resource.diffuse, 32, [[0, 0, -1]], 0.003);
    const [center] = await sample(lease.state.resource.view, [[0, 0, -1]]);
    close(center, [128.5 / 64, 128.5 / 64, 28.5 / 64, 1], 0.025, 'Replacement cube');
  } finally {
    lease.release();
  }
  await waitFor(() => !environmentCubes.usage.allocatedBytes);
  return results;
};
