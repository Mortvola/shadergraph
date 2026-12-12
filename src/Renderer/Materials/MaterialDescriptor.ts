import type ShaderGraph from '../ShaderBuilder/ShaderGraph';
import type { PropertyInterface, ShaderPreviewChannel, OutputPortInterface, ShaderSource } from '../ShaderBuilder/Types';
import type { ShaderDescriptor } from '../shaders/ShaderDescriptor';

export type MaterialDescriptor = {
  properties?: PropertyInterface[],

  shaderId?: number,

  shaderDescriptor?: ShaderDescriptor,

  graph?: ShaderGraph

  root?: OutputPortInterface

  previewChannel?: ShaderPreviewChannel

  onShaderSource?: (source: ShaderSource) => void
}
