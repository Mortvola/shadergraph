import { fieldId } from '../../Animation/Material';
import { DrawableType } from '../Drawables/DrawableInterface';
import { gpu } from '../Gpu';
import { bloom } from '../RenderSettings';
import { blinnPhongFunction } from '../shaders/functions/blinnPhongFunction';
import { common } from '../shaders/common';
import { getFragmentStage } from '../shaders/fragmentStage';
import { meshInstances } from '../shaders/meshInstances';
import type { ShaderDescriptor, ShaderType } from '../shaders/ShaderDescriptor';
import { twirlFunction } from '../shaders/functions/twirlFunction';
import { getVertexStage } from '../shaders/vertex/vertexStage';
import { voronoiFunction } from '../shaders/functions/voronoiFunction';
import type { DataType, GraphDescriptor } from './GraphDescriptor';
import Property from './Property';
import StageGraph from './StageGraph';
import type {
  PropertyInterface, ShaderModule, ShaderModuleSettings, ShaderPreviewChannel, OutputPortInterface, ShaderSource,
} from './Types';
import type Display from './Nodes/Display'
import { BlendMode } from './Types';
import { runInAction } from 'mobx';
import { CullMode } from './Types';

class ShaderGraph {
  type?: ShaderType;

  fragment: StageGraph;

  properties: PropertyInterface[] = [];

  editMode = false;

  constructor(shaderDescriptor?: ShaderDescriptor, editMode = false) {
    if (shaderDescriptor?.properties) {
      this.properties = shaderDescriptor.properties.map((p) => (
        new Property(p.name, p.dataType, p.value, false, fieldId(p))
      ))
    }

    this.fragment = new StageGraph(
      shaderDescriptor?.graphDescriptor?.fragment ?? {
        nodes: [],
        edges: [],
      },
      this.properties,
    );

    this.type = shaderDescriptor?.type;

    const displayNode = this.getDisplayNode();

    if (displayNode) {
      // If this is an older shader descriptor, extract the settings from the descriptor.
      runInAction(() => {
        if ((shaderDescriptor as { transparent: boolean })?.transparent !== undefined) {
          displayNode.settings.transparent = (shaderDescriptor as { transparent: boolean }).transparent
        }

        if ((shaderDescriptor as { cullMode: CullMode })?.cullMode !== undefined) {
          displayNode.settings.cullMode = (shaderDescriptor as { cullMode: CullMode }).cullMode
        }

        if ((shaderDescriptor as { depthWriteEnabled: boolean })?.depthWriteEnabled !== undefined) {
          displayNode.settings.depthWriteEnabled
            = (shaderDescriptor as { depthWriteEnabled: boolean }).depthWriteEnabled
        }

        if (displayNode.settings.model !== undefined) {
          displayNode.settings.lit = displayNode.model !== 'unlit';
        } else if ((shaderDescriptor as { lit: boolean })?.lit !== undefined) {
          displayNode.settings.lit = (shaderDescriptor as { lit: boolean }).lit
        }
      })
    }

    this.editMode = editMode;
  }

  getDisplayNode(): Display | undefined {
    return this.fragment.getDisplayNode()
  }

  createShaderDescriptor(includeConnectedDefaults = false): ShaderDescriptor {
    const shaderDescriptor: ShaderDescriptor = {
      properties: this.properties.map((p) => ({
        propertyId: fieldId(p),
        name: p.name,
        dataType: p.value.dataType,
        value: p.value.value,
      })),

      graphDescriptor: this.createDescriptor(includeConnectedDefaults),
    }

    return shaderDescriptor;
  }

  createDescriptor(includeConnectedDefaults = false): GraphDescriptor {
    const descriptor: GraphDescriptor = {
      vertex: {
        nodes: [],
        edges: [],
      },

      fragment: this.fragment.createDescriptor(includeConnectedDefaults),
    }

    return descriptor;
  }

