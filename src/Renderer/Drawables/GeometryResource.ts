import type { GeometryBuffer, GeometryData } from './Geometry';

// One initial reference belongs to the creator. Each independent render batch
// holds a reference for as long as its instance buffers can be submitted.
export class GeometryResource {
  private references = 1;
  readonly vertexBuffer: GPUBuffer;
  readonly normalBuffer: GPUBuffer;
  readonly texcoordBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;

  constructor(readonly device: GPUDevice, readonly data: GeometryData) {
    const allocated: GPUBuffer[] = [];
    function upload(key: GeometryBuffer) {
      const buffer = device.createBuffer({
        size: Math.ceil(data.byteLength(key) / 4) * 4,
        usage: key === 'indices' ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX,
        mappedAtCreation: true,
      });
      allocated.push(buffer);
      data.copyTo(key, buffer.getMappedRange());
      buffer.unmap();
      return buffer;
    }
    try {
      this.vertexBuffer = upload('vertices');
      this.normalBuffer = upload('normals');
      this.texcoordBuffer = upload('texcoords');
      this.indexBuffer = upload('indices');
    } catch (error) {
      for (const buffer of allocated) buffer.destroy();
      throw error;
    }
  }

  retain() {
    if (!this.references) throw new Error('Cannot retain released geometry');
    this.references++;
  }

  release() {
    if (!this.references) throw new Error('Geometry already released');
    if (--this.references) return;
    this.vertexBuffer.destroy();
    this.normalBuffer.destroy();
    this.texcoordBuffer.destroy();
    this.indexBuffer.destroy();
  }
}
