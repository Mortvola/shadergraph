import type { GeometryBuffer, GeometryData } from './Geometry';

export type TangentBuffers = Readonly<{
  vertexBuffer: GPUBuffer;
  normalBuffer: GPUBuffer;
  texcoordBuffer: GPUBuffer;
  tangentBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexFormat: GPUIndexFormat;
}>;

// One initial reference belongs to the creator. Each independent render batch
// holds a reference for as long as its instance buffers can be submitted.
export class GeometryResource {
  private references = 1;
  readonly weak = new WeakRef(this);
  tangentBuffers?: TangentBuffers;

  private tangentRequest?: Promise<TangentBuffers>;
  private tangentAllocations?: GPUBuffer[];
  readonly vertexBuffer: GPUBuffer;
  readonly normalBuffer: GPUBuffer;
  readonly texcoordBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;

  get released() { return !this.references; }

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

  // Request before drawing a tangent-consuming material. Concurrent batches share
  // one preparation, and a released resource never publishes a late upload.
  prepareTangents(): Promise<TangentBuffers> {
    if (!this.references) throw new Error('Cannot prepare released geometry');
    return this.tangentRequest ??= this.data.prepareTangents().then(({ tangents, split }) => {
      if (!this.references) throw new Error('Geometry released during tangent preparation');
      const allocated: GPUBuffer[] = [];
      const upload = (array: Float32Array | Uint16Array | Uint32Array, usage = GPUBufferUsage.VERTEX) => {
        const buffer = this.device.createBuffer({
          size: Math.ceil(array.byteLength / 4) * 4, usage, mappedAtCreation: true,
        });
        allocated.push(buffer);
        new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
        buffer.unmap();
        return buffer;
      };
      try {
        const buffers: TangentBuffers = {
          vertexBuffer: split ? upload(split.vertices) : this.vertexBuffer,
          normalBuffer: split ? upload(split.normals) : this.normalBuffer,
          texcoordBuffer: split ? upload(split.texcoords) : this.texcoordBuffer,
          tangentBuffer: upload(tangents),
          indexBuffer: split ? upload(split.indices, GPUBufferUsage.INDEX) : this.indexBuffer,
          indexFormat: split ? (split.indices instanceof Uint16Array ? 'uint16' : 'uint32') : this.data.indexFormat,
        };
        this.tangentAllocations = allocated;
        this.tangentBuffers = buffers;
        return buffers;
      } catch (error) {
        for (const buffer of allocated) buffer.destroy();
        throw error;
      }
    }).catch(error => {
      this.tangentRequest = undefined;
      throw error;
    });
  }

  retain() {
    if (!this.references) throw new Error('Cannot retain released geometry');
    this.references++;
  }

  release() {
    if (!this.references) throw new Error('Geometry already released');
    if (--this.references) return;
    for (const buffer of this.tangentAllocations ?? []) buffer.destroy();
    this.tangentBuffers = undefined;
    this.tangentAllocations = undefined;
    this.tangentRequest = undefined;
    this.vertexBuffer.destroy();
    this.normalBuffer.destroy();
    this.texcoordBuffer.destroy();
    this.indexBuffer.destroy();
  }
}
