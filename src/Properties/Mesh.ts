import { defaultBoxDefinition as box, resolveBoxDefinition, validateBevelSegments }
  from '../Renderer/Drawables/Shapes/BoxDefinition';
import {
  assetReference, codec, defineComponent, enumeration, field, flag, group, numeric, optional,
  type ValuesOf,
} from './Schema';

const dimension = numeric(Number.MIN_VALUE);
const segments = codec('integer', validateBevelSegments, validateBevelSegments);

const live = { scriptReadable: true, scriptWritable: true } as const;
const schema = defineComponent('Mesh', {
  geometry: group({
    type: field(enumeration('box'), 'box'),
    width: field(dimension, box.width),
    height: field(dimension, box.height),
    depth: field(dimension, box.depth),
    bevelRadius: field(numeric(0), box.bevelRadius),
    bevelSegments: field(segments, box.bevelSegments),
  }),
  materialId: field(optional(assetReference('Material', { allowZero: true })), undefined, live),
  castShadows: field(flag, true, live),
});

export type MeshSettings = ValuesOf<typeof schema>;
export type MeshGeometry = MeshSettings['geometry'];

// Sparse overrides are validated as individual leaves. Only a complete definition
// has enough information to check the radius against the dimensions and detail.
export const meshProperties = Object.freeze({
  ...schema,
  decode(input?: unknown) {
    const settings = schema.decode(input);
    resolveBoxDefinition(settings.geometry);
    return settings;
  },
  encode(settings: MeshSettings) {
    const descriptor = schema.encode(settings);
    resolveBoxDefinition(descriptor.geometry);
    return descriptor;
  },
});
