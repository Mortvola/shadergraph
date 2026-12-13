import type { Mat4, Vec3 } from 'wgpu-matrix';
import { bindGroups } from '../BindGroups';
import { fitDirectionalShadowCascades, shadowCascadeCount } from '../DirectionalShadowCascades';
import type Mesh from '../Drawables/Mesh';
import type { ShadowInstanceRange } from './DeferredRenderPass';
import { gpu } from '../Gpu';
import { meshInstances } from '../shaders/meshInstances';

const resolution = 1024;
const matrixFloats = 16;
const matrixBytes = matrixFloats * Float32Array.BYTES_PER_ELEMENT;
const uniformBytes = shadowCascadeCount * matrixBytes + 2 * 16;

export type ShadowBindings = {
  buffer: GPUBuffer;
  view: GPUTextureView;
  sampler: GPUSampler;
};

function createResources(size: number) {
  const texture = gpu.device.createTexture({
    label: 'Directional shadow cascades',
    size: { width: size, height: size, depthOrArrayLayers: shadowCascadeCount },
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const buffer = gpu.device.createBuffer({
    label: 'Directional shadow sampling uniforms',
    size: uniformBytes,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const sampler = gpu.device.createSampler({
    compare: 'less-equal',
    minFilter: 'linear',
    magFilter: 'linear',
  });
  return {
    texture,
    bindings: { buffer, sampler, view: texture.createView({ dimension: '2d-array' }) },
  };
}

let disabledBindings: ShadowBindings | undefined;

export function getDisabledShadowBindings(): ShadowBindings {
  // Zero-initialized split distances disable sampling for preview renderers.
  return disabledBindings ??= createResources(1).bindings;
}

export default class DirectionalShadowPass {
  readonly bindings: ShadowBindings;

  private readonly pipeline: GPURenderPipeline;
  private readonly layers: { view: GPUTextureView; matrixBuffer: GPUBuffer; bindGroup: GPUBindGroup }[];
  private readonly samplingData = new Float32Array(uniformBytes / Float32Array.BYTES_PER_ELEMENT);

  constructor() {
    const { texture, bindings } = createResources(resolution);
    this.bindings = bindings;

    const matrixLayout = gpu.device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    });
    const module = gpu.device.createShaderModule({
      label: 'Directional shadow depth shader',
      code: /* wgsl */`
        ${meshInstances}
        @group(0) @binding(0) var<uniform> lightViewProjection: mat4x4f;

        @vertex
        fn vs(@location(0) position: vec4f, @builtin(instance_index) instance: u32) -> @builtin(position) vec4f {
          return lightViewProjection * modelMatrix[instance] * position;
        }
      `,
    });
    this.pipeline = gpu.device.createRenderPipeline({
      label: 'Directional shadow depth pipeline',
      layout: gpu.device.createPipelineLayout({ bindGroupLayouts: [matrixLayout, bindGroups.getBindGroupLayout1()] }),
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 1.5,
      },
    });

    this.layers = Array.from({ length: shadowCascadeCount }, (_, cascade) => {
      const matrixBuffer = gpu.device.createBuffer({
        size: matrixBytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      return {
        view: texture.createView({ dimension: '2d', baseArrayLayer: cascade, arrayLayerCount: 1 }),
        matrixBuffer,
        bindGroup: gpu.device.createBindGroup({
          layout: matrixLayout, entries: [{ binding: 0, resource: { buffer: matrixBuffer } }],
        }),
      };
    });
  }

  render(
    encoder: GPUCommandEncoder,
    casters: ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>,
    projection: Mat4,
    cameraToWorld: Mat4,
    directionToLight: Vec3,
    near: number,
    far: number,
  ) {
    if (far <= near || Math.hypot(directionToLight[0], directionToLight[1], directionToLight[2]) < 1e-6) {
      this.samplingData.fill(0);
      gpu.device.queue.writeBuffer(this.bindings.buffer, 0, this.samplingData);
      return;
    }

    const { matrices, ends, blendStarts } = fitDirectionalShadowCascades(
      projection, cameraToWorld, directionToLight, near, far, resolution,
    );
    this.layers.forEach(({ view, matrixBuffer, bindGroup }, cascade) => {
      const matrix = matrices[cascade] as Float32Array<ArrayBuffer>;
      this.samplingData.set(matrix, cascade * matrixFloats);
      gpu.device.queue.writeBuffer(matrixBuffer, 0, matrix);

      const pass = encoder.beginRenderPass({
        label: `Directional shadow cascade ${cascade + 1}`,
        colorAttachments: [],
        depthStencilAttachment: { view, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' },
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, bindGroup);
      for (const [mesh, ranges] of casters) {
        pass.setBindGroup(1, mesh.bindGroup);
        pass.setVertexBuffer(0, mesh.vertexBuffer);
        pass.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
        for (const { firstInstance, count } of ranges) {
          pass.drawIndexed(mesh.mesh.indexes.length, count, 0, 0, firstInstance);
        }
      }
      pass.end();
    });

    this.samplingData.set(ends, shadowCascadeCount * matrixFloats);
    this.samplingData.set(blendStarts, shadowCascadeCount * matrixFloats + 4);
    gpu.device.queue.writeBuffer(this.bindings.buffer, 0, this.samplingData);
  }
}
