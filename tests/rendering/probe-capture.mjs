/* global AbortController, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { check } from '../inspector/input.mjs';
import { environmentMemory } from '../../src/Environment/EnvironmentManager';
import { gpu } from '../../src/Renderer/Gpu';
import { probeBytes, probeResidentBytes, probeSize as size } from '../../src/Renderer/ProbeCapture';
import { close, withDiffusePass } from './diffuse-pass.mjs';

export async function capture(renderer, position, current = () => true) {
  const device = gpu.device;
  const scope = environmentMemory(device).begin(device, new AbortController().signal, probeBytes);
  let read;
  try {
    const texture = await renderer.captureProbeFaces(scope.build, position, current);
    scope.finish();
    read = device.createBuffer({ size: size ** 2 * 6 * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer: read, bytesPerRow: size * 8, rowsPerImage: size },
      [size, size, 6]);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const pixels = new Float16Array(read.getMappedRange().slice(0));
    const sample = (face, x = 128, y = 128) => {
      const index = ((face * size + y) * size + x) * 4;
      return [...pixels.slice(index, index + 4)];
    };
    return Object.assign(sample, { bytes: new Uint8Array(pixels.buffer) });
  } finally {
    read?.destroy();
    scope.release();
  }
}

// Check every texel, including the 1x1 pole faces and padded small rows.
// Constant HDR must survive every GGX convolution with unit alpha.
async function checkChain(texture, color) {
  const device = gpu.device;
  check(texture.mipLevelCount === 9 && texture.width === size, 'Probe dimensions');
  const read = device.createBuffer({
    size: size ** 2 * 6 * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  try {
    for (let mipLevel = 0; mipLevel < 9; mipLevel++) {
      const width = size >> mipLevel;
      const bytesPerRow = Math.max(width * 8, 256);
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture, mipLevel }, { buffer: read, bytesPerRow, rowsPerImage: width },
        [width, width, 6]);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = new Float16Array(read.getMappedRange());
      for (let y = 0; y < width * 6; y++) {
        const row = y * bytesPerRow / 2;
        for (let x = 0; x < width * 4; x++) {
          if (data[row + x] !== color[x % 4]) throw new Error('Incorrect probe mip ' + [mipLevel, y, x]);
        }
      }
      read.unmap();
    }
  } finally {
    read.destroy();
  }
}

export async function verifyCapture(renderer, binding, set) {
  const device = gpu.device;
  const memory = environmentMemory(device);
  const before = memory.usage.residentBytes;
  const origin = [12, -5, 9];
  const black = await capture(renderer, origin);
  for (let face = 0; face < 6; face++) close(black(face), [0, 0, 0, 1], 'No global');
  await renderer.refreshProbe(origin, () => true);
  check(renderer.probeBinding.brdf === binding.brdf, 'Local-only probe must share the BRDF');
  await checkChain(renderer.probeBinding.cube, [0, 0, 0, 1]);
  renderer.clearProbe();
  // Asymmetric HDR ramps expose swapped layers, reflection and pole rotation.
  const map = device.createTexture({ size: [size, size, 6], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  try {
    const data = new Float16Array(size ** 2 * 6 * 4);
    for (let i = 0; i < data.length; i += 4) {
      const n = i / 4;
      data[i] = Math.floor(n / size ** 2) + 1;
      data[i + 1] = (n % size) / size;
      data[i + 2] = (Math.floor(n / size) % size) / size;
      data[i + 3] = 1;
    }
    device.queue.writeTexture({ texture: map }, data, { bytesPerRow: size * 8, rowsPerImage: size }, [size, size, 6]);
    const specular = map.createView({ dimension: 'cube' });
    renderer.environment = { binding: { ...binding, cube: { ...binding.cube, specular } }, flush() {} };
    set(-1, 2);
    const sky = await capture(renderer, origin);
    for (let face = 0; face < 6; face++) {
      for (const x of [0, 128, 255]) for (const y of [0, 128, 255]) {
        close(sky(face, x, y), [2 * (face + 1), x / 128, y / 128, 1], 'Cube ' + [face, x, y]);
      }
    }
    set(100, 1, Math.PI / 2);
    const rotated = await capture(renderer, origin);
    close(rotated(0), [5, 0.5, 0.5, 1], 'Lighting yaw and independent gain');

    set(-1, 3.4028234663852886e38);
    close((await capture(renderer, origin))(0, 0, 0), [65504, 0, 0, 1], 'Half float limit');
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 2;
      data[i + 1] = 0.5;
      data[i + 2] = 0;
    }
    device.queue.writeTexture({ texture: map }, data, { bytesPerRow: size * 8, rowsPerImage: size }, [size, size, 6]);
    set(-1, 2);
    const position = [...origin];
    const pending = renderer.refreshProbe(position, () => true);
    position[0]++;
    check(!renderer.probeBinding, 'Published before filtering');
    await pending;
    const probe = renderer.probeBinding;
    close(probe.origin, origin, 'Snapshot capture position');
    check(probe.uniform.size === 32 && probe.brdf === binding.brdf && probe.specular, 'Incomplete binding');
    check(memory.usage.residentBytes === before + probeResidentBytes, 'Wrong resident allocation');
    await checkChain(probe.cube, [4, 1, 0, 1]);
    const replacement = renderer.refreshProbe(origin, () => true);
    check(!renderer.probeBinding, 'Retained old probe');
    await replacement;
    check(renderer.probeBinding !== probe, 'Reused old result');
    renderer.clearProbe();
    let faces = 0;
    renderer.environment.flush = () => { faces++; };
    try {
      await capture(renderer, origin, () => !faces);
      check(false, 'Obsolete capture succeeded');
    } catch (error) {
      check(error.name === 'AbortError' && faces === 1, 'Cancellation between faces');
    }
    await memory.waitForRetirement();
    check(memory.usage.residentBytes === before && memory.usage.allocatedBytes === before,
      'Probe resource leak ' + JSON.stringify(memory.usage));
  } finally {
    renderer.environment = undefined;
    map.destroy();
  }
  await withDiffusePass(async pixel => {
    // Unlit scene, legacy ambient gray 0.25 decoded from Display P3.
    close(await pixel(undefined, { legacy: true }), [0.050876, 0.050876, 0.050876], 'Legacy linear');
    const bright = await pixel(undefined, { legacy: true, base: [8, 8, 8] });
    close(bright, Array(3).fill(((2 + 0.055) / 1.055) ** 2.4), 'Legacy over white');
    const direct = await pixel(undefined, { lights: 1 });
    check(direct[0] > 0, 'No direct light');
    close(await pixel(undefined, { lights: 1, occluded: true }), [0, 0, 0], 'Probe shadow');
    close(await pixel(undefined, { lights: 1, decal: [0, 0, 0, 1], metal: 1 }), [0, 0, 0], 'Probe decal');
  }, true, [1, 1], true);
}
