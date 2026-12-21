import { defaultExtrusionDefinition, resolveExtrusionDefinition } from './ExtrusionDefinition';
import { defaultSweepDefinition, resolveSweepDefinition } from './SweepDefinition';
import { extrusion, sweep } from './extrusion';
import { lathe } from './lathe';
import { defaultLatheDefinition, latheIdentity, resolveLatheDefinition } from './LatheDefinition';
import { capsule, defaultCapsuleDefinition, resolveCapsuleDefinition } from './capsule';
import { box, defaultBoxDefinition, resolveBoxDefinition } from './box';
import { cylinder, defaultCylinderDefinition, resolveCylinderDefinition } from './cylinder';
import { cone, defaultConeDefinition, resolveConeDefinition } from './cone';
import { sphere, defaultSphereDefinition, resolveSphereDefinition } from './sphere';
import type { GeometryData } from '../Geometry';

// The runtime catalog has no editor or property-system dependencies. Each
// definition owns its parameter order, including the order used for identity.
export function defineShape<const T extends string, P extends object>(
  type: T, defaults: P, resolve: (input: Readonly<P>) => P, build: (input: Readonly<P>) => GeometryData,
  identity?: (resolved: Readonly<P>) => string,
) {
  const keys = Object.freeze(Object.keys(defaults) as (keyof P & string)[]);
  if (!identity && keys.some(k => typeof defaults[k] === 'object')) {
    throw new TypeError('Structured mesh parameters require an explicit identity');
  }
  const initial = Object.freeze({ type, ...defaults });
  function checkType(input: { type: string }): asserts input is P & { type: T } {
    if (input.type !== type) throw new TypeError('Mismatched mesh shape');
    for (const key of keys) {
      if (!Object.hasOwn(input, key)) throw new TypeError('Missing ' + type + ' property ' + key);
    }
  }
  return Object.freeze({
    type, defaults: initial, keys,
    resolve(input: { type: string }) {
      checkType(input);
      for (const key of Object.keys(input)) {
        if (!Object.hasOwn(initial, key)) throw new TypeError('Unknown ' + type + ' property ' + key);
      }
      const values = resolve(input);
      const geometry = Object.freeze({ ...values, type });
      // Exact, round-trippable numeric values. Compare only resolved inputs,
      // so constrained radii and inactive detail levels share an identity.
      const key = identity ? type + ':' + identity(values) : [type, ...keys.map(k => geometry[k])].join(':');
      return { geometry, key };
    },
    build(input: { type: string }) {
      checkType(input);
      return build(input);
    },
  });
}

export const shapes = Object.freeze({
  box: defineShape('box', defaultBoxDefinition, input => {
    const { bevelRadius, bevelSegments } = resolveBoxDefinition(input);
    return { ...input, bevelRadius, bevelSegments };
  }, box),
  cylinder: defineShape('cylinder', defaultCylinderDefinition, resolveCylinderDefinition, cylinder),
  cone: defineShape('cone', defaultConeDefinition, resolveConeDefinition, cone),
  sphere: defineShape('sphere', defaultSphereDefinition, resolveSphereDefinition, sphere),
  capsule: defineShape('capsule', defaultCapsuleDefinition, resolveCapsuleDefinition, capsule),
  extrusion: defineShape('extrusion', defaultExtrusionDefinition, resolveExtrusionDefinition, extrusion,
    definition => JSON.stringify(definition)),
  sweep: defineShape('sweep', defaultSweepDefinition, resolveSweepDefinition, sweep,
    definition => JSON.stringify(definition)),
  lathe: defineShape('lathe', defaultLatheDefinition, resolveLatheDefinition, lathe, latheIdentity),
});
