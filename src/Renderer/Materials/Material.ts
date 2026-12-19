import { compileUniforms, UniformValues, type Slot } from '../../Animation/Material';
import type MaterialRuntime from './MaterialRuntime';
import { gpu } from '../Gpu';
import type { GeometryResource } from '../Drawables/GeometryResource';
import { pipelineManager } from '../Pipelines/PipelineManager';
import type { MaterialInterface, PipelineInterface, StageBindings } from '../Types';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import type { MaterialDescriptor } from './MaterialDescriptor';
import { standardPbr, standardPbrDescriptor } from '../shaders/descriptors/StandardPbr';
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
  defaults?: Record<string, unknown>,
  pending?: boolean,
}

// A pipeline's structured view is scratch space shared by many materials.
// Keep complete, detached values for partial edits and failed write retries.
function setDefault(values: Record<string, unknown>, name: string, value: ValueType) {
  const previous = values[name];
  if (Array.isArray(value)) {
    if (Array.isArray(previous) && previous.length === value.length
      && value.every((n, i) => n === previous[i])) return false;
    values[name] = value.slice();
  } else {
    if (previous === value) return false;
    values[name] = value;
  }
  return true;
}

function uploadDefaults(bindings: MaterialBindings) {
  const view = bindings.stageBindings.structuredView!;
  bindings.pending = true;
  view.set(bindings.defaults!);
  gpu.device.queue.writeBuffer(bindings.uniformsBuffer!, 0, view.arrayBuffer);
  bindings.pending = false;
}

class Material implements MaterialInterface {
  // Material refresh replaces the pipeline in place across all shared batches.
  // Keep no strong references to geometry after a scene closes.
  private geometry?: Set<WeakRef<GeometryResource>>;
  private pruneAt = 64;

  bindGeometry(resource: GeometryResource) {
    const geometry = this.geometry ??= new Set();
    geometry.add(resource.weak);
    // Bound dead entries even when an asset is reused across many scene loads
    // without ever switching to a normal map.
    if (geometry.size >= this.pruneAt) {
      for (const ref of geometry) {
        const entry = ref.deref();
        if (!entry || entry.released) geometry.delete(ref);
      }
      this.pruneAt = Math.max(64, geometry.size * 2);
    }
    if (this.pipeline.settings.tangents && !resource.tangentBuffers) return resource.prepareTangents();
  }

  pendingTangents() {
    const pending = [];
    for (const ref of this.geometry ?? []) {
      const resource = ref.deref();
      if (!resource || resource.released) {
        this.geometry?.delete(ref);
      } else if (!resource.tangentBuffers) {
        pending.push(resource.prepareTangents().catch(error => {
          if (!resource.released) throw error;
        }));
      }
    }
    return pending;
  }

  pipeline: PipelineInterface;

  color = new Float32Array(4);

  vertBindings: MaterialBindings | null = null;

  fragBindings: MaterialBindings | null = null;

  decal: boolean;

  hasMissingTextures: boolean;

  private textureIds: number[];

  get captureTextures() {
    return this.textureIds.map(id => textureManager.cached(id));
  }
  private textures: (GPUTextureView | undefined)[];
  private defaultsRevision = 0;
  private plans: Partial<Record<Slot, ReturnType<typeof compileUniforms>>> = {};
  private instances = new WeakMap<MaterialRuntime, { uniforms: UniformValues, material?: Material }>();

  instance(runtime?: MaterialRuntime): Material {
    if (!runtime || (!runtime.pose && (!runtime.writes || runtime.pinned))) return this;
    const bindings = this.fragBindings;
    const view = bindings?.stageBindings.structuredView;
    const plan = this.plans[runtime.slot];
    if (!plan?.length || !bindings?.defaults || !view) return this;
    let cached = this.instances.get(runtime);
    if (!cached) {
      cached = { uniforms: new UniformValues(plan, bindings.defaults) };
      this.instances.set(runtime, cached);
    }
    const { uniforms } = cached;
    uniforms.update(runtime, bindings.defaults, this.defaultsRevision);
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
    textures: (GPUTextureView | undefined)[],
    fragProperties?: PropertyInterface[],
    vertProperties?: PropertyInterface[],
    shaderId?: number,
  ) {
    this.pipeline = pipeline;
    if (shaderId !== undefined && shaderDescriptor && pipeline.fragmentStageBindings) {
      const { properties } = pipeline.fragmentStageBindings;
      this.plans.Cube = compileUniforms('Cube', shaderId, shaderDescriptor, properties);
      this.plans.Mesh = compileUniforms('Mesh', shaderId, shaderDescriptor, properties);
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
      this.vertBindings = this.createBindings(pipeline.vertexStageBindings, [], vertProperties);
    }
    if (pipeline.fragmentStageBindings) {
      this.fragBindings = this.createBindings(pipeline.fragmentStageBindings, textures, fragProperties);
    }
  }

