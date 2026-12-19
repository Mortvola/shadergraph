/* global GPUBufferUsage, GPUTextureUsage, window */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { close, withDiffusePass } from './diffuse-pass.mjs';
import { diffuseLighting } from './diffuse-reference.mjs';

// The linear test bundle bypasses only the final Display P3 conversion.
window.verifyLinearDiffuse = async () => {
  check(await gpu.ready(), 'GPU unavailable');
  const device = gpu.device;
  const cube = device.createTexture({ format: 'rgba16float', size: [1, 1, 6],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const binding = { cube: { diffuse: cube.createView({ dimension: 'cube' }) }, uniform };
  function settings(intensity, yaw = 0) {
    device.queue.writeBuffer(uniform, 0, new Float32Array([intensity, Math.cos(yaw), Math.sin(yaw), 0]));
  }
  function faces(colors) {
    device.queue.writeTexture({ texture: cube }, new Float16Array(colors.flatMap(c => [...c, 1])),
      { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 6]);
  }
  const white = [1, 1, 1];
  const black = [0, 0, 0];
  try {
    await withDiffusePass(async pixel => {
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
    }, true);
  } finally {
    cube.destroy();
    uniform.destroy();
  }
};
