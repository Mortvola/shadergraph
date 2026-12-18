import type { Vec4 } from 'wgpu-matrix';
import type { GeometryData } from './Geometry';
import { GeometryResource } from './GeometryResource';
import Drawable from './Drawable';
import type DrawableInterface from './DrawableInterface';
import { gpu } from '../Gpu';
import { DrawableType } from './DrawableInterface';

class Mesh extends Drawable {
  readonly mesh: GeometryData;
  readonly vertexBuffer: GPUBuffer;
  readonly normalBuffer: GPUBuffer;
  readonly texcoordBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;
  readonly indexFormat: GPUIndexFormat;
  private disposed = false;

  private constructor(private readonly resource: GeometryResource, id: number) {
    super(DrawableType.Mesh, id);
    this.name = 'Mesh';
    this.mesh = resource.data;
    this.indexFormat = this.mesh.indexFormat;
    this.vertexBuffer = resource.vertexBuffer;
    this.normalBuffer = resource.normalBuffer;
    this.texcoordBuffer = resource.texcoordBuffer;
    this.indexBuffer = resource.indexBuffer;
  }

  static fromResource(resource: GeometryResource, id: number) {
    if (resource.device !== gpu.device) throw new Error('Geometry belongs to a different GPU device');
    resource.retain();
    try {
      return new Mesh(resource, id);
    } catch (error) {
      resource.release();
      throw error;
    }
  }

  separateBatch() {
    if (this.disposed) throw new Error('Cannot copy a disposed mesh batch');
    return Mesh.fromResource(this.resource, this.id);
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
    this.destroyInstanceBuffers();
    this.resource.release();
  }

  hitTest(origin: Vec4, vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null {
    const result = this.mesh.hitTest(origin, vector);

    if (result) {
      return { point: result.point, t: result.t, drawable: this };
    }

    return null;
  }

  render(passEncoder: GPURenderPassEncoder, firstInstance = 0, count = this.numInstances) {
    passEncoder.setVertexBuffer(0, this.vertexBuffer);
    passEncoder.setVertexBuffer(1, this.normalBuffer);
    passEncoder.setVertexBuffer(2, this.texcoordBuffer);
    passEncoder.setIndexBuffer(this.indexBuffer, this.indexFormat);

    passEncoder.drawIndexed(this.mesh.indexCount, count, 0, 0, firstInstance);
  }

  computeCentroid(): Vec4 {
    return this.mesh.computeCentroid()
  }
}

export default Mesh;
