import { makeShaderDataDefinitions, makeStructuredView } from 'webgpu-utils';
import { bindGroups } from '../BindGroups';
import { gpu } from '../Gpu';
import type {
  PropertyInterface, ShaderPreviewChannel, OutputPortInterface, ShaderSource,
} from '../ShaderBuilder/Types';
import type { PipelineInterface, PipelineManagerInterface, StageBindings } from '../Types';
import LinePipeline from './LinePipeline';
import Pipeline from './Pipeline';
// import ReticlePipeline from "./ReticlePipeline";
import TrajectoryPipeline from './TrajectoryPipeline';
import { bloom, outputFormat, positionFormat } from '../RenderSettings';
import DecalPipeline from './DecalPipeline';
import type ShaderGraph from '../ShaderBuilder/ShaderGraph';
import { DrawableType } from '../Drawables/DrawableInterface';
import { BlendMode } from '../ShaderBuilder/Types';

export type PipelineType =
  'Line'| 'reticle' | 'Trajectory' | 'Decal';

type Pipelines = {
  type: PipelineType,
  pipeline: PipelineInterface,
}

type PipelineCache = Map<string, {
  request: Promise<PipelineInterface>;
  capture: { source?: ShaderSource };
}>;

export class CustomShaderPipelineError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Could not create the custom shader pipeline.', { cause });
  }
}

class PipelineManager implements PipelineManagerInterface {
  private readonly runtimePipelines: PipelineCache = new Map();

  // Preview bindings reference live values and port names from their graph instance.
  private readonly previewPipelines = new WeakMap<ShaderGraph, PipelineCache>();

  pipelines: Pipelines[] = [];

  constructor() {
    this.pipelines = [];
  }

  async ready() {
    const result = await gpu.ready();

    if (result) {
      this.pipelines.push({ type: 'Line', pipeline: new LinePipeline() });
      this.pipelines.push({ type: 'Decal', pipeline: new DecalPipeline() });
      this.pipelines.push({ type: 'Trajectory', pipeline: new TrajectoryPipeline() });
    }

    return result;
  }

  static layoutBindGroup(properties: PropertyInterface[], visibility: GPUShaderStageFlags, label: string) {
    if (properties.length === 0) {
      return null
    }

    // Create the bindgroup layout entries with samplers and textures, if any.
    let entries: GPUBindGroupLayoutEntry[] = [
      ...properties
        .filter((property) => ['sampler', 'texture2D'].includes(property.value.dataType))
        .map((property, index) => ({
          binding: index,
          visibility,
          sampler: property.value.dataType === 'sampler' ? {} : undefined,
          texture: property.value.dataType === 'texture2D' ? {} : undefined,
        })),
    ];

    // Add one additional bind group for the other data types. These will go into the Properties structure.
    if (properties.some((p) => !['sampler', 'texture2D'].includes(p.value.dataType))) {
      entries = entries.concat({
        binding: entries.length,
        visibility,
        buffer: {},
      })
    }

    const bindGroupDescriptor: GPUBindGroupLayoutDescriptor = {
      label,
      entries,
    };

    return gpu.device.createBindGroupLayout(bindGroupDescriptor);
  }

