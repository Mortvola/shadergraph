import { bindGroups } from '../BindGroups';
import { gpu } from '../Gpu';
import { outputFormat } from '../RenderSettings';
import type { ShadowBindings } from './DirectionalShadowPass';
import { deferredCombine } from '../shaders/deferredCombine';

class CombinePass {
  private checkerboardPipeline?: GPURenderPipeline;

  private cascadeDebugPipeline?: GPURenderPipeline;

  private readonly bindGroupLayout: GPUBindGroupLayout;

  deferredCombinePipeline: GPURenderPipeline

  deferredCombineBindGroup: GPUBindGroup

  constructor(
    albedoView: GPUTextureView,
    positionView: GPUTextureView,
    normalView: GPUTextureView,
    decalView: GPUTextureView,
    shadows: ShadowBindings,
    pointShadowViews: readonly [GPUTextureView, GPUTextureView],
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
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: 'cube' } },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: 'cube' } },
      ],
    });

    const sampler = gpu.device.createSampler();

    this.deferredCombineBindGroup = gpu.device.createBindGroup({
      label: 'Deferred Combine Pass',
      layout: bindGroupLayout,
      entries: [
        {
          binding: 0,
          resource: sampler,
        },
        {
          binding: 1,
          resource: albedoView,
        },
        {
          binding: 2,
          resource: positionView,
        },
        {
          binding: 3,
          resource: normalView,
        },
        {
          binding: 4,
          resource: decalView,
        },
        { binding: 5, resource: { buffer: shadows.buffer } },
        { binding: 6, resource: shadows.view },
        { binding: 7, resource: shadows.sampler },
        { binding: 8, resource: pointShadowViews[0] },
        { binding: 9, resource: pointShadowViews[1] },
      ],
    });

    this.bindGroupLayout = bindGroupLayout;
    this.deferredCombinePipeline = this.createPipeline();
  }

  private createPipeline(checkerboard = false, showShadowCascades = false) {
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
        constants: { showCheckerboard: checkerboard ? 1 : 0, showShadowCascades: showShadowCascades ? 1 : 0 },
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
  ) {
    const passEncoder = commandEncoder.beginRenderPass({
      label: 'deferred combine pass',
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
        : this.deferredCombinePipeline;
    passEncoder.setPipeline(pipeline);
    passEncoder.setBindGroup(0, frameBindGroup);
    passEncoder.setBindGroup(1, this.deferredCombineBindGroup);
    passEncoder.draw(3, 1);

    passEncoder.end();
  }
}

export default CombinePass;
