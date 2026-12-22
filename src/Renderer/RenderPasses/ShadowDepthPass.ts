import { bindGroups } from '../BindGroups';
import type { default as ShadowCasterCache, ShadowCasters } from './ShadowCasterCache';
import { gpu } from '../Gpu';
import { meshInstances } from '../shaders/meshInstances';

type Layer = ReturnType<ShadowDepthPass['createLayer']>;

export default class ShadowDepthPass {
  private cachedBytes = 0;
  private readonly cacheBudget = 16 * 1024 * 1024;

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
      texture, index,
      fixed: undefined as { texture: GPUTexture; view: GPUTextureView } | undefined,
      view: texture.createView({ dimension: '2d', baseArrayLayer: index, arrayLayerCount: 1 }),
      matrixBuffer,
      bindGroup: gpu.device.createBindGroup({
        layout: this.matrixLayout, entries: [{ binding: 0, resource: { buffer: matrixBuffer } }],
      }),
    };
  }

  releaseFixed(layer: Layer) {
    if (!layer.fixed) return;
    const { texture } = layer.fixed;
    this.cachedBytes -= texture.width * texture.height * 4;
    texture.destroy();
    layer.fixed = undefined;
  }

  // Populate lazily on the first movable update with stable static coverage.
  // Cold frames, changed projections and static edits only need the ordinary pass.
  renderLocal(
    encoder: GPUCommandEncoder, layer: Layer, cache: ShadowCasterCache,
    casters: ShadowCasters, label: string,
    timestamps?: GPURenderPassTimestampWrites,
  ) {
    const { index, texture } = layer;
    const bit = 1 << index;
    if ((cache.fixedDirty & bit) || !(cache.fixedLayers & bit)) {
      this.releaseFixed(layer);
    } else if (!layer.fixed && this.cachedBytes + texture.width * texture.height * 4 <= this.cacheBudget
      && (texture.usage & GPUTextureUsage.COPY_DST)) {
      const { width, height } = texture;
      const depth = gpu.device.createTexture({
        label: 'Static ' + label, size: [width, height], format: 'depth32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      layer.fixed = { texture: depth, view: depth.createView() };
      this.cachedBytes += width * height * 4;
      this.renderLayer(encoder, layer, cache.forLayer(casters, index, 'fixed'), 'Static ' + label,
        undefined, 'fixed');
    }
    if (!layer.fixed) {
      this.renderLayer(encoder, layer, cache.forLayer(casters, index), label, timestamps);
      return;
    }
    this.restoreFixed(encoder, layer);
    this.renderLayer(encoder, layer, cache.forLayer(casters, index, 'movable'), label, timestamps, 'load');
  }

  restoreFixed(encoder: GPUCommandEncoder, { fixed, texture, index }: Layer) {
    encoder.copyTextureToTexture({ texture: fixed!.texture },
      { texture, origin: [0, 0, index] }, [texture.width, texture.height, 1]);
  }

  renderLayer(
    encoder: GPUCommandEncoder,
    { view, bindGroup, fixed }: Layer,
    casters: ShadowCasters,
    label: string,
    timestampWrites?: GPURenderPassTimestampWrites,
    mode?: 'fixed' | 'load',
  ) {
    const pass = encoder.beginRenderPass({
      label,
      timestampWrites,
      colorAttachments: [],
      depthStencilAttachment: {
        view: mode === 'fixed' ? fixed!.view : view, depthLoadOp: mode === 'load' ? 'load' : 'clear',
        depthClearValue: 1, depthStoreOp: 'store',
      },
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