  async getPipeline(
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    graph: ShaderGraph,
    root?: OutputPortInterface,
    channel: ShaderPreviewChannel = 'composited',
    onSource?: (source: ShaderSource) => void,
  ): Promise<PipelineInterface> {
    const cache = graph.editMode ? this.getPreviewCache(graph) : this.runtimePipelines;
    const key = JSON.stringify({
      drawableType,
      vertexProperties,
      shaderDescriptor: graph.createShaderDescriptor(),
      channel,
      root: root && [root.node.id, root.name],
    });

    const cached = cache.get(key);
    if (cached) {
      const source = cached.capture.source;
      if (source) {
        onSource?.(source);
      }
      try {
        return await cached.request;
      } finally {
        const latest = cached.capture.source;
        if (latest && latest !== source) {
          onSource?.(latest);
        }
      }
    }

    if (graph.fragment.nodes.length === 0 && graph.type) {
      const entry = this.pipelines.find((pipeline) => pipeline.type === graph.type);
      if (!entry) {
        throw new Error('pipeline not found');
      }
      cache.set(key, { request: Promise.resolve(entry.pipeline), capture: {} });
      return entry.pipeline;
    }

    const capture: { source?: ShaderSource } = {};
    const captureSource = (source: ShaderSource) => {
      capture.source = source;
      onSource?.(source);
    };
    const request = this.createCustomPipeline(
      drawableType, vertexProperties, graph, channel, root, graph.editMode || onSource ? captureSource : undefined,
    )
      .catch((error: unknown) => { throw new CustomShaderPipelineError(error); });
    cache.set(key, { request, capture });
    try {
      return await request;
    }
    catch (error) {
      cache.delete(key);
      throw error;
    }
  }

  private getPreviewCache(graph: ShaderGraph): PipelineCache {
    let cache = this.previewPipelines.get(graph);
    if (!cache) {
      cache = new Map();
      this.previewPipelines.set(graph, cache);
    }
    return cache;
  }