  private createBindings(stageBindings: StageBindings, textures: (GPUTextureView | undefined)[],
    overrides?: PropertyInterface[]): MaterialBindings {
    const [uniformsBuffer, bindGroup] = this.createBindGroup(stageBindings, textures);
    const bindings: MaterialBindings = { stageBindings, uniformsBuffer, bindGroup };
    if (uniformsBuffer) {
      const values: Record<string, unknown> = Object.create(null);
      for (const { name, value } of stageBindings.properties) {
        if (value.dataType === 'sampler' || value.dataType === 'texture2D') continue;
        setDefault(values, name, value.value);
      }
      for (const { name, value } of overrides ?? []) {
        if (value.dataType === 'sampler' || value.dataType === 'texture2D') continue;
        if (Object.hasOwn(values, name)) setDefault(values, name, value.value);
      }
      bindings.defaults = values;
      uploadDefaults(bindings);
    }
    return bindings;
  }

  replaceFallback(material: Material): void {
    this.textureUpdate++;
    this.pipeline = material.pipeline;
    this.plans = material.plans;
    this.textures = material.textures;
    this.defaultsRevision = material.defaultsRevision;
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

    if (materialDescriptor?.shaderId === standardPbr.id) {
      shaderDescriptor = standardPbrDescriptor(materialDescriptor.properties);
    }
    else if (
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
    const textures = await Material.loadTextures(textureIds, pipeline.fragmentStageBindings);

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

  private static loadTextures(ids: number[], bindings?: StageBindings | null) {
    const slots = bindings?.properties.filter(p => p.value.dataType === 'texture2D');
    return Promise.all(ids.map(async (id, index) => {
      const interpretation = slots?.[index].textureBinding?.interpretation ?? 'legacy';
      try {
        const view = await textureManager.getView(id, interpretation);
        if (view) return view;
      } catch (error) {
        console.warn(`Could not load material texture ${id}.`, error);
      }
      return undefined;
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

    const textures = await Material.loadTextures(ids, bindings.stageBindings);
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
    textures: (GPUTextureView | undefined)[],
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
        const view = textures[textureIndex]
          ?? textureManager.getFallbackView(property.textureBinding?.normalFallback);
        entries.push({
          binding: numBindings, resource: view,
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
      if (this.vertBindings.pending) uploadDefaults(this.vertBindings);
      passEncoder.setBindGroup(this.vertBindings.stageBindings.binding, this.vertBindings.bindGroup);
    }

    if (this.fragBindings) {
      if (this.fragBindings.pending) uploadDefaults(this.fragBindings);
      passEncoder.setBindGroup(this.fragBindings.stageBindings.binding, this.fragBindings.bindGroup);
    }
  }

  private stage(stage: GPUShaderStageFlags) {
    if (stage === GPUShaderStage.VERTEX) return this.vertBindings;
    if (stage === GPUShaderStage.FRAGMENT) return this.fragBindings;
  }

  private flushDefaults(bindings: MaterialBindings, changed: boolean) {
    if (changed && bindings === this.fragBindings) this.defaultsRevision++;
    if (changed || bindings.pending) uploadDefaults(bindings);
  }

  setPropertyValues(stage: GPUShaderStageFlags, properties: PropertyInterface[]): void {
    const bindings = this.stage(stage);
    if (!bindings?.defaults) return;
    let changed = false;
    for (const { name, value } of properties) {
      if (value.dataType === 'sampler' || value.dataType === 'texture2D') continue;
      if (Object.hasOwn(bindings.defaults, name) && setDefault(bindings.defaults, name, value.value)) changed = true;
    }
    this.flushDefaults(bindings, changed);
  }

  updateProperty(stage: GPUShaderStageFlags, name: string, value: ValueType): void {
    const bindings = this.stage(stage);
    if (!bindings?.defaults || !Object.hasOwn(bindings.defaults, name)) return;
    this.flushDefaults(bindings, setDefault(bindings.defaults, name, value));
  }
}

export default Material;