  generateShaderCode (
    drawableType: DrawableType,
    vertProperties: PropertyInterface[],
    root?: OutputPortInterface,
    channel: ShaderPreviewChannel = 'composited',
  ): [string, PropertyInterface[], PropertyInterface[], ShaderModuleSettings ] {
    const bindingType = (dataType: DataType) => {
      if (dataType === 'texture2D') {
        return 'texture_2d<f32>';
      }

      if (dataType === 'float') {
        return 'f32';
      }

      if (dataType === 'color') {
        return 'vec4f'
      }

      return dataType;
    }

    const space = (dataType: DataType) => {
      if (dataType !== 'texture2D' && dataType !== 'sampler') {
        return '<uniform>';
      }

      return '';
    }

    let fragmentBody = '';

    let vertBindings = '';
    let fragBindings = '';
    let vertUniforms = '';
    let fragUniforms = '';
    let fragProperties: PropertyInterface[] = [];
    let settings: ShaderModuleSettings = {
      transparent: false,
      blendMode: BlendMode.Alpha,
      cullMode: CullMode.None,
      depthWriteEnabled: true,
      lit: false,
    }

    let numVertBindings = 0;
    let numFragBindings = 0;
    let group = 2;

    for (let i = 0; i < vertProperties.length; i += 1) {
      vertUniforms = vertUniforms.concat(
        `${vertProperties[i].name}: ${bindingType(vertProperties[i].value.dataType)},`,
      )
    }

    if (vertUniforms !== '') {
      vertBindings = vertBindings.concat(
        `@group(${group}) @binding(${numVertBindings}) var<uniform> vertProperties: VertProperties;`,
      )
      group += 1;
      numVertBindings += 1;

      vertUniforms = `struct VertProperties { ${vertUniforms} }\n`
    }

    [fragmentBody, fragProperties, settings] = this.fragment.generateCode(this.editMode, root);

    if (channel !== 'composited') {
      // Channel inspection shows the graph output before lighting and blending.
      delete settings.model;
      settings.lit = false;
      settings.transparent = false;
      settings.depthWriteEnabled = true;
      fragmentBody ||= 'var fragOut = vertexOut.color;';
      const value = channel === 'alpha' ? 'vec3f(clamp(fragOut.a, 0.0, 1.0))' : 'fragOut.rgb';
      fragmentBody += `\nfragOut = vec4f(${value}, 1.0);`;
    }

    if (settings.model === 'pbr' && drawableType !== DrawableType.Mesh) {
      throw new Error('PBR currently supports only opaque meshes');
    }

    for (let i = 0; i < fragProperties.length; i += 1) {
      if (fragProperties[i].value.dataType === 'texture2D' || fragProperties[i].value.dataType === 'sampler') {
        fragBindings = fragBindings.concat(
          // eslint-disable-next-line @stylistic/max-len
          `@group(${group}) @binding(${numFragBindings}) var${space(fragProperties[i].value.dataType)} ${fragProperties[i].name}: ${bindingType(fragProperties[i].value.dataType)};\n`,
        )

        numFragBindings += 1;
      }
      else {
        fragUniforms = fragUniforms.concat(
          `${fragProperties[i].name}: ${bindingType(fragProperties[i].value.dataType)},`,
        )
      }
    }

    if (fragUniforms !== '') {
      fragBindings = fragBindings.concat(
        `@group(${group}) @binding(${numFragBindings}) var<uniform> fragProperties: FragProperties;`,
      )
      group += 1;
      numFragBindings += 1;

      fragUniforms = `struct FragProperties { ${fragUniforms} }\n`
    }

    return [
      `    
      ${common}
  
      ${
        drawableType === DrawableType.TwoD || drawableType === DrawableType.Mesh2D
          ? ''
          : meshInstances
      }
  
      ${vertUniforms}
  
      ${vertBindings}
  
      ${fragUniforms}
  
      ${fragBindings}
      
      ${getVertexStage(drawableType, settings.lit)}
  
      ${(settings.lit) ? blinnPhongFunction : ''}
  
      ${twirlFunction}
  
      ${voronoiFunction}
  
      ${getFragmentStage(fragmentBody, settings, bloom, channel === 'composited')}
      `,
      vertProperties,
      fragProperties,
      settings,
    ]
  }

  async generateShaderModule (
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    root?: OutputPortInterface,
    channel: ShaderPreviewChannel = 'composited',
    onSource?: (source: ShaderSource) => void,
  ): Promise<ShaderModule> {
    const [code, vertProperties, fragProperties, settings]
      = this.generateShaderCode(drawableType, vertexProperties, root, channel);

    onSource?.({ code, diagnostics: [] });
    const shaderModule = gpu.device.createShaderModule({
      label: 'custom shader',
      code,
    });

    const diagnostics = await shaderModule.getCompilationInfo();
    if (diagnostics.messages.length > 0) {
      onSource?.({ code, diagnostics: diagnostics.messages });
    }
    const firstError = diagnostics.messages.find((message) => message.type === 'error');
    if (firstError) {
      const message = firstError.message.trim().split('\n')[0];
      const { lineNum, linePos } = firstError;
      const source = lineNum > 0 ? code.split('\n')[lineNum - 1]?.trim() : undefined;
      const location = lineNum > 0 ? `WGSL line ${lineNum}, column ${linePos}. ` : '';
      throw new Error(location + message + (source ? `\n${source}` : ''));
    }

    return {
      module: shaderModule,
      vertProperties,
      fragProperties,
      code,
      settings,
    };
  }
}

export default ShaderGraph;
