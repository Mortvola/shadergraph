/* global GPUBufferUsage, GPUTextureUsage */
import { gpu } from '../../src/Renderer/Gpu';
import { ProbeBox, ProbeLighting } from '../../src/Renderer/RenderPasses/ProbeLighting';
import { check } from '../inspector/input.mjs';
import { projectReflection } from './reflection-probe-reference.mjs';
import { indirectLighting } from './specular-reference.mjs';
import { close } from './diffuse-pass.mjs';

export async function verifyProbeLighting(pixel, pass, binding, { mip, faces, settings }) {
  const device = gpu.device;
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
  const cube = device.createTexture({ format: 'rgba16float', size: [32, 32, 6], mipLevelCount: 4, usage });
  // Unit split-sum scale, zero bias isolates radiance and material math.
  const lut = device.createTexture({ format: 'rg16float', size: [1, 1], usage });
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const fill = (mipLevel, color) => {
    const size = 32 >> mipLevel;
    const data = new Float16Array(size * size * 24);
    for (let i = 0; i < data.length; i += 4) {
      const n = i / 4;
      const x = 2 * ((n % size) + 0.5) / size - 1;
      const y = 2 * (Math.floor(n / size) % size + 0.5) / size - 1;
      const face = Math.floor(n / size ** 2);
      const d = [[1, -y, -x], [-1, -y, x], [x, 1, y], [x, -1, -y], [x, -y, 1], [-x, -y, -1]][face];
      data.set([...(color ?? d.map(v => 1 + v / Math.hypot(...d))), 1], i);
    }
    device.queue.writeTexture({ texture: cube, mipLevel }, data, { bytesPerRow: 8 * size, rowsPerImage: size },
      [size, size, 6]);
  };
  try {
    device.queue.writeTexture({ texture: lut }, new Float16Array([1, 0]), {}, [1, 1]);
    const brdf = lut.createView();
    const global = { ...binding, brdf };
    const center = [10, 12, -8];
    const extent = [4, 2, 3];
    const config = { enabled: true, sizeX: 8, sizeY: 4, sizeZ: 6, fadeDistance: 1, intensity: 0.5 };
    const box = new ProbeBox(center, config);
    const probe = new ProbeLighting(await pass.prepareProbeLighting(), box, {
      brdf, uniform, specular: cube.createView({ dimension: 'cube' }),
    });
    const mirror = { metal: 1, roughness: 0, ao: 0, probe };
    fill(0);
    const blue = [0, 0, 1];
    faces(Array(6).fill([1, 1, 1]));
    mip(0, Array(6).fill(blue));
    settings(2, Math.PI / 2);
    // Offsets relative to a translated box. Camera rotation and panorama yaw
    // must never rotate the box. Orthographic rays ignore off-axis view X.
    for (const [offset, fade, x = 0, ortho = false, rotation = 0] of [
      [[0, 0, 0], 1], [[3.5, 0, 0], 1], [[-3.5, 0, 0], 0], [[4, 0, 0], 0],
      [[0, 1, 1], 50], [[0, -3, 0], 1], [[1, 0, 0], 1, 4], [[1, 0, 0], 1, 4, true],
      [[0, 0, -2], 1, 0, false, Math.PI / 2], [[0, 1, 0], 0, 0, false, Math.PI],
    ]) {
      const position = center.map((v, i) => v + offset[i]);
      const c = Math.cos(rotation), s = Math.sin(rotation);
      const translation = [position[0] - c * x + 4 * s, position[1], position[2] + s * x + 4 * c];
      const u = ortho ? 0 : x;
      const hit = projectReflection(position, [c * u + 4 * s, 0, -s * u + 4 * c], center, extent, fade);
      const w = hit?.weight ?? 0;
      const local = hit ? hit.direction.map(v => 0.5 * (1 + v) * w) : [0, 0, 0];
      box.update({ ...config, fadeDistance: fade });
      const options = { ...mirror, x, ortho, rotation, translation };
      close(await pixel(global, options), local.map((v, i) => v + 2 * blue[i] * (1 - w)), 'Projection ' + offset);
      close(await pixel(undefined, options), local, 'Local only ' + offset);
    }

    const translation = [10, 12, -4];
    settings(0);
    close(await pixel(global, { ...mirror, translation }), [0.5, 0.5, 1], 'Zero global gain');
    // Independent mip counts (4 vs 3), gains and roughness for both lobes.
    for (let level = 0; level < 4; level++) fill(level, [level, 0, 0]);
    for (let level = 0; level < 3; level++) mip(level, Array(6).fill([0, level, 0]));
    settings(2);
    box.update(config);
    for (const [roughness, coatRoughness, coverage, ao] of [[0, 1, 255, 1], [1, 0, 128, 0], [0.5, 0, 0, 0.5]]) {
      const options = { probe, translation: [13.5, 12, -4], roughness, coatRoughness, coverage, ao };
      const radiance = r => [0.75 * r, 2 * r, 0];
      const expected = indirectLighting({ base: [1, 1, 1], diffuse: [2, 2, 2], specular: radiance(roughness),
        coat: radiance(coatRoughness), lut: [1, 0], coatLut: [1, 0], coverage: coverage / 255, ao });
      close(await pixel(global, options), expected, 'Mixed roughness ' + roughness);
    }
    for (const options of [{ empty: true }, { legacy: true }, { checker: true }, { debug: true }]) {
      close(await pixel(global, { ...options, translation, probe }), await pixel(global, { ...options, translation }),
        'Preserved pass ' + JSON.stringify(options));
    }
    box.update({ ...config, enabled: false });
    close(await pixel(global, { ...mirror, translation }), await pixel(global, { ...mirror, translation, probe: null }),
      'Disabled fallback');
    let writes = 0;
    const queue = { writeBuffer() { writes++; } };
    box.update({ ...config, intensity: 3 });
    box.update({ ...config, intensity: 2 });
    box.flush(queue, uniform);
    box.update({ ...config, intensity: 2 });
    box.flush(queue, uniform);
    check(writes === 1, 'Probe edits must coalesce and settle');
  } finally {
    cube.destroy();
    lut.destroy();
    uniform.destroy();
  }
}
