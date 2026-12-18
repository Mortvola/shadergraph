import type { GraphStageDescriptor, GraphPortDescriptor } from '../../ShaderBuilder/GraphDescriptor';
import type { PropertyInterface } from '../../ShaderBuilder/Types';
import { standardPbrMaps } from '../../Textures/TextureInterpretation';
import type { ShaderRecord } from '../../Types';
import type { ShaderDescriptor } from '../ShaderDescriptor';

// Project shader IDs are positive. Decal retains its existing -1 sentinel.
// These IDs also form part of saved animation tracks and runtime parameter handles.
const factors = [
  { propertyId: 'baseColor', name: 'baseColor', dataType: 'color', value: [1, 1, 1, 1] },
  { propertyId: 'metallic', name: 'metallic', dataType: 'float', value: 0 },
  { propertyId: 'roughness', name: 'roughness', dataType: 'float', value: 0.5 },
] satisfies NonNullable<ShaderDescriptor['properties']>;

const mapInputs = ['baseColor', 'metallic', 'roughness'] as const;
export type StandardPbrInput = typeof mapInputs[number];
const maps = mapInputs.map(input => ({
  propertyId: input + 'Map', name: input + 'Map', dataType: 'texture2D' as const, value: null,
}));
const properties = [...factors, ...maps];

// Only map presence affects graph structure. Texture IDs remain material overrides.
function buildDescriptor(mask: number) {
  const fragment: GraphStageDescriptor = {
    nodes: [{ id: 1, type: 'Display', settings: { model: 'pbr' } }],
    edges: [],
  };
  mapInputs.forEach((input, index) => {
    const id = 2 + index;
    fragment.nodes.push({ id, type: 'property', name: input });
    let output: GraphPortDescriptor = { id, port: input };
    if (mask & (1 << index)) {
      const map = maps[index].name;
      const { interpretation, channels } = standardPbrMaps[input];
      const texture = 2 + mapInputs.length + index * 3;
      const sample = texture + 1;
      const product = texture + 2;
      fragment.nodes.push(
        { id: texture, type: 'property', name: map },
        { id: sample, type: 'SampleTexture', settings: {
          interpretation, addressModeU: 'repeat', addressModeV: 'repeat', minFilter: 'linear', magFilter: 'linear',
        } },
        { id: product, type: 'Multiply' },
      );
      fragment.edges.push(
        [{ id: texture, port: map }, { id: sample, port: 'texture' }],
        [output, { id: product, port: 'A' }],
        [{ id: sample, port: channels }, { id: product, port: 'B' }],
      );
      output = { id: product, port: 'result' };
    }
    fragment.edges.push([output, { id: 1, port: input === 'baseColor' ? 'rgb' : input }]);
  });
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment } };
}

export const standardPbr = {
  id: 0,
  name: 'Standard PBR',
  descriptor: buildDescriptor(0),
} satisfies ShaderRecord;

const variants = new Map<number, ShaderDescriptor>([[0, standardPbr.descriptor]]);

export function standardPbrDescriptor(values: PropertyInterface[] = []) {
  let mask = 0;
  maps.forEach(({ name }, index) => {
    const id = values.find(p => p.name === name)?.value.value;
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) mask |= 1 << index;
  });
  let descriptor = variants.get(mask);
  if (!descriptor) {
    descriptor = buildDescriptor(mask);
    variants.set(mask, descriptor);
  }
  return descriptor;
}

export function standardPbrDefaults() {
  return properties.map(({ propertyId, name, dataType, value }) => ({
    propertyId, name, builtin: false,
    value: { dataType, value: Array.isArray(value) ? [...value] : value },
  }));
}
