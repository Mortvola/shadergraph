import { compileUniforms, UniformValues, type Slot } from '../../Animation/Material';
import type MaterialRuntime from './MaterialRuntime';
import { gpu } from '../Gpu';
import { pipelineManager } from '../Pipelines/PipelineManager';
import type { MaterialInterface, PipelineInterface, StageBindings } from '../Types';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import type { MaterialDescriptor } from './MaterialDescriptor';
import { shaderManager } from '../shaders/ShaderManager';
import type { ShaderDescriptor } from '../shaders/ShaderDescriptor';
import ShaderGraph from '../ShaderBuilder/ShaderGraph';
import type { ValueType } from '../ShaderBuilder/GraphDescriptor';
import type { DrawableType } from '../Drawables/DrawableInterface';
import { textureManager } from '../Textures/TextureManager';

type MaterialBindings = {
  uniformsBuffer: GPUBuffer | null,
  stageBindings: StageBindings,
  bindGroup: GPUBindGroup,
}

class Material implements MaterialInterface {
  pipeline: PipelineInterface;

  color = new Float32Array(4);

  vertBindings: MaterialBindings | null = null;

  fragBindings: MaterialBindings | null = null;

  decal: boolean;

  hasMissingTextures: boolean;

  private textureIds: number[];
  private textures: (GPUTexture | undefined)[];
  private defaultsRevision = 0;
  private defaults: Record<string, unknown> = {};
  private plans: Partial<Record<Slot, ReturnType<typeof compileUniforms>>> = {};
  private instances = new WeakMap<MaterialRuntime, { uniforms: UniformValues, material?: Material }>();

  instance(runtime?: MaterialRuntime): Material {
    if (!runtime || (!runtime.pose && (!runtime.writes || runtime.pinned))) return this;
    const bindings = this.fragBindings;
    const view = bindings?.stageBindings.structuredView;
    const plan = this.plans[runtime.slot];
    if (!plan?.length || !bindings || !view) return this;
    let cached = this.instances.get(runtime);
    if (!cached) {
      cached = { uniforms: new UniformValues(plan, this.defaults) };
      this.instances.set(runtime, cached);
    }
    const { uniforms } = cached;
    uniforms.update(runtime, this.defaults, this.defaultsRevision);
    if (!uniforms.active) return this;
    if (!cached.material) {
      const [uniformsBuffer, bindGroup] = this.createBindGroup(bindings.stageBindings, this.textures);
      const material = Object.create(this) as Material;
      material.fragBindings = { stageBindings: bindings.stageBindings, uniformsBuffer, bindGroup };
      cached.material = material;
    }
    if (uniforms.dirty) {
      view.set(uniforms.values);
      gpu.device.queue.writeBuffer(cached.material.fragBindings!.uniformsBuffer!, 0, view.arrayBuffer);
      uniforms.dirty = false;
    }
    return cached.material;
  }

  private textureUpdate = 0;

  private constructor(
    shaderDescriptor: ShaderDescriptor | null,
    pipeline: PipelineInterface,
    textureIds: number[],
    textures: (GPUTexture | undefined)[],
    fragProperties?: PropertyInterface[],
    vertProperties?: PropertyInterface[],
    shaderId?: number,
  ) {
    this.pipeline = pipeline;
    if (shaderId && shaderDescriptor && pipeline.fragmentStageBindings) {
      const { properties } = pipeline.fragmentStageBindings;
      this.plans.Cube = compileUniforms('Cube', shaderId, shaderDescriptor, properties);
      this.plans.ParticleSystem = compileUniforms('ParticleSystem', shaderId, shaderDescriptor, properties);
    }
    this.textures = textures;
    this.textureIds = textureIds;
    this.hasMissingTextures = textures.includes(undefined);

    this.color[0] = shaderDescriptor?.color ? shaderDescriptor.color[0] : 1.0;
    this.color[1] = shaderDescriptor?.color ? shaderDescriptor.color[1] : 1.0;
    this.color[2] = shaderDescriptor?.color ? shaderDescriptor.color[2] : 1.0;
    this.color[3] = shaderDescriptor?.color ? shaderDescriptor.color[3] : 1;

    this.decal = shaderDescriptor?.type === 'Decal';

    if (pipeline.vertexStageBindings) {
      const [uniformsBuffer, bindGroup] = this.createBindGroup(pipeline.vertexStageBindings, [])

      this.vertBindings = {
        stageBindings: pipeline.vertexStageBindings,
        uniformsBuffer,
        bindGroup,
      }

      this.setPropertyValues(GPUShaderStage.VERTEX, pipeline.vertexStageBindings.properties);

      if (vertProperties) {
        this.setPropertyValues(GPUShaderStage.VERTEX, vertProperties);
      }
    }

    if (pipeline.fragmentStageBindings) {
      const [uniformsBuffer, bindGroup] = this.createBindGroup(pipeline.fragmentStageBindings, textures)

      this.fragBindings = {
        stageBindings: pipeline.fragmentStageBindings,
        uniformsBuffer,
        bindGroup,
      }

      this.setPropertyValues(GPUShaderStage.FRAGMENT, pipeline.fragmentStageBindings.properties);

      if (fragProperties) {
        this.setPropertyValues(GPUShaderStage.FRAGMENT, fragProperties);
      }
    }
  }

