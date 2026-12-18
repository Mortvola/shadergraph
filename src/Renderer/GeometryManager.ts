import { gpu } from './Gpu';
import { GeometryResource } from './Drawables/GeometryResource';
import Mesh from './Drawables/Mesh';
import { buildGeometry, resolveGeometry, shapes, type MeshGeometry } from './Drawables/Shapes/ShapeRegistry';

export interface GeometryLease {
  readonly batch: Mesh;
  release(): void;
}

type Entry = {
  key: string;
  resource: GeometryResource;
  shared?: Mesh;
  sharedUsers: number;
  users: Set<() => void>;
};

const unitCube = resolveGeometry(shapes.box.defaults);

// Each placement holds a lease, including while its material is loading.
// Lookup and generation happen only on acquisition, never during rendering.
class GeometryManager {
  private readonly entries = new Map<string, Entry>();

  acquireCube(independent: boolean, onInvalidate: () => void): GeometryLease {
    return this.acquire(unitCube.key, unitCube.geometry, independent, onInvalidate);
  }

  acquireMesh(geometry: Readonly<MeshGeometry>, independent: boolean, onInvalidate: () => void): GeometryLease {
    const resolved = resolveGeometry(geometry);
    return this.acquire(resolved.key, resolved.geometry, independent, onInvalidate);
  }

  private acquire(key: string, geometry: Readonly<MeshGeometry>, independent: boolean, onInvalidate: () => void) {
    const entry = this.entries.get(key) ?? this.createEntry(key, geometry);
    let batch: Mesh;
    try {
      if (independent) batch = Mesh.fromResource(entry.resource, 0);
      else {
        batch = entry.shared ??= Mesh.fromResource(entry.resource, 0);
        entry.sharedUsers++;
      }
    } catch (error) {
      this.evictIfUnused(entry);
      throw error;
    }

    const release = () => {
      if (!entry.users.delete(invalidate)) return;
      if (independent) batch.dispose();
      else if (--entry.sharedUsers === 0) {
        batch.dispose();
        entry.shared = undefined;
      }
      this.evictIfUnused(entry);
    };
    const invalidate = () => {
      release();
      onInvalidate();
    };
    entry.users.add(invalidate);
    return { batch, release };
  }

  private createEntry(key: string, geometry: Readonly<MeshGeometry>): Entry {
    const resource = new GeometryResource(gpu.device, buildGeometry(geometry));
    const entry: Entry = { key, resource, sharedUsers: 0, users: new Set() };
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
