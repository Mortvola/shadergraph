import { gpu } from './Gpu';
import { GeometryResource } from './Drawables/GeometryResource';
import type Mesh from './Drawables/Mesh';
import type { MaterialInterface } from './Types';
import MeshBatchPool, { type MeshBatch } from './MeshBatchPool';
import { buildGeometry, resolveGeometry, shapes, type MeshGeometry } from './Drawables/Shapes/ShapeRegistry';

export interface GeometryLease {
  readonly batch: Mesh;
  selectBatch(shared?: MaterialInterface): Mesh;
  release(): void;
}

type Entry = {
  key: string;
  resource: GeometryResource;
  batches: MeshBatchPool;
  users: Set<() => void>;
};

const unitCube = resolveGeometry(shapes.box.defaults);

// Each placement holds a lease, including while its material is loading.
// Lookup and generation happen only on acquisition, never during rendering.
class GeometryManager {
  private readonly entries = new Map<string, Entry>();
  private revision = 0;

  // Queued edits may temporarily own no lease to receive invalidation.
  get deviceRevision() { return this.revision; }

  acquireCube(materialId: number | undefined, onInvalidate: () => void): GeometryLease {
    return this.acquire(unitCube.key, unitCube.geometry, materialId, onInvalidate);
  }

  acquireMesh(
    geometry: Readonly<MeshGeometry>, materialId: number | undefined, onInvalidate: () => void,
  ): GeometryLease {
    const resolved = resolveGeometry(geometry);
    return this.acquire(resolved.key, resolved.geometry, materialId, onInvalidate);
  }

  private acquire(
    key: string, geometry: Readonly<MeshGeometry>, materialId: number | undefined, onInvalidate: () => void,
  ): GeometryLease {
    const entry = this.entries.get(key) ?? this.createEntry(key, geometry);
    const pool = entry.batches;
    let batch: MeshBatch;
    try {
      batch = pool.reserve(materialId ?? 0);
    } catch (error) {
      this.evictIfUnused(entry);
      throw error;
    }

    const release = () => {
      if (!entry.users.delete(invalidate)) return;
      pool.release(batch);
      this.evictIfUnused(entry);
    };
    const invalidate = () => {
      release();
      onInvalidate();
    };
    entry.users.add(invalidate);
    return {
      get batch() { return batch.mesh; },
      selectBatch(shared) {
        batch = pool.select(batch, shared ?? this, shared ? materialId ?? 0 : undefined);
        return batch.mesh;
      },
      release,
    };
  }

  private createEntry(key: string, geometry: Readonly<MeshGeometry>): Entry {
    const resource = new GeometryResource(gpu.device, buildGeometry(geometry));
    const entry: Entry = { key, resource, batches: new MeshBatchPool(resource), users: new Set() };
    this.entries.set(key, entry);
    return entry;
  }

  // Editor and runtime share only live entries. Drop the manager's reference
  // synchronously on final release. A separately owned batch may still hold
  // the resource, but later acquisitions must start with a fresh entry.
  private evictIfUnused(entry: Entry) {
    if (entry.users.size) return;
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    entry.resource.release();
  }

  invalidate(device: GPUDevice) {
    this.revision++;
    // A callback can immediately reacquire any key on the replacement device.
    // Detach every old entry before invoking the first callback.
    const stale: Entry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.resource.device !== device) continue;
      this.entries.delete(entry.key);
      stale.push(entry);
    }
    for (const entry of stale) {
      for (const invalidate of entry.users) invalidate();
    }
  }
}

export const geometryManager = new GeometryManager();
gpu.onDeviceInvalidated(device => geometryManager.invalidate(device));
