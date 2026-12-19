import { propertyDefinition } from '../../Properties/Editing';
import type {
  probeProperties, cameraProperties, cubeProperties, meshProperties, lightProperties,
  particleProperties, playerProperties, transformProperties,
} from '../../Properties/Components';
import type { ComponentType } from '../../Renderer/Types';
import type ReflectionProbeProps from '../../Renderer/Properties/ReflectionProbeProps';
import type CameraProps from '../../Renderer/Properties/CameraProps';
import type LightProps from '../../Renderer/Properties/LightProps';
import type MeshProps from '../../Renderer/Properties/MeshProps';
import type CubeProps from '../../Renderer/Properties/CubeProps';
import type TransformProps from '../../Renderer/Properties/TransformProps';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type AnimationPlayer from '../../Animation/AnimationPlayer';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { ComponentPropertyTarget, ComponentPropertyValue } from '../../Scene/Types/Types';

type Components = {
  [ComponentType.ReflectionProbe]: [typeof probeProperties, ReflectionProbeProps];
  [ComponentType.Camera]: [typeof cameraProperties, CameraProps];
  [ComponentType.Light]: [typeof lightProperties, LightProps];
  [ComponentType.Mesh]: [typeof meshProperties, MeshProps];
  [ComponentType.Cube]: [typeof cubeProperties, CubeProps];
  [ComponentType.Transform]: [typeof transformProperties, TransformProps];
  [ComponentType.AnimationPlayer]: [typeof playerProperties, AnimationPlayer];
  [ComponentType.ParticleSystem]: [typeof particleProperties, ParticleSystemProps];
};

type Paths<F> = {
  [K in keyof F & string]: F[K] extends { fields: infer G } ? `${K}.${Paths<G>}` : K
}[keyof F & string];

type Leaf<F, P> = P extends `${infer K}.${infer Rest}`
  ? K extends keyof F ? F[K] extends { fields: infer G } ? Leaf<G, Rest> : never : never
  : P extends keyof F ? F[P] : never;

// Authored colors and vectors use mutable number arrays. Their codecs check arity.
type EditorValue<F> = F extends { defaultValue: infer V extends ComponentPropertyValue }
  ? V extends [number, ...number[]] ? number[] : V : never;

export type Presentation<Owner> = {
  label: string;
  tooltip?: string;
  control?: 'number' | 'checkbox' | 'select' | 'color' | 'vector3' | 'custom';
  unit?: string;
  step?: number;
  precision?: number;
  conversion?: { toDisplay(value: number): number; fromDisplay(value: number): number };
  visible?: (owner: Owner) => boolean;
  enabled?: (owner: Owner) => boolean;
};

type Adapter<T extends ComponentPropertyValue> = Pick<ComponentPropertyTarget<T>, 'field' | 'validate'>
  & Partial<Pick<ComponentPropertyTarget<T>, 'owner' | 'componentType' | 'path' | 'defaultValue'>>;

type Definition = NonNullable<ReturnType<typeof propertyDefinition>>;
export type InspectorField<Owner, T extends ComponentPropertyValue> = Readonly<Presentation<Owner> & {
  componentType: keyof Components;
  propertyPath: string;
  definition: Definition;
  target: (owner: Owner, node: SceneNode) => ComponentPropertyTarget<T>;
}>;

// Declare once in the editor. A group is never a field and an atomic codec
// (including a list or curve) cannot be addressed below its schema path.
export function inspectorField<C extends keyof Components, P extends Paths<Components[C][0]['fields']>>(
  componentType: C, propertyPath: P,
  presentation: Presentation<Components[C][1]>,
  adapter: (owner: Components[C][1], path: NoInfer<P>, node: SceneNode) =>
    Adapter<EditorValue<Leaf<Components[C][0]['fields'], P>>>,
) {
  // The registry erases each leaf's codec type. The checked path above
  // identifies the same leaf, including numeric bounds and enum options.
  const definition = propertyDefinition(componentType, propertyPath.split('.')) as
    (Definition & Leaf<Components[C][0]['fields'], P>) | undefined;
  if (!definition) throw new TypeError(`Unknown Inspector field ${componentType}.${propertyPath}`);
  const kind = definition.codec.kind;
  const control = presentation.control ?? (kind === 'boolean' ? 'checkbox' : kind === 'enum' ? 'select'
    : kind === 'number' || kind === 'integer' ? 'number' : kind === 'color' || kind === 'vector3' ? kind : 'custom');
  type Value = EditorValue<Leaf<Components[C][0]['fields'], P>>;
  const target = (owner: Components[C][1], node: SceneNode): ComponentPropertyTarget<Value> => {
    const source = adapter(owner, propertyPath, node);
    if ((source.componentType && source.componentType !== componentType)
      || (source.path && source.path.join('.') !== propertyPath) || (source.owner && source.owner !== owner)) {
      throw new TypeError(`Mismatched editing target for ${componentType}.${propertyPath}`);
    }
    // Each control owns its edit identity, even when two controls use the same property wrapper.
    const { field, validate } = source;
    return {
      owner, componentType, path: definition.path, validate,
      defaultValue: source.defaultValue ?? definition.defaultValue as Value,
      field: {
        get: () => field.get(),
        get override() { return field.override; },
        replace: (value, override) => field.replace(value, override),
      },
    };
  };
  return Object.freeze({ ...presentation, control, componentType, propertyPath, definition, target });
}

// Mixed batches have different value types. Keep each validator paired with
// its own value before handing the entire transaction to the scene.
export function batchChange<T extends ComponentPropertyValue>(target: ComponentPropertyTarget<T>, value: NoInfer<T>) {
  return { ...target, value, validate: () => target.validate?.(value) ?? true };
}

// The scene resolves the inherited value. A control's assignment validator
// can depend on other fields being changed by the same batch.
export function batchRemoveOverride<T extends ComponentPropertyValue>(target: ComponentPropertyTarget<T>) {
  return { ...target, removeOverride: true as const, validate: undefined };
}
