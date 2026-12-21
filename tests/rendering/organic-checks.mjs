/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode */
import { mat4 } from 'wgpu-matrix';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import ShadowDepthPass from '../../src/Renderer/RenderPasses/ShadowDepthPass';
import { subjects, methods, organicMesh, baseBytes } from './organic.mjs';

const size = 512;
const angles = [0, 45, 90];

export async function verifyOrganic(check, device) {
  const pass = new ShadowDepthPass();
  const texture = device.createTexture({ size: [size, size], format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const layer = pass.createLayer(texture, 0);
  const buffer = device.createBuffer({ size: size * size * 4,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  async function capture(batch, scale, degrees, count = 1) {
    const angle = degrees * Math.PI / 180;
    const matrix = mat4.rotationX(angle);
    mat4.scale(matrix, [scale, scale, scale], matrix);
    for (const i of [2, 6, 10]) matrix[i] *= 0.5;
    matrix[14] = 0.5;
    device.queue.writeBuffer(layer.matrixBuffer, 0, matrix);
    const encoder = device.createCommandEncoder();
    pass.renderLayer(encoder, layer, new Map([[batch, [{ firstInstance: 0, count }]]]), 'Organic shadow');
    encoder.copyTextureToBuffer({ texture, aspect: 'depth-only' }, { buffer, bytesPerRow: size * 4 }, [size, size]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    try {
      const depth = new Float32Array(buffer.getMappedRange());
      const mask = Uint8Array.from(depth, z => z < 1);
      check(mask.some(Boolean) && !mask[0], 'Missing organic depth coverage');
      return mask;
    } finally {
      buffer.unmap();
    }
  }

  // One shared leaf mesh, twelve model matrices and one shadow draw.
  async function checkFoliage(batch, scale) {
    const matrices = new Float32Array(16 * 12);
    for (let i = 0; i < 12; i++) {
      const transform = mat4.identity();
      transform[12] = (i % 4 - 1.5) * 0.5 / scale;
      transform[13] = (Math.floor(i / 4) - 1) * 0.625 / scale;
      mat4.scale(transform, [0.22, 0.22, 0.22], transform);
      matrices.set(transform, i * 16);
    }
    device.queue.writeBuffer(batch.modelMatrixBuffer, 0, matrices);
    const mask = await capture(batch, scale, 0, 12);
    for (let i = 0; i < 12; i++) {
      const x = 64 + (i % 4) * 128, y = 416 - Math.floor(i / 4) * 160;
      check(mask[y * size + x], 'Missing instanced leaf shadow ' + i);
    }
  }

  const results = [];
  try {
    for (const subject of subjects) {
      const target = [], indexed = [];
      let scale;
      for (const method of ['Reference', 'Indexed', ...methods]) {
        const data = await organicMesh(subject, method);
        scale ??= 0.94 / data.bounds.max[0];
        const batch = await Mesh.create(data, 0);
        try {
          device.queue.writeBuffer(batch.modelMatrixBuffer, 0, mat4.identity());
          check(batch.hitTest([0, 0, 1, 1], [0, 0, -1, 0]) &&
            !batch.hitTest([0, 0.4, 1, 1], [0, 0, -1, 0]), subject + ' picking ' + method);
          const scores = [];
          for (const [index, angle] of angles.entries()) {
            const mask = await capture(batch, scale, angle);
            if (method === 'Reference') {
              target.push(mask);
              continue;
            }
            if (method === 'Indexed') indexed.push(mask);
            if (method === 'FBX') {
              let differences = 0;
              for (let i = 0; i < mask.length; i++) differences += mask[i] ^ indexed[index][i];
              check(differences <= 4, subject + ' changed after import by ' + differences + ' pixels');
            }
            let overlap = 0, union = 0;
            for (let i = 0; i < mask.length; i++) {
              overlap += mask[i] & target[index][i];
              union += mask[i] | target[index][i];
            }
            scores.push(100 * overlap / union);
          }
          if (!scores.length) continue;
          const mean = scores.reduce((sum, v) => sum + v, 0) / scores.length;
          if (subject === 'Leaf') await checkFoliage(batch, scale);
          const minimum = { Subdivision: 81, Deformation: 94, Indexed: 98, FBX: 98 };
          check(mean > minimum[method], 'Silhouette mismatch ' + subject + ' ' + method + ' ' + scores);
          results.push([subject, method, data.vertexCount, data.indexCount / 3, baseBytes(data),
            ...scores.map(v => v.toFixed(2)), mean.toFixed(2)].join(' '));
        } finally {
          batch.dispose();
        }
      }
    }
    return results;
  } finally {
    texture.destroy();
    layer.matrixBuffer.destroy();
    buffer.destroy();
  }
}
