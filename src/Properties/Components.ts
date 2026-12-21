import { animated, cameraAnimation, lightAnimation, physicalDomains, transformAnimation } from './Animation';
import {
  assetReference, collection, color, defineComponent, enumeration, field, flag, nullable,
  numeric, optional, PropertyRegistry, record, text, vector3,
} from './Schema';
import { defaultPointShadowDistance, minPointShadowDistance } from '../Renderer/PointShadowSettings';
import { meshProperties } from './Mesh';
import { particleProperties } from './Particles';
import type { Machine } from '../Animation/Machine';

const live = { scriptReadable: true, scriptWritable: true } as const;
const maxFloat = 3.4028234663852886e38;

function physicalField<K extends keyof typeof physicalDomains>(key: K) {
  const { min, max, base } = physicalDomains[key];
  return field(numeric(min, max), base, animated(lightAnimation[key]));
}

export const lightProperties = defineComponent('Light', {
  lightingMode: field(enumeration('Legacy', 'Physical'), 'Legacy'),
  luminousFlux: physicalField('luminousFlux'),
  illuminance: physicalField('illuminance'),
  sourceRadius: physicalField('sourceRadius'),
  useTemperature: field(flag, false, live),
  temperatureK: physicalField('temperatureK'),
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
  static: field(flag, false),
  translate: field(vector3, [0, 0, 0], animated(transformAnimation.translate)),
  rotate: field(vector3, [0, 0, 0], animated(transformAnimation.rotate)),
  scale: field(vector3, [1, 1, 1], animated(transformAnimation.scale)),
});

function cameraField<K extends keyof typeof cameraAnimation>(key: K) {
  const animation = cameraAnimation[key];
  return field(numeric(animation.min, animation.max), animation.base, animated(animation));
}

// Leave headroom for reciprocals, aspect scaling and float32 projection coefficients.
export const cameraProperties = defineComponent('Camera', {
  exposureMode: field(enumeration('Manual', 'Automatic'), 'Manual', live),
  exposureEV: cameraField('exposureEV'),
  whiteBalanceK: cameraField('whiteBalanceK'),
  tint: cameraField('tint'),
  toneMapping: field(enumeration('None', 'Reinhard Shoulder'), 'None', live),
  colorPipeline: field(enumeration('Legacy', 'Linear HDR'), 'Legacy', live),
  projection: field(enumeration('Perspective', 'Orthographic'), 'Perspective', live),
  fieldOfView: field(numeric(1, 179), 45, live),
  orthographicSize: field(numeric(1e-20, 1e20), 5, live),
  nearClip: field(numeric(-1e20, 1e20), 0.1, live),
  farClip: field(numeric(-1e20, 1e20), 1000, live),
});

export const probeProperties = defineComponent('ReflectionProbe', {
  enabled: field(flag, true),
  sizeX: field(numeric(1e-6, 1e20), 5),
  sizeY: field(numeric(1e-6, 1e20), 3),
  sizeZ: field(numeric(1e-6, 1e20), 5),
  fadeDistance: field(numeric(0, 1e20), 0.3),
  intensity: field(numeric(0, 1e20), 1),
});

export const cubeProperties = defineComponent('Cube', {
  castShadows: field(flag, true, live),
  materialId: field(optional(assetReference('Material', { allowZero: true })), undefined, live),
});

const clipId = assetReference('AnimationClip');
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
  autoplay: field(nullable(clipId), null, { scriptReadable: true }),
  speed: field(numeric(Number.MIN_VALUE), 1, live),
  machine: field(optional<Machine, Machine>(machine), undefined, { overridable: false, scriptReadable: true }),
});

export { meshProperties, particleProperties };
export const { enabled: emissionsEnabled, rate: emissionRate } = particleProperties.fields.emissions.fields;

export function createPropertyRegistry() {
  const registry = new PropertyRegistry();
  registry.register(lightProperties);
  registry.register(cameraProperties);
  registry.register(probeProperties);
  registry.register(cubeProperties);
  registry.register(meshProperties);
  registry.register(transformProperties);
  registry.register(playerProperties);
  registry.register(particleProperties);
  return registry;
}
