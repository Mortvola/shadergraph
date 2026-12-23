import type { Mat4, Vec4 } from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import type { DrawableType } from './DrawableInterface';
import type DrawableInterface from './DrawableInterface';
import { bindGroups } from '../BindGroups';
import InstanceUpload from '../InstanceUpload';
import { gpu } from '../Gpu';
import { maxInstances } from '../Constants';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import { meshInstances } from '../shaders/meshInstances';
import { makeShaderDataDefinitions, makeStructuredView } from 'webgpu-utils';

const dataDefs = makeShaderDataDefinitions(meshInstances)

class Drawable implements DrawableInterface {
  drawable = true;

  type: DrawableType;

  uuid = '';

  name = '';

  tag = '';

  id = 0;

  modelMatrices: Float32Array = new Float32Array(16 * maxInstances);

  inverseModelMatrices: Float32Array = new Float32Array(16 * maxInstances);

  instanceInfo = makeStructuredView(dataDefs.uniforms.instanceInfo);

  numInstances = 0;

  private readonly modelUpload = new InstanceUpload();
  private readonly inverseUpload = new InstanceUpload();
  private readonly infoUpload = new InstanceUpload();

  uploadInstances(queue: GPUQueue) {
    const count = this.numInstances;
    this.modelUpload.write(queue, this.modelMatrixBuffer, this.modelMatrices.buffer, count * 16);
    this.inverseUpload.write(queue, this.inverseModelMatrixBuffer, this.inverseModelMatrices.buffer, count * 16);
    this.infoUpload.write(queue, this.instanceColorBuffer, this.instanceInfo.arrayBuffer, count * 8);
  }

  modelMatrixBuffer: GPUBuffer;

  inverseModelMatrixBuffer: GPUBuffer;

  instanceColorBuffer: GPUBuffer;

  bindGroup: GPUBindGroup;

  vertexProperties: PropertyInterface[] = [];

  constructor(type: DrawableType, id: number) {
    this.type = type;
    this.id = id;

    const matrixDescriptor = {
      label: 'model Matrix',
      size: 16 * Float32Array.BYTES_PER_ELEMENT * maxInstances,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }

    try {
      this.modelMatrixBuffer = gpu.device.createBuffer(matrixDescriptor);
      this.inverseModelMatrixBuffer = gpu.device.createBuffer(matrixDescriptor);

      const descriptor = {
        label: 'instance color',
        size: this.instanceInfo.arrayBuffer.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      };

      this.instanceColorBuffer = gpu.device.createBuffer(descriptor);

      this.bindGroup = gpu.device.createBindGroup({
        label: 'bind group for instances',
        layout: bindGroups.getBindGroupLayout1(),
        entries: [
          { binding: 0, resource: { buffer: this.modelMatrixBuffer }},
          { binding: 1, resource: { buffer: this.instanceColorBuffer }},
          { binding: 2, resource: { buffer: this.inverseModelMatrixBuffer }},
        ],
      });
    } catch (error) {
      this.destroyInstanceBuffers();
      throw error;
    }
  }

  // Only overflowing drawables join the scene's cleanup set. The placement
  // continues to own its original drawable, including across frame boundaries.
  private overflow?: { owners: Set<Drawable>; batches: Drawable[]; used: number };

  protected separateBatch(): Drawable {
    throw new Error('Instance capacity exceeded for ' + this.name);
  }

  get full() { return this.numInstances >= maxInstances; }

  overflowBatch(owners: Set<Drawable>): Drawable {
    if (this.overflow?.owners !== owners) {
      this.clearOverflow();
      this.overflow = { owners, batches: [], used: 0 };
      owners.add(this);
    }
    const pool = this.overflow;
    const last = pool.batches[pool.used - 1];
    if (last && !last.full) return last;
    const batch = pool.batches[pool.used] ??= this.separateBatch();
    pool.used++;
    return batch;
  }

  finishOverflow() {
    const pool = this.overflow;
    if (!pool) return;
    if (!pool.used) return this.clearOverflow();
    while (pool.batches.length > pool.used) pool.batches.pop()!.dispose();
    pool.used = 0;
  }

  clearOverflow() {
    const pool = this.overflow;
    if (!pool) return;
    pool.owners.delete(this);
    this.overflow = undefined;
    for (const batch of pool.batches) batch.dispose();
  }

  dispose() {
    this.clearOverflow();
    this.destroyInstanceBuffers();
  }

  protected destroyInstanceBuffers() {
    // Construction may have failed after only some of the allocations.
    this.modelMatrixBuffer?.destroy();
    this.inverseModelMatrixBuffer?.destroy();
    this.instanceColorBuffer?.destroy();
  }

  render(_passEncoder: GPURenderPassEncoder): void {
    throw new Error('render not implemented')
  }

  hitTest(_origin: Vec4, _vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null {
    return null;
  }

  computeCentroid(): Vec4 {
    return vec4.create();
  }

  addInstanceInfo(transform: Mat4, inverseTransform: Mat4, color: Vec4) {
    const index = this.numInstances;
    if (index >= maxInstances) throw new RangeError('Instance batch is full');
    this.modelMatrices.set(transform, index * 16);
    this.inverseModelMatrices.set(inverseTransform, index * 16);
    const instance = this.instanceInfo.views[index];
    instance.color.set(color);
    instance.id[0] = this.id;
    this.numInstances++;
  }
}

export default Drawable;
