import { bindGroups } from '../BindGroups';
import { gpu } from '../Gpu';
import { outputFormat } from '../RenderSettings';
import type { ShadowBindings } from './DirectionalShadowPass';
import { deferredCombine } from '../shaders/deferredCombine';
import { pointShadowMapBindings } from '../PointShadowSettings';
import { getDisabledPointShadowView } from './PointShadowPass';
import type { SpotShadowBindings } from './SpotShadowPass';

class CombinePass {
  private readonly lightingPipeline: GPURenderPipeline;

  private coatPipeline?: GPURenderPipeline;

  private checkerboardPipeline?: GPURenderPipeline;

  private cascadeDebugPipeline?: GPURenderPipeline;

  private readonly bindGroupLayout: GPUBindGroupLayout;

  private readonly bindGroupEntries: GPUBindGroupEntry[];

  deferredCombineBindGroup: GPUBindGroup

  constructor(
    albedoView: GPUTextureView,
    positionView: GPUTextureView,
    normalView: GPUTextureView,
    decalView: GPUTextureView,
    shadows: ShadowBindings,
    pointShadowViews: readonly GPUTextureView[],
    spotShadows: SpotShadowBindings,
  ) {
    const bindGroupLayout = gpu.device.createBindGroupLayout({
      label: 'Deferred Combine Pass',
      entries: [
        { // Sampler
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: {},
        },
        { // Albedo Texture
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        },
        { // Position Texture
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'unfilterable-float' },
        },
        { // Normal Texture
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        },
        { // Decal Texture
          binding: 4,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        ...pointShadowMapBindings.map((binding): GPUBindGroupLayoutEntry => ({
          binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: 'cube' },
        })),
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 13, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });

    const sampler = gpu.device.createSampler();

    this.bindGroupLayout = bindGroupLayout;
    this.bindGroupEntries = [
      { binding: 0, resource: sampler },
      { binding: 1, resource: albedoView },
      { binding: 2, resource: positionView },
      { binding: 3, resource: normalView },
      { binding: 4, resource: decalView },
      { binding: 5, resource: { buffer: shadows.buffer } },
      { binding: 6, resource: shadows.view },
      { binding: 7, resource: shadows.sampler },
      { binding: 12, resource: spotShadows.view },
      { binding: 13, resource: { buffer: spotShadows.matrixBuffer } },
    ];
    this.deferredCombineBindGroup = this.createBindGroup(pointShadowViews);
    this.lightingPipeline = this.createPipeline();
  }

  setPointShadowViews(views: readonly GPUTextureView[]) {
    this.deferredCombineBindGroup = this.createBindGroup(views);
  }

  private createBindGroup(views: readonly GPUTextureView[]) {
    return gpu.device.createBindGroup({
      label: 'Deferred Combine Pass',
      layout: this.bindGroupLayout,
      entries: [
        ...this.bindGroupEntries,
        ...pointShadowMapBindings.map((binding, slot) => ({
          binding, resource: views[slot] ?? getDisabledPointShadowView(),
        })),
      ],
    });
  }

  private createPipeline(checkerboard = false, showShadowCascades = false, coat = false) {
    const shaderModule = gpu.device.createShaderModule({
      label: 'Deferred Combine Pass',
      code: deferredCombine,
    })

    const pipelineDescriptor: GPURenderPipelineDescriptor = {
      label: 'Deferred Combine Pass',
      vertex: {
        module: shaderModule,
        entryPoint: 'vs',
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs',
        constants: {
          // Preview and debug views can contain either layout.
          enableCoat: coat || checkerboard || showShadowCascades ? 1 : 0,
          showCheckerboard: checkerboard ? 1 : 0,
          showShadowCascades: showShadowCascades ? 1 : 0,
        },
        targets: [
          {
            format: outputFormat,
          },
        ],
      },
      primitive: {
        topology: 'triangle-list',
        cullMode: 'none',
        frontFace: 'ccw',
      },
      layout: gpu.device.createPipelineLayout({
        label: 'Deferred Combine',
        bindGroupLayouts: [
          bindGroups.getBindGroupLayout0(),
          this.bindGroupLayout,
        ],
      }),
    };

    return gpu.device.createRenderPipeline(pipelineDescriptor);
  }

  render(
    destination: GPUTextureView,
    commandEncoder: GPUCommandEncoder,
    frameBindGroup: GPUBindGroup,
    checkerboard = false,
    showShadowCascades = false,
    timestampWrites?: GPURenderPassTimestampWrites,
    needsCoatDecoder = false,
  ) {
    const passEncoder = commandEncoder.beginRenderPass({
      label: 'deferred combine pass',
      timestampWrites,
      colorAttachments: [
        {
          view: destination,
          clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
          loadOp: 'clear' as GPULoadOp,
          storeOp: 'store' as GPUStoreOp,
        },
      ],
    });

    const pipeline = showShadowCascades
      ? this.cascadeDebugPipeline ??= this.createPipeline(false, true)
      : checkerboard
        ? this.checkerboardPipeline ??= this.createPipeline(true)
        : needsCoatDecoder
          ? this.coatPipeline ??= this.createPipeline(false, false, true)
          : this.lightingPipeline;
    passEncoder.setPipeline(pipeline);
    passEncoder.setBindGroup(0, frameBindGroup);
    passEncoder.setBindGroup(1, this.deferredCombineBindGroup);
    passEncoder.draw(3, 1);

    passEncoder.end();
  }
}

export default CombinePass;
