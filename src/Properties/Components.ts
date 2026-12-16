import { animated, lightAnimation, transformAnimation } from './Animation';
import {
  assetReference, codec, collection, color, defineComponent, enumeration, field, flag, nullable,
  numeric, optional, PropertyRegistry, record, text, vector3,
} from './Schema';
import { defaultPointShadowDistance, minPointShadowDistance } from '../Renderer/PointShadowSettings';
import { particleProperties } from './Particles';
import type { Machine } from '../Animation/Machine';

const live = { scriptReadable: true, scriptWritable: true } as const;
const maxFloat = 3.4028234663852886e38;
export const lightProperties = defineComponent('Light', {
  lightType: field(enumeration('point', 'directional', 'spot'), 'point', live),
  castShadows: field(flag, true, live),
  pointCastShadows: field(flag, false, live),
  pointShadowDistance: field(numeric(minPointShadowDistance, maxFloat), defaultPointShadowDistance, live),
  spotCastShadows: field(flag, false, live),
  spotRange: field(numeric(0.1, maxFloat), 10, animated(lightAnimation.spotRange)),
  spotInnerAngle: field(numeric(0, 179), 30, animated(lightAnimation.spotInnerAngle)),
  spotOuterAngle: field(numeric(1, 179), 60, animated(lightAnimation.spotOuterAngle)),
  color: field(color, [1, 1, 1, 1], animated(lightAnimation.color)),
  constant: field(numeric(), 1, animated(lightAnimation.constant)),
  linear: field(numeric(), 0.09, animated(lightAnimation.linear)),
  quadratic: field(numeric(), 0.032, animated(lightAnimation.quadratic)),
});

export const transformProperties = defineComponent('Transform', {
  enabled: field(flag, true, animated(transformAnimation.enabled)),
  translate: field(vector3, [0, 0, 0], animated(transformAnimation.translate)),
  rotate: field(vector3, [0, 0, 0], animated(transformAnimation.rotate)),
  scale: field(vector3, [1, 1, 1], animated(transformAnimation.scale)),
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

export { particleProperties };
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
