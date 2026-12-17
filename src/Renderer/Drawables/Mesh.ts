import type { Vec4 } from 'wgpu-matrix';
import type { GeometryBuffer, GeometryData } from './Geometry';
import Drawable from './Drawable';
import type DrawableInterface from './DrawableInterface';
import { gpu } from '../Gpu';
import { DrawableType } from './DrawableInterface';

function upload(geometry: GeometryData, key: GeometryBuffer) {
  const buffer = gpu.device.createBuffer({
    size: Math.ceil(geometry.byteLength(key) / 4) * 4,
    usage: key === 'indices' ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX,
    mappedAtCreation: true,
  });
  geometry.copyTo(key, buffer.getMappedRange());
  buffer.unmap();
  return buffer;
}

class Mesh extends Drawable {
  vertexBuffer: GPUBuffer;

  normalBuffer: GPUBuffer;

  texcoordBuffer: GPUBuffer;

  indexBuffer: GPUBuffer;

  readonly indexFormat: GPUIndexFormat;

  private constructor(readonly mesh: GeometryData, id: number, source?: Mesh) {
    super(DrawableType.Mesh, id);
    this.name = 'Mesh';
    this.indexFormat = mesh.indexFormat;
    this.vertexBuffer = source?.vertexBuffer ?? upload(mesh, 'vertices');
    this.normalBuffer = source?.normalBuffer ?? upload(mesh, 'normals');
    this.texcoordBuffer = source?.texcoordBuffer ?? upload(mesh, 'texcoords');
    this.indexBuffer = source?.indexBuffer ?? upload(mesh, 'indices');
  }

  // Different materials need distinct instance batches, even with the same geometry.
  separateBatch() {
    return new Mesh(this.mesh, this.id, this);
  }

  static async create(mesh: GeometryData, id: number): Promise<Mesh> {
    return new Mesh(mesh, id);
  }

  hitTest(origin: Vec4, vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null {
    const result = this.mesh.hitTest(origin, vector);

    if (result) {
      return { point: result.point, t: result.t, drawable: this };
    }

    return null;
  }

  render(passEncoder: GPURenderPassEncoder) {
    passEncoder.setVertexBuffer(0, this.vertexBuffer);
    passEncoder.setVertexBuffer(1, this.normalBuffer);
    passEncoder.setVertexBuffer(2, this.texcoordBuffer);
    passEncoder.setIndexBuffer(this.indexBuffer, this.indexFormat);

    passEncoder.drawIndexed(this.mesh.indexCount, this.numInstances);
  }

  computeCentroid(): Vec4 {
    return this.mesh.computeCentroid()
  }
}

export default Mesh;
