import type CubeRuntime from './CubeRuntime';
import type MeshRuntime from './MeshRuntime';
import type RenderNode from './Drawables/SceneNodes/RenderNode';
import type { GeometryData } from './Drawables/Geometry';
import DrawableComponent from './Drawables/DrawableComponent';
import { geometryManager, type GeometryLease } from './GeometryManager';
import { materialManager } from './Materials/MaterialManager';
import { litDescriptor } from './shaders/descriptors/LitDescriptor';

// One binding owns the presented lease and at most one replacement. Material
// preparation may finish out of order, so only the pending lease can publish.
export default class MeshBinding {
  onCaptureChange?: () => void;
  private hasError = false;
  private deviceRevision = geometryManager.deviceRevision;
  private queued?: 'microtask' | 'waiting';
  // One slow material must not block switching to another. Bound the number
  // of outstanding continuations even when the underlying load is shared.
  private firstMaterial?: number | string;
  private secondMaterial?: number | string;
  private current?: GeometryLease;
  private pending?: GeometryLease;
  drawable?: DrawableComponent;
  edgeDrawable?: DrawableComponent;
  private bounds?: { revision: number; local?: GeometryData['bounds']; min: number[]; max: number[] };

  constructor(
    private readonly node: RenderNode,
    readonly runtime: CubeRuntime | MeshRuntime,
    private readonly materialChanged: () => void,
    private readonly prepare: (drawable: DrawableComponent) => void,
    private readonly reportFailure: (failed: boolean) => void,
  ) {
    runtime.material.resolve = () => materialManager.resolveParameters(runtime.materialId, runtime.material);
    runtime.onMaterialChange = () => {
      this.materialChanged();
      this.syncDevice();
      if (this.queued !== 'microtask') void this.refresh();
    };
    if ('geometry' in runtime) runtime.onGeometryChange = () => this.queueGeometry();
    void this.refresh();
  }

  get loading() {
    return this.deviceRevision === geometryManager.deviceRevision && (!!this.queued || !!this.pending);
  }

  // Leases invalidate synchronously, but a waiting edit can have no lease.
  // Retire its preparation slots before accepting work on a new device.
  private syncDevice() {
    if (this.deviceRevision === geometryManager.deviceRevision) return;
    this.deviceRevision = geometryManager.deviceRevision;
    this.queued = undefined;
    this.firstMaterial = undefined;
    this.secondMaterial = undefined;
  }

  private queueGeometry() {
    this.syncDevice();
    if (this.queued === 'microtask') return;
    const revision = this.deviceRevision;
    this.queued = 'microtask';
    this.onCaptureChange?.();
    // An earlier material promise may already have a continuation queued.
    // Revoke its right to publish before yielding to the microtask queue.
    this.pending?.release();
    this.pending = undefined;
    queueMicrotask(() => {
      this.syncDevice();
      if (revision !== this.deviceRevision || this.queued !== 'microtask') return;
      // Read both geometry and material from the latest runtime state.
      void this.refresh();
    });
  }

  // Project local bounds through the world basis, including negative scale and
  // shear. Keep the displayed bounds until the new drawable is ready.
  get worldBounds() {
    const local = (this.current ?? this.pending)?.batch.mesh.bounds;
    if (!local) return;
    const bounds = this.bounds ??= { revision: -1, min: [0, 0, 0], max: [0, 0, 0] };
    const revision = this.node.worldRevision;
    if (bounds.revision !== revision || bounds.local !== local) {
      const m = this.node.transform;
      for (let i = 0; i < 3; i++) {
        let min = m[i + 12], max = min;
        for (let j = 0; j < 3; j++) {
          const a = m[i + 4 * j] * local.min[j], b = m[i + 4 * j] * local.max[j];
          min += Math.min(a, b);
          max += Math.max(a, b);
        }
        bounds.min[i] = min;
        bounds.max[i] = max;
      }
      bounds.revision = revision;
      bounds.local = local;
    }
    return bounds;
  }

