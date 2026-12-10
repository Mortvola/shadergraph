import type { DataType } from './GraphDescriptor';
import { getPreviewWidth } from './Types';

const numericTypes = ['float', 'vec2f', 'vec3f', 'vec4f'] as const;

export function getNumericType(type: DataType): DataType | undefined {
  return numericTypes[getPreviewWidth(type) - 1];
}

export function convertNumeric(expression: string, source: DataType, target: DataType): [string, DataType] {
  const from = getPreviewWidth(source);
  const to = getPreviewWidth(target);
  if (from === 0 || to === 0) {
    return [expression, source];
  }
  if (from > to) {
    return [`(${expression}).${'xyzw'.slice(0, to)}`, target];
  }
  if (from === to) {
    return [expression, target];
  }
  if (from === 1) {
    return [`${target}(${expression})`, target];
  }
  const padding = ['0.0', '0.0', '0.0', '1.0'].slice(from, to);
  return [`${target}(${[expression, ...padding].join(', ')})`, target];
}
