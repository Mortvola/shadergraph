/* global AbortController, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { check } from '../inspector/input.mjs';
import { environmentMemory } from '../../src/Environment/EnvironmentManager';
import { gpu } from '../../src/Renderer/Gpu';
import { probeBytes, probeSize as size } from '../../src/Renderer/ProbeCapture';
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
    return (face, x = 128, y = 128) => {
      const index = ((face * size + y) * size + x) * 4;
      return [...pixels.slice(index, index + 4)];
    };
  } finally {
    read?.destroy();
    scope.release();
  }
}

export async function verifyCapture(renderer, binding, set) {
  const device = gpu.device;
  const memory = environmentMemory(device);
  const before = memory.usage.residentBytes;
  const origin = [12, -5, 9];
  const black = await capture(renderer, origin);
  for (let face = 0; face < 6; face++) close(black(face), [0, 0, 0, 1], 'No global');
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
    let faces = 0;
    renderer.environment.flush = () => { faces++; };
    try {
      await capture(renderer, origin, () => !faces);
      check(false, 'Obsolete capture succeeded');
    } catch (error) {
      check(error.name === 'AbortError' && faces === 1, 'Cancellation between faces');
    }
    await device.queue.onSubmittedWorkDone();
    check(memory.usage.residentBytes === before && memory.usage.allocatedBytes === before, 'Probe resource leak');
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
