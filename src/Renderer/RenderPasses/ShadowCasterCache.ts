import type Mesh from '../Drawables/Mesh';
import type { ShadowInstanceRange } from './DeferredRenderPass';

export type ShadowCasters = ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>;

type CachedMesh = {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  matrices: Float32Array;
  masks: Uint8Array;
  ranges: readonly ShadowInstanceRange[];
  union: number;
};

type Bounds = Mesh['mesh']['bounds'];
const matrixSize = 16;

// WebGPU clip inequalities are w ± x, w ± y, z and w - z >= 0.
// Store the unnormalized inward planes and the magnitudes before subtraction
// so the guard band also covers cancellation at a distant far plane.
export function shadowPlanes(matrix: Float32Array) {
  const planes = new Float64Array(6 * 8);
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 4; j++) {
      const w = i === 4 ? 0 : matrix[j * 4 + 3];
      const v = matrix[j * 4 + (i >> 1)];
      planes[i * 8 + j] = i % 2 ? w - v : w + v;
      planes[i * 8 + j + 4] = Math.abs(w) + Math.abs(v);
    }
  }
  return planes;
}

// Test the support point of the transformed local box against each plane.
// Transforming the plane handles nonuniform scale, shear and reflections.
function intersects(planes: Float64Array, m: Float32Array, start: number, { min, max }: Bounds) {
  for (let p = 0; p < planes.length; p += 8) {
    let upper = 0, magnitude = 0;
    for (let axis = 0; axis < 4; axis++) {
      const j = start + axis * 4;
      const a = m[j], b = m[j + 1], c = m[j + 2], d = m[j + 3];
      const v = planes[p] * a + planes[p + 1] * b + planes[p + 2] * c + planes[p + 3] * d;
      const lo = axis === 3 ? 1 : min[axis], hi = axis === 3 ? 1 : max[axis];
      upper += v * (v < 0 ? lo : hi);
      magnitude += Math.max(Math.abs(lo), Math.abs(hi)) * (planes[p + 4] * Math.abs(a)
        + planes[p + 5] * Math.abs(b) + planes[p + 6] * Math.abs(c) + planes[p + 7] * Math.abs(d));
    }
    // Reject only definite separation. Keep uncertain and boundary cases.
    if (magnitude < 1e37 && upper < -1e-5 * (1 + magnitude)) return false;
  }
  return true;
}

function coverage(views: readonly Float64Array[], m: Float32Array, start: number, bounds: Bounds) {
  if (!bounds || m[start + 3] || m[start + 7] || m[start + 11] || m[start + 15] !== 1
    || bounds.min.some((v, i) => !Number.isFinite(v) || !Number.isFinite(bounds.max[i]) || v > bounds.max[i])) {
    return (1 << views.length) - 1;
  }
  let mask = 0;
  for (let i = 0; i < views.length; i++) {
    if (intersects(views[i], m, start, bounds)) mask |= 1 << i;
  }
  return mask;
}

export default class ShadowCasterCache {
  private readonly cachedCasters = new Map<Mesh, CachedMesh>();

  private readonly filtered: (ShadowCasters | undefined)[] = [];

  clear() {
    this.filtered.length = 0;
    this.cachedCasters.clear();
  }

  // One compact snapshot per batch and light. Compare in caster order so
  // unrelated non-casters shifting GPU instance indices do not dirty depth.
  update(casters: ShadowCasters, views: readonly Float64Array[], reset: boolean) {
    // A moving caster can change depth without changing the submitted runs.
    let regroup = 0;
    let dirty = reset ? (1 << views.length) - 1 : 0;
    for (const [mesh, entry] of this.cachedCasters) {
      if (!casters.has(mesh)) {
        dirty |= entry.union;
        regroup |= entry.union;
        this.cachedCasters.delete(mesh);
      }
    }
    for (const [mesh, ranges] of casters) {
      let entry = this.cachedCasters.get(mesh);
      let count = 0;
      let shifted = entry?.ranges.length !== ranges.length;
      for (let i = 0; i < ranges.length; i++) {
        const range = ranges[i];
        count += range.count;
        if (!shifted) {
          const old = entry!.ranges[i];
          shifted = range.firstInstance !== old.firstInstance || range.count !== old.count;
        }
      }
      const replace = !entry || entry.vertexBuffer !== mesh.vertexBuffer || entry.indexBuffer !== mesh.indexBuffer
        || entry.indexCount !== mesh.mesh.indexCount || entry.masks.length !== count;
      if (!entry || replace) {
        if (entry) {
          dirty |= entry.union;
          regroup |= entry.union;
        }
        entry = {
          vertexBuffer: mesh.vertexBuffer, indexBuffer: mesh.indexBuffer, indexCount: mesh.mesh.indexCount,
          ranges: [], matrices: new Float32Array(count * matrixSize), masks: new Uint8Array(count), union: 0,
        };
        this.cachedCasters.set(mesh, entry);
      }
      if (shifted || replace) {
        regroup |= entry.union;
        entry.ranges = ranges.map(range => ({ ...range }));
      }
      const { matrices, masks } = entry;
      const current = mesh.modelMatrices;
      let slot = 0, union = 0;
      for (const { firstInstance, count } of ranges) {
        for (let i = firstInstance; i < firstInstance + count; i++, slot++) {
          const start = i * matrixSize, offset = slot * matrixSize;
          let j = 0;
          if (!reset && !replace) {
            while (j < matrixSize && current[start + j] === matrices[offset + j]) j++;
          }
          if (j < matrixSize) {
            const next = coverage(views, current, start, mesh.mesh.bounds);
            dirty |= masks[slot] | next;
            regroup |= masks[slot] ^ next;
            masks[slot] = next;
            for (; j < matrixSize; j++) matrices[offset + j] = current[start + j];
          }
          union |= masks[slot];
        }
      }
      entry.union = union;
    }
    for (let i = 0; i < this.filtered.length; i++) {
      if (regroup & (1 << i)) this.filtered[i] = undefined;
    }
    return dirty;
  }

  // Build runs only for layers being redrawn. Keep the submitted firstInstance
  // indices and never join across a non-casting gap.
  forLayer(casters: ShadowCasters, index: number): ShadowCasters {
    const previous = this.filtered[index];
    if (previous) return previous;
    const visible = new Map<Mesh, readonly ShadowInstanceRange[]>();
    const bit = 1 << index;
    for (const mesh of casters.keys()) {
      const { masks, union, ranges } = this.cachedCasters.get(mesh)!;
      if (!(union & bit)) continue;
      if (masks.length === 1) {
        visible.set(mesh, ranges);
        continue;
      }
      const runs: ShadowInstanceRange[] = [];
      let slot = 0;
      for (const range of ranges) {
        const end = slot + range.count;
        const base = range.firstInstance - slot;
        while (slot < end) {
          while (slot < end && !(masks[slot] & bit)) slot++;
          const first = slot;
          while (slot < end && (masks[slot] & bit)) slot++;
          if (slot > first) runs.push({ firstInstance: base + first, count: slot - first });
        }
      }
      visible.set(mesh, runs);
    }
    this.filtered[index] = visible;
    return visible;
  }
}
