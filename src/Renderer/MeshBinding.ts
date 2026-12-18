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
  private hasError = false;
  private geometryQueued = false;
  private current?: GeometryLease;
  private pending?: GeometryLease;
  drawable?: DrawableComponent;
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
      if (!this.geometryQueued) void this.refresh();
    };
    if ('geometry' in runtime) runtime.onGeometryChange = () => this.queueGeometry();
    void this.refresh();
  }

  get loading() { return this.geometryQueued || !!this.pending; }

  private queueGeometry() {
    if (this.geometryQueued) return;
    this.geometryQueued = true;
    // An earlier material promise may already have a continuation queued.
    // Revoke its right to publish before yielding to the microtask queue.
    this.pending?.release();
    this.pending = undefined;
    queueMicrotask(() => {
      if (!this.geometryQueued) return;
      this.geometryQueued = false;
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
    const runtime = this.runtime;
    const id = runtime.materialId;
    const previous = this.pending;
    let lease: GeometryLease | undefined;
    const invalidate = () => {
      if (this.pending === lease) this.pending = undefined;
      if (this.current === lease) this.detach();
    };
    try {
      lease = 'geometry' in runtime
        ? geometryManager.acquireMesh(runtime.geometry, id, invalidate)
        : geometryManager.acquireCube(id, invalidate);
      this.pending = lease;
      previous?.release();
      const drawable = await DrawableComponent.create(lease.batch, id ?? { shaderDescriptor: litDescriptor });
      if (lease !== this.pending) return;
      drawable.geometryLease = lease;
      drawable.materialRuntime = runtime.material;
      this.prepare(drawable);
      const old = this.current;
      if (this.drawable) this.node.removeComponent(this.drawable);
      this.current = lease;
      this.pending = undefined;
      this.drawable = drawable;
      runtime.bindDrawable(drawable);
      this.node.addComponent(drawable);
      old?.release();
      this.setFailure(false);
    } catch {
      if (lease && lease !== this.pending) return;
      this.pending?.release();
      this.pending = undefined;
      this.setFailure(true);
    }
  }

  private setFailure(failed: boolean) {
    if (this.hasError === failed) return;
    this.hasError = failed;
    this.reportFailure(failed);
  }

  private detach() {
    this.geometryQueued = false;
    this.runtime.bindDrawable(undefined);
    if (this.drawable) this.node.removeComponent(this.drawable);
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
