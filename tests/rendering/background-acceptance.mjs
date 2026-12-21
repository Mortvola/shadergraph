/* global window, GPUBufferUsage, GPUTextureUsage */
import { verifyAutomaticExposure } from './automatic-exposure.mjs';
import { check } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { brdfTable } from '../../src/Environment/BrdfTable';
import { close, withDiffusePass } from './diffuse-pass.mjs';
import { display } from './diffuse-reference.mjs';
import { verifyComposition } from './background-composition.mjs';

async function checkDevice(recovered) {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  // One exact texel per face. A second, black mip exposes incorrect LOD.
  const cube = device.createTexture({ format: 'rgba16float', size: [2, 2, 6], mipLevelCount: 2,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const binding = { cube: { diffuse: cube.createView({ dimension: 'cube', mipLevelCount: 1 }),
    specular: cube.createView({ dimension: 'cube' }) }, uniform, brdf: await brdfTable() };
  function fill(colors) {
    const data = new Float16Array(colors.flatMap(rgb => Array(4).fill([...rgb, 1]).flat()));
    device.queue.writeTexture({ texture: cube }, data, { bytesPerRow: 16, rowsPerImage: 2 }, [2, 2, 6]);
  }
  function set(background, lighting = 0, yaw = 0) {
    device.queue.writeBuffer(uniform, 0, new Float32Array([lighting, Math.cos(yaw), Math.sin(yaw), background]));
  }
  try {
    if (!recovered) await withDiffusePass(async pixel => {
      const sky = { empty: true };
      set(1);
      for (const value of [0, 0.0031308, 0.18, 1, 4, 16]) {
        const patch = [value, value, value];
        fill(Array(6).fill(patch));
        const linear = await pixel(binding, { ...sky, linearHDR: true });
        check(linear.every(c => Math.abs(c - value) <= Math.max(0.0001, 0.002 * value)), 'HDR patch ' + value);
        close(await pixel(binding, sky), display(patch), 'Legacy patch ' + value);
      }
      const legacy = await pixel(undefined, { legacy: true, linearHDR: true });
      close(legacy, Array(3).fill(((0.25 + 0.055) / 1.055) ** 2.4), 'Legacy Lit transfer');
      const color = [4, 0.5, 0];
      fill(Array(6).fill(color));
      const fallback = await pixel(undefined, sky);
      for (const lighting of [0, 1]) {
        set(-1, lighting);
        close(await pixel(binding, sky), fallback, 'Default with HDR');
        for (const brightness of [0, 0.125, 1, 4, 3.4028234663852886e38]) {
          set(brightness, lighting);
          close(await pixel(binding, sky), display(color.map(v => v * brightness)), 'Independent background');
        }
      }
      fill(Array(6).fill([0, 0, 65504]));
      set(3.4028234663852886e38);
      close(await pixel(binding, { ...sky, linearHDR: true }), [0, 0, 65504], 'Bound HDR stores');
      close(await pixel(binding, sky), [0, 0, 1], 'Maximum radiance preserves black channels');
      fill(Array(6).fill(color));
      for (const options of [
        { lights: 2 }, { coverage: 255 }, { coverage: 128, metal: 1 }, { legacy: true, lights: 1 },
        { decal: [0.2, 0.5, 1, 0.5] }, { ...sky, checker: true }, { ...sky, debug: true },
      ]) {
        set(-1, 0.25);
        const original = await pixel(binding, options);
        set(1, 0.25);
        const shown = await pixel(binding, options);
        check(original.every((v, i) => v === shown[i]), 'Background affected ' + JSON.stringify(options));
      }
      // The mirror faces +Z and the camera looks down -Z. Turning the camera
      // halfway around should show exactly the radiance reflected by the mirror.
      fill([[1, 0, 0], [0, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1], [1, 1, 1]]);
      for (const yaw of [0, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI * 2]) {
        set(0.25, 0.25, yaw);
        const reflected = await pixel(binding, { metal: 1, roughness: 0 });
        const visible = await pixel(binding, { ...sky, rotation: Math.PI });
        close(reflected, visible, 'Reflection and panorama yaw ' + yaw);
      }
    });
    fill(Array(6).fill([1, 1, 1]));
    await verifyAutomaticExposure(binding, set);
    if (!recovered) await verifyComposition(binding, set, fill);
  } finally {
    uniform.destroy();
    cube.destroy();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
}

window.verifyBackgroundAcceptance = async () => {
  await checkDevice(false);
  const previous = gpu.device;
  previous.destroy();
  await previous.lost;
  await checkDevice(true);
  check(previous !== gpu.device, 'Reused a lost exposure device');
  return 'Environment composition, camera alignment and automatic exposure recovery passed';
};
