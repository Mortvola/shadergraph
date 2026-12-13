import type Mesh from '../Drawables/Mesh';
import type { ShadowInstanceRange } from './DeferredRenderPass';

export type ShadowCasters = ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>;

type CachedMesh = {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  matrices: Float32Array;
};

const matrixSize = 16;

export default class ShadowCasterCache {
  private readonly cachedCasters = new Map<Mesh, CachedMesh>();

  clear() {
    this.cachedCasters.clear();
  }

  matches(casters: ShadowCasters) {
    if (this.cachedCasters.size !== casters.size) return false;

    for (const [mesh, ranges] of casters) {
      const entry = this.cachedCasters.get(mesh);
      if (!entry || entry.vertexBuffer !== mesh.vertexBuffer || entry.indexBuffer !== mesh.indexBuffer
        || entry.indexCount !== mesh.mesh.indexes.length) {
        return false;
      }

      let offset = 0;
      for (const { firstInstance, count } of ranges) {
        const start = firstInstance * matrixSize;
        const end = start + count * matrixSize;
        for (let i = start; i < end; i++) {
          if (mesh.modelMatrices[i] !== entry.matrices[offset++]) {
            return false;
          }
        }
      }
      if (offset !== entry.matrices.length) {
        return false;
      }
    }
    return true;
  }

  remember(casters: ShadowCasters) {
    this.clear();

    for (const [mesh, ranges] of casters) {
      const matrices = new Float32Array(ranges.reduce((size, range) => size + range.count * matrixSize, 0));
      let offset = 0;
      for (const { firstInstance, count } of ranges) {
        const start = firstInstance * matrixSize;
        const length = count * matrixSize;
        matrices.set(mesh.modelMatrices.subarray(start, start + length), offset);
        offset += length;
      }
      this.cachedCasters.set(mesh, {
        vertexBuffer: mesh.vertexBuffer,
        indexBuffer: mesh.indexBuffer,
        indexCount: mesh.mesh.indexes.length,
        matrices,
      });
    }
  }
}