  private async createCustomPipeline(
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    graph: ShaderGraph,
    channel: ShaderPreviewChannel,
    root?: OutputPortInterface,
    onSource?: (source: ShaderSource) => void,
  ): Promise<PipelineInterface> {
    let vertStageBindings: StageBindings | null = null;
    let fragStageBindings: StageBindings | null = null;

    let vertexBufferLayout: GPUVertexBufferLayout[] | undefined = undefined;

    const shaderModule = await graph.generateShaderModule(drawableType, vertexProperties, root, channel, onSource);

    if (drawableType === DrawableType.Mesh) {
      vertexBufferLayout = [
        {
          attributes: [
            {
              shaderLocation: 0, // position
              offset: 0,
              format: 'float32x4',
            },
          ],
          arrayStride: 16,
          stepMode: 'vertex',
        },
        {
          attributes: [
            {
              shaderLocation: 1, // normal
              offset: 0,
              format: 'float32x4',
            },
          ],
          arrayStride: 16,
          stepMode: 'vertex',
        },
        {
          attributes: [
            {
              shaderLocation: 2, // texcoord
              offset: 0,
              format: 'float32x2',
            },
          ],
          arrayStride: 8,
          stepMode: 'vertex',
        },
      ];
      if (shaderModule.settings.tangents) {
        vertexBufferLayout.push({
          attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x4' }],
          arrayStride: 16,
        });
      }
    }
    else if (drawableType === DrawableType.Mesh2D) {
      vertexBufferLayout = [
        {
          attributes: [
            {
              shaderLocation: 0, // position
              offset: 0,
              format: 'float32x2',
            },
          ],
          arrayStride: 8,
          stepMode: 'vertex',
        },
        {
          attributes: [
            {
              shaderLocation: 1, // texcoord
              offset: 0,
              format: 'float32x2',
            },
          ],
          arrayStride: 8,
          stepMode: 'vertex',
        },
      ];
    }

    const targets: GPUColorTargetState[] = [];

    if (shaderModule.settings.transparent) {
      targets.push({
        format: outputFormat,
        blend: shaderModule.settings.blendMode === BlendMode.Alpha
          ? ({
            color: {
              srcFactor: 'src-alpha' as GPUBlendFactor,
              dstFactor: 'one-minus-src-alpha' as GPUBlendFactor,
            },
            alpha: {
              srcFactor: 'zero' as GPUBlendFactor,
              dstFactor: 'one' as GPUBlendFactor,
            },
          })
          : ({
            color: {
              srcFactor: 'one' as GPUBlendFactor,
              dstFactor: 'one' as GPUBlendFactor,
            },
            alpha: {
              srcFactor: 'zero' as GPUBlendFactor,
              dstFactor: 'one' as GPUBlendFactor,
            },
          }),
      });
    }
    else {
      targets.push(
        {
          format: outputFormat,
        },
      )

      if (shaderModule.settings.lit) {
        targets.push(
          {
            format: positionFormat,
          },
          {
            format: outputFormat,
          },
        )
      }
    }

    const hasBloomTarget = !shaderModule.settings.lit && bloom && drawableType !== DrawableType.Mesh2D;
    if (hasBloomTarget) {
      targets.push({
        format: outputFormat,
      })
    }

    const bindGroupLayouts = [
      bindGroups.getBindGroupLayout0(),
      bindGroups.getBindGroupLayout1(),
    ]

    const defs = makeShaderDataDefinitions(shaderModule.code);

    let binding = 2;

    if (shaderModule.vertProperties.length > 0) {
      const layout = PipelineManager.layoutBindGroup(
        shaderModule.vertProperties, GPUShaderStage.VERTEX, 'vert group',
      );

      if (layout) {
        bindGroupLayouts.push(layout)

        vertStageBindings = {
          binding,
          layout,
          properties: shaderModule.vertProperties,
          structuredView: defs.structs.VertProperties ? makeStructuredView(defs.structs.VertProperties) : null,
        }

        binding += 1
      }
    }

    if (shaderModule.fragProperties.length > 0) {
      const layout = PipelineManager.layoutBindGroup(
        shaderModule.fragProperties, GPUShaderStage.FRAGMENT, 'frag group',
      )

      if (layout) {
        bindGroupLayouts.push(layout)

        fragStageBindings = {
          binding,
          layout,
          properties: shaderModule.fragProperties,
          structuredView: defs.structs.FragProperties ? makeStructuredView(defs.structs.FragProperties) : null,
        }

        binding += 1
      }
    }

    const pipelineLayout = gpu.device.createPipelineLayout({
      bindGroupLayouts,
    });

    const pipelineDescriptor: GPURenderPipelineDescriptor = {
      // eslint-disable-next-line @stylistic/max-len
      label: `${drawableType}${shaderModule.settings.transparent ? ' transparent' : ''}${bloom ? ' bloom' : ''} pipeline`,
      vertex: {
        module: shaderModule.module,
        entryPoint: 'vs',
        buffers: vertexBufferLayout,
      },
      fragment: {
        module: shaderModule.module,
        entryPoint: 'fs',
        targets,
      },
      primitive: {
        topology: 'triangle-list',
        cullMode: shaderModule.settings.cullMode,
        frontFace: 'ccw',
      },
      depthStencil: {
        depthWriteEnabled: shaderModule.settings.depthWriteEnabled ?? true,
        depthCompare: (shaderModule.settings.transparent ?? false) ? 'less-equal' : 'less',
        format: 'depth24plus',
      },
      layout: pipelineLayout,
    };

    // A reflection reverses winding. Lit shaders use front_facing even with
    // culling disabled. Compile both variants together, outside the draw loop.
    const needsWinding = drawableType === DrawableType.Mesh
      && (shaderModule.settings.lit || shaderModule.settings.cullMode !== 'none');
    const [gpuPipeline, mirroredPipeline] = await Promise.all([
      gpu.device.createRenderPipelineAsync(pipelineDescriptor),
      needsWinding ? gpu.device.createRenderPipelineAsync({
        ...pipelineDescriptor, label: pipelineDescriptor.label + ' mirrored',
        primitive: { ...pipelineDescriptor.primitive, frontFace: 'cw' },
      }) : undefined,
    ]);
    const writesBloom = hasBloomTarget && channel === 'composited';
    return new Pipeline(
      gpuPipeline, vertStageBindings, fragStageBindings, shaderModule.settings, writesBloom, mirroredPipeline,
    );
  }
}

export const pipelineManager = new PipelineManager();

export default PipelineManager;
