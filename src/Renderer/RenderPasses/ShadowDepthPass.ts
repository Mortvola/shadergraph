import { bindGroups } from '../BindGroups';
import type Mesh from '../Drawables/Mesh';
import { gpu } from '../Gpu';
import { meshInstances } from '../shaders/meshInstances';
import type { ShadowInstanceRange } from './DeferredRenderPass';

export default class ShadowDepthPass {
  private readonly matrixLayout = gpu.device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
  });

  private readonly pipeline: GPURenderPipeline;

  constructor() {
    const module = gpu.device.createShaderModule({
      label: 'Shadow depth shader',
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
      label: 'Shadow depth pipeline',
      layout: gpu.device.createPipelineLayout({
        bindGroupLayouts: [this.matrixLayout, bindGroups.getBindGroupLayout1()],
      }),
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
  }

  createLayer(texture: GPUTexture, index: number) {
    const matrixBuffer = gpu.device.createBuffer({
      size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    return {
      view: texture.createView({ dimension: '2d', baseArrayLayer: index, arrayLayerCount: 1 }),
      matrixBuffer,
      bindGroup: gpu.device.createBindGroup({
        layout: this.matrixLayout, entries: [{ binding: 0, resource: { buffer: matrixBuffer } }],
      }),
    };
  }

  renderLayer(
    encoder: GPUCommandEncoder,
    { view, bindGroup }: ReturnType<ShadowDepthPass['createLayer']>,
    casters: ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>,
    label: string,
    timestampWrites?: GPURenderPassTimestampWrites,
  ) {
    const pass = encoder.beginRenderPass({
      label,
      timestampWrites,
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
        pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, 0, firstInstance);
      }
    }
    pass.end();
  }
}
