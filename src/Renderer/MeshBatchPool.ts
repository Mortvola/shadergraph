import type { GeometryResource } from './Drawables/GeometryResource';
import Mesh, { type MeshRange } from './Drawables/Mesh';

export type MeshBatch = {
  mesh: Mesh;
  users: number;
  asset?: number;
  key?: object;
};

// One pool per index range of a live geometry resource. An asset ID only reserves storage
// during async loading. Submission always checks the resolved binding.
export default class MeshBatchPool {
  private readonly reservations = new Map<number, MeshBatch>();
  private readonly resolved = new Map<object, MeshBatch>();

  constructor(private readonly resource: GeometryResource, private readonly range: MeshRange = 'full') {}

  reserve(asset: number): MeshBatch {
    let batch = this.reservations.get(asset);
    if (!batch) {
      batch = { mesh: Mesh.fromResource(this.resource, 0, this.range), users: 0, asset };
      this.reservations.set(asset, batch);
    }
    batch.users++;
    return batch;
  }

  // Shared opaque materials use their binding identity. Ordered passes and
  // placement-local uniforms use the placement itself as a private key.
  select(batch: MeshBatch, key: object, asset: number | undefined): MeshBatch {
    if (batch.key === key) return batch;
    const existing = this.resolved.get(key);
    if (existing) {
      existing.users++;
      this.release(batch);
      return existing;
    }

    // The first shared binding can adopt its reservation. A sole user can
    // also change keys without reallocating any instance buffers.
    if ((!batch.key && asset !== undefined) || batch.users === 1) {
      this.forget(batch);
    } else {
      // Allocate before releasing so a failed split can retry next frame.
      const mesh = Mesh.fromResource(this.resource, 0, this.range);
      this.release(batch);
      batch = { mesh, users: 1 };
    }
    batch.key = key;
    this.resolved.set(key, batch);
    batch.asset = undefined;
    if (asset !== undefined && !this.reservations.has(asset)) {
      batch.asset = asset;
      this.reservations.set(asset, batch);
    }
    return batch;
  }

  private forget(batch: MeshBatch) {
    if (batch.asset !== undefined) this.reservations.delete(batch.asset);
    if (batch.key) this.resolved.delete(batch.key);
  }

  release(batch: MeshBatch) {
    if (--batch.users) return;
    this.forget(batch);
    batch.mesh.dispose();
  }
}