  replaceFallback(material: Material): void {
    this.textureUpdate++;
    this.pipeline = material.pipeline;
    this.plans = material.plans;
    this.textures = material.textures;
    this.defaults = material.defaults;
    this.instances = new WeakMap();
    this.color.set(material.color);
    this.decal = material.decal;
    this.vertBindings = material.vertBindings;
    this.fragBindings = material.fragBindings;
    this.textureIds = material.textureIds;
    this.hasMissingTextures = material.hasMissingTextures;
  }

  static async create(
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    materialDescriptor?: MaterialDescriptor,
  ): Promise<Material> {
    await gpu.ready()

    let shaderDescriptor: ShaderDescriptor | undefined

    if (
      materialDescriptor?.shaderDescriptor === undefined
      && typeof materialDescriptor?.shaderId === 'number'
      && materialDescriptor.shaderId >= 0
    ) {
      const shaderRecord = await shaderManager.getShader(materialDescriptor.shaderId)

      shaderDescriptor = shaderRecord?.descriptor
    }
    else {
      shaderDescriptor = materialDescriptor?.shaderDescriptor
    }

    let graph: ShaderGraph;

    if (materialDescriptor?.graph !== undefined) {
      graph = materialDescriptor?.graph
    } else if (shaderDescriptor) {
      graph = new ShaderGraph(shaderDescriptor);
    }
    else {
      graph = new ShaderGraph();
    }

    const pipeline = await pipelineManager.getPipeline(
      drawableType, vertexProperties, graph, materialDescriptor?.root, materialDescriptor?.previewChannel,
      materialDescriptor?.onShaderSource,
    );

    const textureIds = Material.getTextureIds(pipeline.fragmentStageBindings, materialDescriptor?.properties);
    const textures = await Material.loadTextures(textureIds);

    return new Material(
      shaderDescriptor ?? null,
      pipeline,
      textureIds,
      textures,
      materialDescriptor?.properties,
      vertexProperties,
      materialDescriptor?.shaderId,
    );
  }

  private static getTextureIds(bindings?: StageBindings | null, properties?: PropertyInterface[]): number[] {
    return (bindings?.properties ?? [])
      .filter((property) => property.value.dataType === 'texture2D')
      .map(({ name, value }) => {
        const override = properties?.find((property) => property.name === name);
        return (override?.value.dataType === 'texture2D' ? override.value.value : value.value) as number;
      });
  }

  private static loadTextures(ids: number[]): Promise<(GPUTexture | undefined)[]> {
    return Promise.all(ids.map(async (id) => {
      const texture = await textureManager.get(id).catch(() => undefined);
      if (!texture) {
        console.warn(`Could not load material texture ${id}.`);
      }
      return texture?.texture;
    }));
  }

  async updateTextures(properties?: PropertyInterface[], retryMissing = true): Promise<void> {
    const bindings = this.fragBindings;
    if (!bindings) {
      return;
    }

    const update = ++this.textureUpdate;
    const ids = Material.getTextureIds(bindings.stageBindings, properties);
    const unchanged = ids.every((id, index) => Object.is(id, this.textureIds[index]));
    if (unchanged && (!this.hasMissingTextures || !retryMissing)) {
      return;
    }

    const textures = await Material.loadTextures(ids);
    if (update !== this.textureUpdate) {
      return;
    }

    const [, bindGroup] = this.createBindGroup(bindings.stageBindings, textures, bindings.uniformsBuffer);
    bindings.bindGroup = bindGroup;
    this.textures = textures;
    this.instances = new WeakMap();
    this.textureIds = ids;
    this.hasMissingTextures = textures.includes(undefined);
  }

