import type ShaderGraph from '../ShaderBuilder/ShaderGraph';
import type { PropertyInterface, ShaderPreviewChannel, ShaderPreviewTarget, ShaderSource } from '../ShaderBuilder/Types';
import type { ShaderDescriptor } from '../shaders/ShaderDescriptor';

export type MaterialDescriptor = {
  properties?: PropertyInterface[],

  shaderId?: number,

  shaderDescriptor?: ShaderDescriptor,

  graph?: ShaderGraph

  root?: ShaderPreviewTarget

  previewChannel?: ShaderPreviewChannel

  onShaderSource?: (source: ShaderSource) => void
}
