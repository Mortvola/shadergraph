import { gpu } from './Gpu';
import { GeometryResource } from './Drawables/GeometryResource';
import Mesh from './Drawables/Mesh';
import { box, defaultBoxDefinition, resolveBoxDefinition } from './Drawables/Shapes/box';
import type { MeshGeometry } from '../Properties/Mesh';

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

// Use exact, round-trippable numbers in a fixed order. Validate before lookup
// so even a cache hit cannot hide an invalid segment count or dimension.
function geometryKey(geometry: Readonly<MeshGeometry>) {
  if (geometry.type !== 'box') throw new TypeError('Unsupported mesh geometry');
  const { bevelRadius, bevelSegments } = resolveBoxDefinition(geometry);
  return `box:${geometry.width}:${geometry.height}:${geometry.depth}:${bevelRadius}:${bevelSegments}`;
}

const unitCube = { type: 'box', ...defaultBoxDefinition } as const;
const unitCubeKey = geometryKey(unitCube);

// Each placement holds a lease, including while its material is loading.
// Lookup and generation happen only on acquisition, never during rendering.
class GeometryManager {
  private readonly entries = new Map<string, Entry>();

  acquireCube(independent: boolean, onInvalidate: () => void): GeometryLease {
    return this.acquire(unitCubeKey, unitCube, independent, onInvalidate);
  }

  acquireMesh(geometry: Readonly<MeshGeometry>, independent: boolean, onInvalidate: () => void): GeometryLease {
    return this.acquire(geometryKey(geometry), geometry, independent, onInvalidate);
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
    const resource = new GeometryResource(gpu.device, box(geometry));
    const entry: Entry = { key, resource, sharedUsers: 0, users: new Set() };
    this.entries.set(key, entry);
    return entry;
  }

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
