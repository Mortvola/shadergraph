import type { RenderNodeInterface } from '../Types';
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
  fixed?: { nodes: (RenderNodeInterface | undefined)[]; revisions: Float64Array };
  fixedUnion: number;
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

  private readonly movable: (ShadowCasters | undefined)[] = [];
  fixedLayers = 0;
  fixedDirty = 0;

  clear() {
    this.fixedLayers = this.fixedDirty = 0;
    this.movable.length = 0;
    this.filtered.length = 0;
    this.cachedCasters.clear();
  }

  // One compact snapshot per batch and light. Compare in caster order so
  // unrelated non-casters shifting GPU instance indices do not dirty depth.
  update(casters: ShadowCasters, views: readonly Float64Array[], reset: boolean) {
    // A moving caster can change depth without changing the submitted runs.
    let regroup = 0;
    let dirty = reset ? (1 << views.length) - 1 : 0;
    this.fixedDirty = dirty;
    this.fixedLayers = 0;
    for (const [mesh, entry] of this.cachedCasters) {
      if (!casters.has(mesh)) {
        dirty |= entry.union;
        this.fixedDirty |= entry.fixedUnion;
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
          this.fixedDirty |= entry.fixedUnion;
          regroup |= entry.union;
        }
        entry = {
          vertexBuffer: mesh.vertexBuffer, indexBuffer: mesh.indexBuffer, indexCount: mesh.mesh.indexCount,
          ranges: [], matrices: new Float32Array(count * matrixSize), masks: new Uint8Array(count), union: 0,
          fixedUnion: 0,
        };
        this.cachedCasters.set(mesh, entry);
      }
      if (shifted || replace) {
        regroup |= entry.union;
        entry.ranges = ranges.map(({ firstInstance, count }) => ({ firstInstance, count }));
      }
      const { matrices, masks } = entry;
      const current = mesh.modelMatrices;
      let slot = 0, union = 0, fixedUnion = 0;
      for (const { firstInstance, count, fixed } of ranges) {
        if (fixed && !entry.fixed) entry.fixed = { nodes: [], revisions: new Float64Array(masks.length) };
        for (let i = firstInstance; i < firstInstance + count; i++, slot++) {
          const start = i * matrixSize, offset = slot * matrixSize;
          const node = fixed?.[i - firstInstance];
          const previous = entry.fixed?.nodes[slot];
          if (node) {
            // Instance offsets can shift or be reused. A revision is only
            // comparable within one placement, including after reparenting.
            const revision = node.worldRevision;
            const snapshot = entry.fixed!;
            if (reset || previous !== node || snapshot.revisions[slot] !== revision) {
              const next = coverage(views, current, start, mesh.mesh.bounds);
              const affected = masks[slot] | next;
              this.fixedDirty |= affected;
              dirty |= affected;
              regroup |= affected;
              masks[slot] = next;
              snapshot.nodes[slot] = node;
              snapshot.revisions[slot] = revision;
            }
            fixedUnion |= masks[slot];
            union |= masks[slot];
            continue;
          }
          let j = 0;
          if (previous) {
            entry.fixed!.nodes[slot] = undefined;
            this.fixedDirty |= masks[slot];
            regroup |= masks[slot];
          } else if (!reset && !replace) {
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
      entry.fixedUnion = fixedUnion;
      this.fixedLayers |= fixedUnion;
    }
    for (let i = 0; regroup; i++, regroup >>>= 1) {
      if (regroup & 1) this.filtered[i] = this.movable[i] = undefined;
    }
    return dirty;
  }

  // Build runs only for layers being redrawn. Keep the submitted firstInstance
  // indices and never join across a non-casting gap.
  forLayer(casters: ShadowCasters, index: number, subset: 'all' | 'fixed' | 'movable' = 'all'): ShadowCasters {
    const cache = subset === 'all' ? this.filtered : subset === 'movable' ? this.movable : undefined;
    const previous = cache?.[index];
    if (previous) return previous;
    const visible = new Map<Mesh, readonly ShadowInstanceRange[]>();
    const bit = 1 << index;
    for (const mesh of casters.keys()) {
      const { masks, union, ranges, fixed, fixedUnion } = this.cachedCasters.get(mesh)!;
      if (!(union & bit) || (subset === 'fixed' && !(fixedUnion & bit))) continue;
      const split = subset !== 'all' && !!(fixedUnion & bit);
      if (masks.length === 1) {
        if (split && subset === 'movable') continue;
        visible.set(mesh, ranges);
        continue;
      }
      const runs: ShadowInstanceRange[] = [];
      let slot = 0;
      for (const range of ranges) {
        const end = slot + range.count;
        const base = range.firstInstance - slot;
        while (slot < end) {
          const included = (masks[slot] & bit) && (!split || !!fixed!.nodes[slot] === (subset === 'fixed'));
          if (included) {
            const last = runs[runs.length - 1];
            if (last && last.firstInstance + last.count === base + slot) last.count++;
            else runs.push({ firstInstance: base + slot, count: 1 });
          }
          slot++;
        }
      }
      if (runs.length) visible.set(mesh, runs);
    }
    if (cache) cache[index] = visible;
    return visible;
  }
}
