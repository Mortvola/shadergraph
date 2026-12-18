import type { ShaderRecord } from '../../Types';
import type { ShaderDescriptor } from '../ShaderDescriptor';

// Project shader IDs are positive. Decal retains its existing -1 sentinel.
// These IDs also form part of saved animation tracks and runtime parameter handles.
const properties = [
  { propertyId: 'baseColor', name: 'baseColor', dataType: 'color', value: [1, 1, 1, 1] },
  { propertyId: 'metallic', name: 'metallic', dataType: 'float', value: 0 },
  { propertyId: 'roughness', name: 'roughness', dataType: 'float', value: 0.5 },
] satisfies NonNullable<ShaderDescriptor['properties']>;

export const standardPbr = {
  id: 0,
  name: 'Standard PBR',
  descriptor: {
    properties,
    graphDescriptor: {
      vertex: { nodes: [], edges: [] },
      fragment: {
        nodes: [
          { id: 1, type: 'Display', settings: { model: 'pbr' } },
          ...properties.map(({ name }, i) => ({ id: i + 2, type: 'property' as const, name })),
        ],
        edges: properties.map(({ name }, i) => [
          { id: i + 2, port: name },
          { id: 1, port: name === 'baseColor' ? 'rgb' : name },
        ]),
      },
    },
  },
} satisfies ShaderRecord;

export function standardPbrDefaults() {
  return properties.map(({ propertyId, name, dataType, value }) => ({
    propertyId, name, builtin: false,
    value: { dataType, value: Array.isArray(value) ? [...value] : value },
  }));
}
