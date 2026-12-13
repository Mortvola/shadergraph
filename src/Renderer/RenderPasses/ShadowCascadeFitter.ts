import { mat4, vec3, type Mat4, type Vec3 } from 'wgpu-matrix';
import { shadowCascadeCount } from '../DirectionalShadowCascades';
import { gpu } from '../Gpu';
import { directionalShadowFit, shadowDepthTileSize } from '../shaders/directionalShadowFit';

const matrixFloats = 16;
export const shadowMatrixBytes = matrixFloats * Float32Array.BYTES_PER_ELEMENT;
export const shadowUniformBytes = shadowCascadeCount * shadowMatrixBytes + 2 * 16;

export default class ShadowCascadeFitter {
  private readonly parameters = new Float32Array(3 * matrixFloats + 4);
  private readonly parameterBuffer = gpu.device.createBuffer({
    label: 'Shadow cascade fitting parameters',
    size: this.parameters.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  private readonly visibleDepth = gpu.device.createBuffer({
    label: 'Visible shadow receiver depth bounds',
    size: 8,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  readonly output = gpu.device.createBuffer({
    label: 'Fitted shadow cascades',
    size: shadowUniformBytes + 16,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });

  private readonly reducePipeline: GPUComputePipeline;
  private readonly fitPipeline: GPUComputePipeline;
  private readonly fitGroup: GPUBindGroup;
  private reduction?: { view: GPUTextureView; group: GPUBindGroup };

  constructor() {
    const module = gpu.device.createShaderModule({ label: 'Shadow cascade fitting', code: directionalShadowFit });
    this.reducePipeline = gpu.device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint: 'reduceVisibleDepth' },
    });
    this.fitPipeline = gpu.device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint: 'fitCascades' },
    });
    this.fitGroup = gpu.device.createBindGroup({
      layout: this.fitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.parameterBuffer } },
        { binding: 1, resource: { buffer: this.visibleDepth } },
        { binding: 3, resource: { buffer: this.output } },
      ],
    });
  }

  fit(
    encoder: GPUCommandEncoder,
    projection: Mat4,
    cameraToWorld: Mat4,
    directionToLight: Vec3,
    near: number,
    far: number,
    resolution: number,
    receivers?: { view: GPUTextureView; width: number; height: number },
  ) {
    const direction = vec3.normalize(directionToLight);
    const up = Math.abs(direction[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const lightView = mat4.lookAt(direction, [0, 0, 0], up);
    this.parameters.set(mat4.inverse(projection), 0);
    this.parameters.set(mat4.multiply(lightView, cameraToWorld), matrixFloats);
    this.parameters.set(lightView, 2 * matrixFloats);
    this.parameters.set([near, far, resolution, receivers ? 1 : 0], 3 * matrixFloats);
    gpu.device.queue.writeBuffer(this.parameterBuffer, 0, this.parameters);

    if (receivers) {
      if (this.reduction?.view !== receivers.view) {
        this.reduction = {
          view: receivers.view,
          group: gpu.device.createBindGroup({
            layout: this.reducePipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: this.parameterBuffer } },
              { binding: 1, resource: { buffer: this.visibleDepth } },
              { binding: 2, resource: receivers.view },
            ],
          }),
        };
      }

      encoder.clearBuffer(this.visibleDepth);
      const reduction = encoder.beginComputePass({ label: 'Reduce visible receiver depths' });
      reduction.setPipeline(this.reducePipeline);
      reduction.setBindGroup(0, this.reduction.group);
      reduction.dispatchWorkgroups(
        Math.ceil(receivers.width / shadowDepthTileSize),
        Math.ceil(receivers.height / shadowDepthTileSize),
      );
      reduction.end();
    }

    const fit = encoder.beginComputePass({ label: 'Fit directional shadow cascades' });
    fit.setPipeline(this.fitPipeline);
    fit.setBindGroup(0, this.fitGroup);
    fit.dispatchWorkgroups(1);
    fit.end();
  }
}
