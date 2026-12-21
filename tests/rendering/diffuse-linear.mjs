/* global GPUBufferUsage, GPUTextureUsage, window */
import { brdfTable } from '../../src/Environment/BrdfTable';
import { brdf, indirectLighting } from './specular-reference.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { close, withDiffusePass } from './diffuse-pass.mjs';
import { verifyProbeLighting } from './probe-lighting.mjs';
import { verifyCombined } from './specular-acceptance.mjs';
import { diffuseLighting } from './diffuse-reference.mjs';

// Read production scene-linear output before the camera composite.
window.verifyLinearDiffuse = async () => {
  check(await gpu.ready(), 'GPU unavailable');
  const device = gpu.device;
  const cube = device.createTexture({ format: 'rgba16float', size: [1, 1, 6],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const specular = device.createTexture({ format: 'rgba16float', size: [4, 4, 6], mipLevelCount: 3,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  // A zero table isolates the original diffuse equation, including grazing and AO.
  const zero = device.createTexture({ format: 'rg16float', size: [1, 1], usage: GPUTextureUsage.TEXTURE_BINDING });
  const binding = { cube: { diffuse: cube.createView({ dimension: 'cube' }),
    specular: specular.createView({ dimension: 'cube' }) }, uniform, brdf: zero.createView() };
  function mip(mipLevel, colors) {
    const side = 4 >> mipLevel;
    const data = colors.flatMap(c => Array(side * side).fill([...c, 1]).flat());
    device.queue.writeTexture({ texture: specular, mipLevel }, new Float16Array(data),
      { bytesPerRow: side * 8, rowsPerImage: side }, [side, side, 6]);
  }
  function settings(intensity, yaw = 0) {
    device.queue.writeBuffer(uniform, 0, new Float32Array([intensity, Math.cos(yaw), Math.sin(yaw), 0]));
  }
  function faces(colors) {
    device.queue.writeTexture({ texture: cube }, new Float16Array(colors.flatMap(c => [...c, 1])),
      { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 6]);
  }
  const white = [1, 1, 1];
  const black = [0, 0, 0];
  let results;
  try {
    await withDiffusePass(async (draw, pass) => {
      const pixel = (binding, options) => draw(binding, { ...options, linearHDR: true });
      faces(Array(6).fill(white));
      settings(1);
      for (const options of [{}, { ao: 0.5 }, { metal: 0.5 }, { metal: 1 }, { x: 40 }, { x: 40, ortho: true },
        { coverage: 128, metal: 0.375, ao: 0.25 }, { coverage: 255, x: 40 }, { coverage: 255, ao: 0 }]) {
        const { x = 0, ortho, coverage = 0, metal = 0, ao = 1 } = options;
        const decode = value => coverage ? Math.round(value * 1023) / 1023 : value;
        const expected = diffuseLighting(white, white, { metallic: decode(metal), coverage: coverage / 255,
          ao: decode(ao), nv: ortho ? 1 : 4 / Math.hypot(x, 4) });
        close(await pixel(binding, options), expected, JSON.stringify(options));
      }
      settings(4);
      close(await pixel(binding), [3.84, 3.84, 3.84], 'Unclipped linear HDR');
      settings(1);
      const direct = await pixel(undefined, { lights: 2 });
      const shadow = await pixel(undefined, { lights: 2, occluded: true });
      check(direct[0] > 0 && direct[1] > 0 && shadow[0] === 0 && shadow[1] === direct[1], 'Shadow control');
      for (const occluded of [false, true]) {
        const options = { lights: 2, occluded };
        const baseline = occluded ? shadow : direct;
        close(await pixel(binding, options), baseline.map(v => v + 0.96), 'Add environment once');
        close(await pixel(binding, { ...options, ao: 0.5 }), baseline.map(v => v + 0.48), 'AO affects indirect only');
        settings(0);
        close(await pixel(binding, options), baseline, 'Zero intensity');
        settings(1);
      }
      for (const options of [{ legacy: true }, { debug: true, lights: 1 }, { checker: true }]) {
        close(await pixel(binding, options), await pixel(undefined, options), 'Unaffected ' + JSON.stringify(options));
      }
      const red = [1, 0, 0], green = [0, 1, 0], blue = [0, 0, 1];
      faces([red, green, black, black, blue, white]);
      for (const ortho of [false, true]) {
        const quarter = Math.PI / 2;
        for (const [rotation, yaw, color] of [[0, 0, blue], [0, 4 * quarter, blue], [quarter, 0, red],
          [-quarter, 0, green], [quarter, quarter, blue], [0, quarter, green], [0, -quarter, red]]) {
          settings(1, yaw);
          close(await pixel(binding, { rotation, ortho, translation: [13, 37, -21] }),
            color.map(v => v * 0.96), 'Camera and yaw ' + [rotation, yaw, ortho]);
        }
      }

      const combined = { ...binding, brdf: await brdfTable() };
      settings(1);
      faces(Array(6).fill(black));
      mip(0, [red, green, black, black, blue, white]);
      const mirror = { metal: 1, roughness: 0, ao: 0, x: 8, translation: [4, -5, 9] };
      close(await pixel(combined, mirror), red, 'Off-axis reflection');
      close(await pixel(combined, { ...mirror, ortho: true }), blue, 'Orthographic reflection');
      settings(1, Math.PI / 2);
      close(await pixel(combined, mirror), blue, 'Rotated reflection');
      settings(1);
      // Color-coded levels reveal incorrect perceptual roughness or a fixed mip count.
      [red, green, blue].forEach((color, level) => mip(level, Array(6).fill(color)));
      const radiance = r => [Math.max(0, 1 - 2 * r), 1 - Math.abs(2 * r - 1), Math.max(0, 2 * r - 1)];
      for (const options of [{ roughness: 0.25, metal: 1 }, { roughness: 0.03125, metal: 1 },
        { roughness: 0.75, metal: 0.5, coverage: 128, coatRoughness: 0.2 },
        { roughness: 0, coverage: 255, coatRoughness: 1 }, { roughness: 1, coverage: 255, coatRoughness: 0 }]) {
        const { roughness, coverage = 0, coatRoughness = 0, metal = 0 } = options;
        const decode = value => coverage ? Math.round(value * 1023) / 1023 : value;
        const r = decode(roughness);
        const expected = indirectLighting({ diffuse: black, base: white, specular: radiance(r), lut: brdf(1, r),
          metallic: decode(metal), coverage: coverage / 255,
          coat: radiance(coatRoughness), coatLut: brdf(1, coatRoughness) });
        // Packed 10-bit roughness can fall between hardware mip blend steps.
        const actual = await pixel(combined, options);
        check(actual.every((v, i) => Math.abs(v - expected[i]) < (coverage ? 0.006 : 0.002)),
          'Filtered reflection ' + JSON.stringify(options) + ' expected ' + expected + ' got ' + actual);
      }
      faces(Array(6).fill(white));
      for (const level of [0, 1, 2]) mip(level, Array(6).fill(white));
      const lut = brdf(1, 0.5);
      for (const ao of [0, 0.5, 1]) {
        const expected = indirectLighting({ base: white, diffuse: white, specular: white, lut, ao });
        close(await pixel(combined, { ao, lights: 2 }), expected.map((v, i) => v + direct[i]), 'Direct + indirect');
      }
      settings(0);
      close(await pixel(combined, { lights: 2 }), direct, 'Zero intensity with specular');
      settings(1);
      results = await verifyCombined(pixel, combined, color => {
        const colors = Array(6).fill(color);
        faces(colors);
        for (const level of [0, 1, 2]) mip(level, colors);
      });
      await verifyProbeLighting(pixel, pass, binding, { mip, faces, settings });
    }, true);
    return results;
  } finally {
    zero.destroy();
    specular.destroy();
    cube.destroy();
    uniform.destroy();
  }
};
