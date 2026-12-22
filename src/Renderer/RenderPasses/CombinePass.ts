import { prepareProbeLighting, type ProbeLighting } from './ProbeLighting';
import type { SceneEnvironmentBinding } from '../../Environment/SceneEnvironmentRuntime';
import { bindGroups } from '../BindGroups';
import { gpu } from '../Gpu';
import { outputFormat } from '../RenderSettings';
import type { ShadowBindings } from './DirectionalShadowPass';
import { deferredCombine, deferredCombineShader } from '../shaders/deferredCombine';
import { pointShadowMapBindings } from '../PointShadowSettings';
import { getDisabledPointShadowView } from './PointShadowPass';
import type { SpotShadowBindings } from './SpotShadowPass';

class EnvironmentLighting {
  readonly layout = gpu.device.createBindGroupLayout({
    label: 'Environment lighting',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: 'cube' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', minBindingSize: 16 } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: 'cube' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ],
  });
  private module?: GPUShaderModule;

  constructor(private readonly capture = false) {}

  get shader() {
    const capture = this.capture;
    return this.module ??= gpu.device.createShaderModule({
      label: 'Deferred environment lighting', code: deferredCombineShader(true, capture),
    });
  }

  private readonly sampler = gpu.device.createSampler({
    minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear',
  });
  private current?: SceneEnvironmentBinding;
  private group?: GPUBindGroup;
  plain?: GPURenderPipeline;
  coat?: GPURenderPipeline;

  bind(binding: SceneEnvironmentBinding) {
    if (this.current !== binding || !this.group) {
      this.group = gpu.device.createBindGroup({
        label: 'Environment lighting',
        layout: this.layout,
        entries: [
          { binding: 0, resource: binding.cube.diffuse },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer: binding.uniform } },
          { binding: 3, resource: binding.cube.specular },
          { binding: 4, resource: binding.brdf },
        ],
      });
      this.current = binding;
    }
    return this.group;
  }

  clear() {
    this.current = undefined;
    this.group = undefined;
  }
}

// Explicit layouts with identical entries are compatible across capture jobs.
const capturePipelines = new WeakMap<GPUDevice, Map<boolean, Promise<GPURenderPipeline>>>();

class CombinePass {
  private environment?: EnvironmentLighting;

  private readonly lightingPipeline?: GPURenderPipeline;
  private capturePipeline?: GPURenderPipeline;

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
    private readonly capture = false,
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
        {
          binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' },
        },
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
    if (!capture) this.lightingPipeline = this.createPipeline();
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

  private createPipeline(checkerboard = false, showShadowCascades = false, coat = false,
    environment?: EnvironmentLighting) {
    const pipelineDescriptor = this.descriptor(checkerboard, showShadowCascades, coat, environment);
    return gpu.device.createRenderPipeline(pipelineDescriptor);
  }

  async prepareCapture(global: boolean) {
    if (!this.capture) throw new Error('Expected a probe combine pass.');
    const device = gpu.device;
    let cache = capturePipelines.get(device);
    if (!cache) capturePipelines.set(device, cache = new Map());
    if (global) this.environment = new EnvironmentLighting(true);
    let pending = cache.get(global);
    if (!pending) {
      // One decoder handles both coated and plain geometry across all six faces.
      pending = device.createRenderPipelineAsync(this.descriptor(false, false, true, this.environment));
      cache.set(global, pending);
      void pending.catch(() => cache.delete(global));
    }
    this.capturePipeline = await pending;
  }

  prepareProbeLighting() {
    return prepareProbeLighting(gpu.device, lighting => this.descriptor(false, false, true, lighting));
  }

  async prepareIndirect(layout: GPUBindGroupLayout) {
    const variants = await this.prepareProbeLighting();
    const global = this.environment ??= new EnvironmentLighting();
    const device = gpu.device;
    const layouts = [undefined, global.layout, variants.local.layout, variants.combined.layout];
    return Promise.all(layouts.map((lighting, index) => {
      const shader = device.createShaderModule({ label: 'Baked lighting',
        code: deferredCombineShader(!!(index & 1), false, index >= 2, true) });
      const descriptor = this.descriptor(false,false,true,lighting ? { layout: lighting, shader } : undefined,
        { layout, shader });
      return device.createRenderPipelineAsync(descriptor);
    }));
  }

  private descriptor(checkerboard: boolean, showShadowCascades: boolean, coat: boolean,
    environment?: Pick<EnvironmentLighting, 'layout' | 'shader'>,
    baked?: Pick<EnvironmentLighting, 'layout' | 'shader'>) {
    const shaderModule = baked?.shader ?? environment?.shader ?? gpu.device.createShaderModule({
      label: 'Deferred Combine Pass',
      code: this.capture ? deferredCombineShader(false, true) : deferredCombine,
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
          ...(environment ? [environment.layout] : []),
          ...(baked ? [baked.layout] : []),
        ],
      }),
    };

    return pipelineDescriptor;
  }

  render(
    destination: GPUTextureView,
    commandEncoder: GPUCommandEncoder,
    frameBindGroup: GPUBindGroup,
    checkerboard = false,
    showShadowCascades = false,
    timestampWrites?: GPURenderPassTimestampWrites,
    needsCoatDecoder = false,
    binding?: SceneEnvironmentBinding,
    probe?: ProbeLighting,
    baked?: { group: GPUBindGroup; variants: GPURenderPipeline[] },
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

    let pipeline: GPURenderPipeline;
    let environmentGroup: GPUBindGroup | undefined;
    if (!binding) this.environment?.clear();
    if (this.capture) {
      if (!this.capturePipeline || !!binding !== !!this.environment) throw new Error('Unprepared probe pipeline.');
      pipeline = this.capturePipeline;
      if (binding) environmentGroup = this.environment!.bind(binding);
    } else if (showShadowCascades) {
      pipeline = this.cascadeDebugPipeline ??= this.createPipeline(false, true);
    } else if (checkerboard) {
      pipeline = this.checkerboardPipeline ??= this.createPipeline(true);
    } else if (baked) {
      const local = probe?.box.enabled;
      pipeline = baked.variants[(binding ? 1 : 0) + (local ? 2 : 0)];
      if (local) environmentGroup = probe.bind(gpu.device,binding);
      else if (binding) environmentGroup = (this.environment ??= new EnvironmentLighting()).bind(binding);
    } else if (probe?.box.enabled) {
      pipeline = probe.pipeline(binding);
      environmentGroup = probe.bind(gpu.device, binding);
    } else if (binding) {
      const lighting = this.environment ??= new EnvironmentLighting();
      pipeline = needsCoatDecoder
        ? lighting.coat ??= this.createPipeline(false, false, true, lighting)
        : lighting.plain ??= this.createPipeline(false, false, false, lighting);
      environmentGroup = lighting.bind(binding);
    } else {
      pipeline = needsCoatDecoder
        ? this.coatPipeline ??= this.createPipeline(false, false, true)
        : this.lightingPipeline!;
    }
    passEncoder.setPipeline(pipeline);
    passEncoder.setBindGroup(0, frameBindGroup);
    passEncoder.setBindGroup(1, this.deferredCombineBindGroup);
    if (environmentGroup) passEncoder.setBindGroup(2, environmentGroup);
    if (baked && !checkerboard && !showShadowCascades && !this.capture) {
      passEncoder.setBindGroup(environmentGroup ? 3 : 2, baked.group);
    }
    passEncoder.draw(3, 1);

    passEncoder.end();
  }
}

export default CombinePass;