  createBindGroup(
    bindings: StageBindings,
    textures: (GPUTexture | undefined)[],
    uniformsBuffer: GPUBuffer | null = null,
  ): [GPUBuffer | null, GPUBindGroup] {
    let entries: GPUBindGroupEntry[] = [];
    let numBindings = 0;
    let textureIndex = 0

    // Set up the bind group entries for the samplers and textures.
    for (const property of bindings.properties) {
      if (property.value.dataType === 'sampler') {
        entries.push({
          binding: numBindings,
          resource: gpu.device.createSampler(property.value.value as GPUSamplerDescriptor),
        })

        numBindings += 1
      }
      else if (property.value.dataType === 'texture2D') {
        const texture = textures[textureIndex] ?? textureManager.getFallbackTexture();
        entries.push({
          binding: numBindings, resource: texture.createView(),
        })

        textureIndex += 1
        numBindings += 1
      }
    }

    if (bindings.structuredView) {
      uniformsBuffer ??= gpu.device.createBuffer({
        label: 'uniforms',
        size: bindings.structuredView.arrayBuffer.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });

      entries = entries.concat(
        { binding: numBindings, resource: { buffer: uniformsBuffer }},
      )
    }

    return [
      uniformsBuffer,
      gpu.device.createBindGroup({
        label: 'material',
        layout: bindings.layout!,
        entries,
      }),
    ]
  }

  setBindGroups(passEncoder: GPURenderPassEncoder): void {
    if (this.vertBindings) {
      passEncoder.setBindGroup(this.vertBindings.stageBindings.binding, this.vertBindings.bindGroup);
    }

    if (this.fragBindings) {
      passEncoder.setBindGroup(this.fragBindings.stageBindings.binding, this.fragBindings.bindGroup);
    }
  }

  setPropertyValues(stage: GPUShaderStageFlags, properties: PropertyInterface[]): void {
    let bindings: MaterialBindings | null = null

    if (stage === GPUShaderStage.VERTEX) {
      bindings = this.vertBindings
    }

    if (stage === GPUShaderStage.FRAGMENT) {
      bindings = this.fragBindings
    }

    if (bindings?.uniformsBuffer && bindings?.stageBindings.structuredView) {
      let values: Record<string, unknown> = {};

      // Extract the values from the properties and put them into an object (ignore sampler and texture props)
      for (const property of properties) {
        if (property.value.dataType !== 'sampler' && property.value.dataType !== 'texture2D') {
          values = {
            ...values,
            [property.name]: property.value.value,
          }
        }
      }

      if (stage === GPUShaderStage.FRAGMENT) {
        Object.assign(this.defaults, values);
        this.defaultsRevision++;
        bindings.stageBindings.structuredView.set(this.defaults);
      } else bindings.stageBindings.structuredView.set(values);
      gpu.device.queue.writeBuffer(bindings.uniformsBuffer, 0, bindings.stageBindings.structuredView.arrayBuffer);
    }
  }

  updateProperty(stage: GPUShaderStageFlags, name: string, value: ValueType): void {
    let bindings: MaterialBindings | null = null

    if (stage === GPUShaderStage.VERTEX) {
      bindings = this.vertBindings
    }

    if (stage === GPUShaderStage.FRAGMENT) {
      bindings = this.fragBindings
    }

    if (bindings?.uniformsBuffer && bindings?.stageBindings.structuredView) {
      const values: Record<string, unknown> = {};

      values[name] = value

      if (stage === GPUShaderStage.FRAGMENT) {
        Object.assign(this.defaults, values);
        this.defaultsRevision++;
        bindings.stageBindings.structuredView.set(this.defaults);
      } else bindings.stageBindings.structuredView.set(values);
      gpu.device.queue.writeBuffer(bindings.uniformsBuffer, 0, bindings.stageBindings.structuredView.arrayBuffer);
    }
  }
}

export default Material;
