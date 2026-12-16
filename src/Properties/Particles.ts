import { animated, particleAnimation } from './Animation';
import {
  assetReference, codec, collection, color, defineComponent, enumeration, field, flag, group,
  numeric, optional, record, vector3, type Codec, type OverridesOf, type ValuesOf,
} from './Schema';
import {
  PARTICLE_SYSTEM_DEFAULTS, PARTICLE_VALUE_DEFAULTS, PARTICLE_VALUE_3D_DEFAULT, SHAPE_DEFAULTS,
  PSColorType, PSValueType, RenderAlignment, RenderMode, ShapeType, SpaceType,
  type PSValueDescriptor, type PSValue3DDescriptor, type PSColorDescriptor, type BurstDescriptor,
} from '../Renderer/ParticleSystem/Types';

const live = { scriptReadable: true, scriptWritable: true } as const;
function options<T extends string>(values: T[]) {
  return enumeration(values[0], ...values.slice(1));
}

const number = numeric();
const unit = numeric(0, 1);
const positive = numeric(Number.MIN_VALUE);
function count(input: unknown) {
  const value = number.decode(input);
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Expected a nonnegative integer');
  return value;
}
const integer = codec('integer', count, count);

function tuple<T, N extends 2 | 3>(item: Codec<T>, length: N) {
  type Tuple = N extends 2 ? [T, T] : [T, T, T];
  function copy(input: unknown): Tuple {
    if (!Array.isArray(input) || input.length !== length) throw new TypeError('Expected ' + length + ' entries');
    return Array.from(input, value => item.decode(value)) as Tuple;
  }
  return codec('tuple', copy, copy);
}

const handle = record({ x: number, y: number });
const point = record({
  id: optional(integer), x: unit, y: number, leftCtrl: optional(handle), rightCtrl: optional(handle),
});
const points = collection(point);
function curvePoints(input: unknown) {
  const values = points.decode(input);
  if (!values.length) throw new TypeError('Expected curve points');
  return values.map((p, index) => ({
    ...p, id: p.id ?? index, leftCtrl: p.leftCtrl ?? { x: -0.1, y: 0 }, rightCtrl: p.rightCtrl ?? { x: 0.1, y: 0 },
  }));
}
const curve = record({ points: codec('points', curvePoints, curvePoints) });
const styles = options(Object.values(PSValueType));
const scalarRecord = record({
  type: optional(styles), value: optional(tuple(number, 2)),
  curve: optional(tuple(curve, 2)), curveRange: optional(tuple(number, 2)),
});

// Older curves may supply just one curve and omit point IDs or handles.
// Keep the compact representation on disk and copy every nested array.
function scalarValue(input: unknown): PSValueDescriptor {
  if (input && typeof input === 'object' && 'curve' in input
    && Array.isArray(input.curve) && input.curve.length === 1) {
    input = { ...input, curve: [input.curve[0], { points: [{ x: 0, y: 1 }, { x: 1, y: 1 }] }] };
  }
  return scalarRecord.decode(input);
}
const scalar = codec('distribution', scalarValue, scalarValue);
const vector: Codec<PSValue3DDescriptor> = record({
  separateAxes: flag, type: styles, values: tuple(scalar, 3),
});
const gradient = record({
  alphaKeys: collection(record({ id: integer, position: unit, value: unit })),
  colorKeys: collection(record({ id: integer, position: unit, value: vector3 })),
});
const tint: Codec<PSColorDescriptor> = record({
  type: options(Object.values(PSColorType)), color: tuple(color, 2), gradients: tuple(gradient, 2),
});
const burst = record({
  time: numeric(0), count: optional(scalar), cycles: integer, interval: optional(positive), probability: unit,
});
function burstList(input: unknown): BurstDescriptor[] {
  if (!Array.isArray(input)) throw new TypeError('Expected bursts');
  return Array.from(input, row => {
    const value = burst.decode(row);
    return { ...value, count: value.count };
  });
}

const white = {
  alphaKeys: [0, 1].map(id => ({ id, position: id, value: 1 })),
  colorKeys: [0, 1].map(id => ({ id, position: id, value: [1, 1, 1] })),
};
const defaultColor: PSColorDescriptor = {
  type: PSColorType.Constant, color: [[1, 1, 1, 1], [1, 1, 1, 1]], gradients: [white, white],
};
const defaults = PARTICLE_SYSTEM_DEFAULTS;
const shape = SHAPE_DEFAULTS;
const moduleEnabled = field(flag, false, live);
const vectorField = field(vector, PARTICLE_VALUE_3D_DEFAULT, live);
const colorField = field(tint, defaultColor, live);

export const particleProperties = defineComponent('ParticleSystem', {
  duration: field(positive, defaults.duration, live),
  startDelay: field(numeric(0), defaults.startDelay, live),
  loop: field(flag, defaults.loop, live),
  maxPoints: field(integer, defaults.maxPoints, live),
  space: field(options(Object.values(SpaceType)), defaults.space, live),
  lifetime: field(scalar, PARTICLE_VALUE_DEFAULTS.lifetime, animated(particleAnimation.lifetime)),
  startSpeed: field(scalar, PARTICLE_VALUE_DEFAULTS.startSpeed, animated(particleAnimation.startSpeed)),
  gravityModifier: field(scalar, PARTICLE_VALUE_DEFAULTS.gravityModifier, animated(particleAnimation.gravityModifier)),
  startSize: vectorField,
  startRotation: vectorField,
  startColor: colorField,
  emissions: group({
    enabled: field(flag, true, live),
    rate: field(numeric(0), 2, animated(particleAnimation.rate)),
    bursts: field(codec('bursts', burstList, burstList), [], live),
  }),
  shape: group({
    enabled: field(flag, shape.enabled, live),
    type: field(options(Object.values(ShapeType)), shape.type, live),
    cone: group({
      angle: field(number, shape.cone.angle, live), originRadius: field(numeric(0), shape.cone.originRadius, live),
    }),
    // The two stored hemisphere flags identify the shape, not an editable option.
    sphere: group({ radius: field(numeric(0), shape.sphereRadius, live), hemisphere: field(flag, false) }),
    hemisphere: group({ radius: field(numeric(0), shape.sphereRadius, live), hemisphere: field(flag, true) }),
  }),
  lifetimeSize: group({ enabled: moduleEnabled, size: vectorField }),
  lifetimeRotation: group({ enabled: moduleEnabled, angularVelocity: vectorField }),
  lifetimeVelocity: group({ enabled: moduleEnabled, speedModifier: field(scalar, {}, live) }),
  lifetimeColor: group({ enabled: moduleEnabled, color: colorField }),
  collision: group({ enabled: moduleEnabled, bounce: field(unit, 1, live), dampen: field(unit, 0, live) }),
  renderer: group({
    enabled: field(flag, defaults.rendererEnabled, live),
    mode: field(options(Object.values(RenderMode)), RenderMode.Billboard, live),
    renderAlignment: field(options(Object.values(RenderAlignment)), RenderAlignment.View, live),
    materialId: field(optional(assetReference('Material')), undefined, live),
    meshId: field(optional(assetReference('Model')), undefined, live),
  }),
});
export type ParticleValues = ValuesOf<typeof particleProperties>;
export type ParticlePatch = OverridesOf<typeof particleProperties>;
