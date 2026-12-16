import {
  assetReference, codec, collection, color, defineComponent, enumeration, field, flag, group, nullable,
  numeric, optional, PropertyRegistry, record, text, vector3,
} from './Schema';
import { defaultPointShadowDistance, minPointShadowDistance } from '../Renderer/PointShadowSettings';
import type { Machine } from '../Animation/Machine';

const live = { scriptReadable: true, scriptWritable: true } as const;
const animated = { ...live, animatable: true } as const;
const maxFloat = 3.4028234663852886e38;
export const lightProperties = defineComponent('Light', {
  lightType: field(enumeration('point', 'directional', 'spot'), 'point', live),
  castShadows: field(flag, true, live),
  pointCastShadows: field(flag, false, live),
  pointShadowDistance: field(numeric(minPointShadowDistance, maxFloat), defaultPointShadowDistance, live),
  spotCastShadows: field(flag, false, live),
  spotRange: field(numeric(0.1, maxFloat), 10, animated),
  spotInnerAngle: field(numeric(0, 179), 30, animated),
  spotOuterAngle: field(numeric(1, 179), 60, animated),
  color: field(color, [1, 1, 1, 1], animated),
  constant: field(numeric(), 1, animated),
  linear: field(numeric(), 0.09, animated),
  quadratic: field(numeric(), 0.032, animated),
});

export const transformProperties = defineComponent('Transform', {
  enabled: field(flag, true, animated),
  translate: field(vector3, [0, 0, 0], animated),
  rotate: field(vector3, [0, 0, 0], animated),
  scale: field(vector3, [1, 1, 1], animated),
});

export const cubeProperties = defineComponent('Cube', {
  castShadows: field(flag, true, live),
  materialId: field(optional(assetReference('Material', { allowZero: true })), undefined, live),
});

const clipId = assetReference('AnimationClip');
const clips = collection(record({ alias: text, clipId }));
function assignments(input: unknown) {
  const entries = clips.decode(input);
  const aliases = new Set<string>();
  for (const { alias } of entries) {
    if (!alias.trim() || aliases.has(alias)) throw new TypeError('Expected unique nonempty clip aliases');
    aliases.add(alias);
  }
  return entries;
}

const machine = record({
  enabled: flag, entry: text,
  states: collection(record({ id: text, name: text, clipId, x: numeric(), y: numeric() })),
  transitions: collection(record({
    from: text, to: text, fade: numeric(0),
    condition: optional(record({
      parameter: text, op: enumeration('>', '>=', '<', '<=', '==', '!='), value: numeric(),
    })),
  })),
  parameters: collection(record({ id: text, name: text, value: numeric() })),
  layers: collection(record({ clipId, weight: numeric(0, 1) })),
});

export const playerProperties = defineComponent('AnimationPlayer', {
  clips: field(codec('collection', assignments, assignments), [], { scriptReadable: true }),
  autoplay: field(nullable(text), null, { scriptReadable: true }),
  speed: field(numeric(Number.MIN_VALUE), 1, live),
  machine: field(optional<Machine, Machine>(machine), undefined, { overridable: false, scriptReadable: true }),
});

// Only the migrated fields are projected here. Bursts and other modules keep their existing codecs.
export const particleProperties = defineComponent('ParticleSystem', {
  emissions: group({
    enabled: field(flag, true),
    rate: field(numeric(0), 2, { animatable: true, scriptReadable: true, scriptWritable: true }),
  }),
});
export const { enabled: emissionsEnabled, rate: emissionRate } = particleProperties.fields.emissions.fields;

export function createPropertyRegistry() {
  const registry = new PropertyRegistry();
  registry.register(lightProperties);
  registry.register(cubeProperties);
  registry.register(transformProperties);
  registry.register(playerProperties);
  registry.register(particleProperties);
  return registry;
}
