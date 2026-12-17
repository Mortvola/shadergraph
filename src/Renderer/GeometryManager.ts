import { gpu } from './Gpu';
import { GeometryResource } from './Drawables/GeometryResource';
import Mesh from './Drawables/Mesh';
import { cube } from './Drawables/Shapes/cube';

export interface GeometryLease {
  readonly batch: Mesh;
  release(): void;
}

type Entry = {
  resource: GeometryResource;
  shared?: Mesh;
  sharedUsers: number;
  users: Set<() => void>;
};

// The only effective definition today is a unit cube. Each placement owns
// one lease, including while its material is loading. No render-time lookup.
class GeometryManager {
  private unitCube?: Entry;

  acquireCube(independent: boolean, onInvalidate: () => void): GeometryLease {
    const entry: Entry = this.unitCube ??= {
      resource: new GeometryResource(gpu.device, cube()),
      sharedUsers: 0,
      users: new Set(),
    };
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

  private evictIfUnused(entry: Entry) {
    if (entry.users.size) return;
    if (this.unitCube === entry) this.unitCube = undefined;
    entry.resource.release();
  }

  invalidate(device: GPUDevice) {
    const entry = this.unitCube;
    if (entry?.resource.device !== device) return;
    this.unitCube = undefined;
    for (const invalidate of entry.users) invalidate();
  }
}

export const geometryManager = new GeometryManager();
gpu.onDeviceInvalidated(device => geometryManager.invalidate(device));
