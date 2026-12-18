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

const mapBits = { baseColor: 1, metallic: 2, roughness: 4, occlusion: 8, orm: 16 };
export type StandardPbrInput = keyof typeof mapBits;
const separateInputs = ['baseColor', 'metallic', 'roughness', 'occlusion'] as const;
const packedInputs = ['baseColor', 'orm'] as const;
const mapInputs = [...separateInputs, 'orm'] as const;
const maps = mapInputs.map(input => ({
  propertyId: input + 'Map', name: input + 'Map', dataType: 'texture2D' as const, value: null,
}));
const properties = [
  ...factors, ...maps,
  { propertyId: 'mapMode', name: 'mapMode', dataType: 'string', value: 'separate' },
  { propertyId: 'occlusionStrength', name: 'occlusionStrength', dataType: 'float', value: 1 },
] satisfies NonNullable<ShaderDescriptor['properties']>;

// Only active maps affect graph structure. Texture IDs remain material overrides.
function buildDescriptor(mask: number) {
  const fragment: GraphStageDescriptor = {
    nodes: [{ id: 1, type: 'Display', settings: { model: 'pbr' } }],
    edges: [],
  };
  const { nodes, edges } = fragment;
  let nextId = 2;
  function property(name: string): GraphPortDescriptor {
    const id = nextId++;
    nodes.push({ id, type: 'property', name });
    return { id, port: name };
  }

  const samples = new Map<StandardPbrInput, number>();
  for (const input of mapInputs) {
    if (!(mask & mapBits[input])) continue;
    const texture = property(input + 'Map');
    const id = nextId++;
    nodes.push({ id, type: 'SampleTexture', settings: {
      interpretation: standardPbrMaps[input].interpretation,
      addressModeU: 'repeat', addressModeV: 'repeat', minFilter: 'linear', magFilter: 'linear',
    } });
    edges.push([texture, { id, port: 'texture' }]);
    samples.set(input, id);
  }

  function sample(input: Exclude<StandardPbrInput, 'orm'>): GraphPortDescriptor | undefined {
    const packed = samples.get('orm');
    if (packed && input !== 'baseColor') return { id: packed, port: standardPbrMaps.orm.channels[input] };
    const id = samples.get(input);
    if (id) return { id, port: standardPbrMaps[input].channels };
  }

  for (const input of ['baseColor', 'metallic', 'roughness'] as const) {
    let output = property(input);
    const channel = sample(input);
    if (channel) {
      const id = nextId++;
      nodes.push({ id, type: 'Multiply' });
      edges.push([output, { id, port: 'A' }], [channel, { id, port: 'B' }]);
      output = { id, port: 'result' };
    }
    edges.push([output, { id: 1, port: input === 'baseColor' ? 'rgb' : input }]);
  }

  const occlusion = sample('occlusion');
  if (occlusion) {
    const strength = property('occlusionStrength');
    const clamp = nextId++;
    const mix = nextId++;
    nodes.push(
      { id: clamp, type: 'Clamp', portValues: [{ port: 'B', value: 0 }, { port: 'C', value: 1 }] },
      { id: mix, type: 'Lerp', portValues: [{ port: 'A', value: 1 }] },
    );
    edges.push(
      [strength, { id: clamp, port: 'A' }],
      [{ id: clamp, port: 'result' }, { id: mix, port: 'T' }],
      [occlusion, { id: mix, port: 'B' }],
      [{ id: mix, port: 'result' }, { id: 1, port: 'occlusion' }],
    );
  }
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
  const packed = values.find(p => p.name === 'mapMode')?.value.value === 'orm';
  for (const input of packed ? packedInputs : separateInputs) {
    const id = values.find(p => p.name === input + 'Map')?.value.value;
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) mask |= mapBits[input];
  }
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
