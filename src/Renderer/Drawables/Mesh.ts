import type { MaterialInterface, RenderPassInterface } from '../Types';
import type DrawableComponent from './DrawableComponent';
import { maxInstances } from '../Constants';
import type { Mat4, Vec4 } from 'wgpu-matrix';
import type { GeometryData } from './Geometry';
import { GeometryResource } from './GeometryResource';
import Drawable from './Drawable';
import type DrawableInterface from './DrawableInterface';
import { gpu } from '../Gpu';
import { DrawableType } from './DrawableInterface';

// Sign of the world transform's linear determinant, including all ancestors.
export function reflected(m: Mat4, i = 0) {
  const a = i * 16;
  return m[a] * (m[a + 5] * m[a + 10] - m[a + 6] * m[a + 9])
    - m[a + 4] * (m[a + 1] * m[a + 10] - m[a + 2] * m[a + 9])
    + m[a + 8] * (m[a + 1] * m[a + 6] - m[a + 2] * m[a + 5]) < 0;
}

export type MeshRange = 'full' | 'caps' | 'edge';

class Mesh extends Drawable {
  readonly firstIndex: number;
  readonly indexCount: number;
  // Undefined keeps order-sensitive and unmanaged batches on the run scanner.
  firstMirrored?: boolean;
  windingSplit = 0;
  private pendingCount = 0;
  private pending?: (DrawableComponent | undefined)[];
  private pendingPass?: RenderPassInterface;
  private pendingMaterial?: MaterialInterface;

  override get full() { return this.numInstances + this.pendingCount >= maxInstances; }

  beginInstances(component: DrawableComponent, material: MaterialInterface, transform: Mat4) {
    const { settings, mirroredPipeline } = material.pipeline;
    const slot = component.materialRuntime?.slot;
    const group = component.geometryLease && !component.emitter && (slot === 'Mesh' || slot === 'Cube') &&
      mirroredPipeline && !material.decal && !settings.transparent && settings.depthWriteEnabled !== false;
    this.firstMirrored = group ? reflected(transform) : undefined;
    this.windingSplit = 0;
  }

  // Only the opposite winding waits. Each component still owns a slot in
  // this batch, even though its final offset depends on later placements.
  deferInstance(component: DrawableComponent, pass: RenderPassInterface, material: MaterialInterface) {
    if (!this.pendingCount) {
      this.pendingPass = pass;
      this.pendingMaterial = material;
    }
    (this.pending ??= [])[this.pendingCount++] = component;
    return this.pendingCount === 1;
  }

  flushInstances() {
    this.windingSplit = this.numInstances;
    for (let i = 0; i < this.pendingCount; i++) {
      const component = this.pending![i]!;
      const node = component.renderNode!;
      component.instanceIndex = this.numInstances;
      this.addInstanceInfo(node.transform, node.inverseTransform, component.color);
      this.pendingPass!.addDrawable(component, this, this.pendingMaterial!);
    }
  }

  clearPending() {
    // Retain capacity without retaining scene nodes after a frame or failure.
    this.pending!.fill(undefined, 0, this.pendingCount);
    this.pendingCount = 0;
    this.pendingPass = undefined;
    this.pendingMaterial = undefined;
  }

  readonly mesh: GeometryData;
  readonly vertexBuffer: GPUBuffer;
  readonly normalBuffer: GPUBuffer;
  readonly texcoordBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;
  readonly indexFormat: GPUIndexFormat;
  private disposed = false;

  private constructor(readonly resource: GeometryResource, id: number, readonly range: MeshRange) {
    super(DrawableType.Mesh, id);
    this.name = 'Mesh';
    this.mesh = resource.data;
    this.firstIndex = range === 'caps' ? this.mesh.edgeIndexCount : 0;
    this.indexCount = range === 'edge' ? this.mesh.edgeIndexCount : this.mesh.indexCount - this.firstIndex;
    if (!this.indexCount) throw new RangeError('Empty Mesh index range');
    this.indexFormat = this.mesh.indexFormat;
    this.vertexBuffer = resource.vertexBuffer;
    this.normalBuffer = resource.normalBuffer;
    this.texcoordBuffer = resource.texcoordBuffer;
    this.indexBuffer = resource.indexBuffer;
  }

  static fromResource(resource: GeometryResource, id: number, range: MeshRange = 'full') {
    if (resource.device !== gpu.device) throw new Error('Geometry belongs to a different GPU device');
    resource.retain();
    try {
      return new Mesh(resource, id, range);
    } catch (error) {
      resource.release();
      throw error;
    }
  }

  prepareTangents() {
    if (this.disposed) throw new Error('Cannot prepare a disposed mesh batch');
    return this.resource.prepareTangents();
  }

  separateBatch() {
    if (this.disposed) throw new Error('Cannot copy a disposed mesh batch');
    return Mesh.fromResource(this.resource, this.id, this.range);
  }

  static async create(mesh: GeometryData, id: number): Promise<Mesh> {
    const resource = new GeometryResource(gpu.device, mesh);
    try {
      return Mesh.fromResource(resource, id);
    } finally {
      resource.release();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    super.dispose();
    this.resource.release();
  }

  hitTest(origin: Vec4, vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null {
    // Reject local-space misses before allocating triangle scratch vectors.
    // Pad the slabs for float32 roundoff at grazing edges and distant origins.
    const { min, max } = this.mesh.bounds;
    let near = 0, far = Infinity;
    for (let i = 0; i < 3; i++) {
      const o = origin[i], d = vector[i];
      const pad = 1e-6 * Math.max(1, Math.abs(o), Math.abs(min[i]), Math.abs(max[i]));
      const low = min[i] - pad - o, high = max[i] + pad - o;
      if (d === 0) {
        if (low > 0 || high < 0) return null;
      } else {
        near = Math.max(near, (d > 0 ? low : high) / d);
        far = Math.min(far, (d > 0 ? high : low) / d);
        if (near > far) return null;
      }
    }
    const result = this.mesh.hitTest(origin, vector, this.firstIndex, this.indexCount);

    if (result) {
      return { point: result.point, t: result.t, drawable: this };
    }

    return null;
  }

  render(passEncoder: GPURenderPassEncoder, firstInstance = 0, count = this.numInstances, tangents = false) {
    const mapped = tangents ? this.resource.tangentBuffers : undefined;
    if (tangents && !mapped) throw new Error('Normal mapping requires prepared geometry');
    const streams = mapped ?? this;
    passEncoder.setVertexBuffer(0, streams.vertexBuffer);
    passEncoder.setVertexBuffer(1, streams.normalBuffer);
    passEncoder.setVertexBuffer(2, streams.texcoordBuffer);
    if (mapped) passEncoder.setVertexBuffer(3, mapped.tangentBuffer);
    passEncoder.setIndexBuffer(streams.indexBuffer, streams.indexFormat);

    passEncoder.drawIndexed(this.indexCount, count, this.firstIndex, 0, firstInstance);
  }

  computeCentroid(): Vec4 {
    return this.mesh.computeCentroid()
  }
}

export default Mesh;