  private async refresh() {
    const revision = this.deviceRevision;
    const runtime = this.runtime;
    const edgeId = 'geometry' in runtime ? runtime.edgeMaterialId : undefined;
    const edgeOnly = 'edgeOnly' in runtime && runtime.edgeOnly;
    const id = edgeOnly ? edgeId : runtime.materialId;
    const key = edgeId && !edgeOnly ? (id ?? 0) + ':' + edgeId : id ?? 0;
    const busy = this.firstMaterial === key || this.secondMaterial === key ||
      (this.firstMaterial !== undefined && this.secondMaterial !== undefined);
    // Keep the initial reservation across a material swap if there is no
    // displayed lease to keep its geometry alive. Otherwise drop stale buffers
    // before allocating the next replacement.
    if (busy || this.current) {
      this.pending?.release();
      this.pending = undefined;
    }
    if (busy) {
      this.queued = 'waiting';
      return;
    }
    this.queued = undefined;
    if (this.firstMaterial === undefined) this.firstMaterial = key;
    else this.secondMaterial = key;
    const previous = this.pending;
    let lease: GeometryLease | undefined;
    const invalidate = () => {
      if (this.pending === lease) this.pending = undefined;
      if (this.current === lease) this.detach();
    };
    try {
      lease = 'geometry' in runtime
        ? geometryManager.acquireMesh(runtime.geometry, id, invalidate, edgeOnly ? undefined : edgeId)
        : geometryManager.acquireCube(id, invalidate);
      this.pending = lease;
      this.onCaptureChange?.();
      previous?.release();
      const main = DrawableComponent.create(lease.batch, id ?? { shaderDescriptor: litDescriptor });
      const [drawable, edge] = lease.edge
        ? await Promise.all([main, DrawableComponent.create(lease.edge.batch, edgeId)])
        : [await main, undefined];
      if (lease !== this.pending) return;
      drawable.geometryLease = lease;
      if (edge) edge.geometryLease = lease.edge;
      if (!edgeOnly) drawable.materialRuntime = runtime.material;
      this.prepare(drawable);
      const old = this.current;
      if (this.drawable) this.node.removeComponent(this.drawable);
      if (this.edgeDrawable) this.node.removeComponent(this.edgeDrawable);
      this.current = lease;
      this.pending = undefined;
      this.drawable = drawable;
      this.edgeDrawable = edge;
      runtime.bindDrawable(drawable, edge);
      this.node.addComponent(drawable);
      if (edge) this.node.addComponent(edge);
      old?.release();
      this.setFailure(false);
    } catch {
      if (lease && lease !== this.pending) return;
      this.pending?.release();
      this.pending = undefined;
      this.setFailure(true);
    } finally {
      this.onCaptureChange?.();
      // A late result must not release a matching slot on a replacement device.
      this.syncDevice();
      if (revision === this.deviceRevision) {
        if (this.firstMaterial === key) this.firstMaterial = undefined;
        else this.secondMaterial = undefined;
        if (this.queued === 'waiting') void this.refresh();
      }
    }
  }

  private setFailure(failed: boolean) {
    if (this.hasError === failed) return;
    this.hasError = failed;
    this.reportFailure(failed);
  }

  private detach() {
    this.queued = undefined;
    this.runtime.bindDrawable(undefined);
    if (this.drawable) this.node.removeComponent(this.drawable);
    if (this.edgeDrawable) this.node.removeComponent(this.edgeDrawable);
    this.edgeDrawable = undefined;
    this.drawable = undefined;
    this.current?.release();
    this.current = undefined;
    this.bounds = undefined;
  }

  dispose() {
    const runtime = this.runtime;
    runtime.onMaterialChange = undefined;
    if ('geometry' in runtime) runtime.onGeometryChange = undefined;
    runtime.material.resolve = undefined;
    runtime.material.clear();
    this.pending?.release();
    this.pending = undefined;
    this.detach();
    this.setFailure(false);
  }
}
