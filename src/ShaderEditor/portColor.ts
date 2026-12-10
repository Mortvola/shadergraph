import type { DataType } from '../Renderer/ShaderBuilder/GraphDescriptor';
import { getPreviewWidth } from '../Renderer/ShaderBuilder/Types';

const numericColors = ['#62c9ff', '#6edb8a', '#f4d35e', '#f4a3cf'];

export function getPortColor(type: DataType): string {
  if (type === 'texture2D') {
    return '#ff786f';
  }
  return numericColors[getPreviewWidth(type) - 1] ?? '#b5b9c3';
}
