import type CameraProps from '../Renderer/Properties/CameraProps';
import { validClipRange, type CameraSettings } from '../Renderer/CameraRuntime';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type { MeshGeometry } from './Mesh';
import { resolveBoxDefinition, type BoxDefinition } from '../Renderer/Drawables/Shapes/BoxDefinition';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type LightProps from '../Renderer/Properties/LightProps';
import { ComponentType, type LightPropsInterface } from '../Renderer/Types';
import { cameraProperties, createPropertyRegistry, cubeProperties, lightProperties } from './Components';
import type { ComponentPropertyTarget, ComponentPropertyValue } from '../Scene/Types/Types';

const definitions = createPropertyRegistry();

export function propertyDefinition(component: string, path: readonly string[]) {
  const id = [component, ...path].join('.');
  return definitions.find(component)?.entries.find(entry => entry.id === id);
}

// Property edits cross an asynchronous JSON boundary. Keep a private copy and
// reject non-finite numbers before JSON can silently turn them into null.
export function snapshot<T>(value: T): T {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Expected a finite number');
  if (value === null || typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value, (_, item) => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new TypeError('Expected a finite number');
    return item;
  }));
}

export function propertyValue<T extends ComponentPropertyValue>(
  definition: ReturnType<typeof propertyDefinition>, value: T,
) {
  // Unmigrated components still supply their own descriptor adapters.
  if (!definition) {
    const copy = snapshot(value);
    return { live: copy, stored: copy };
  }
  const stored = definition.codec.encode(value);
  return { live: definition.codec.decode(stored) as T, stored };
}

// Copy only the ancestors of the edited field. An array or record at the
// destination is an atomic value, including when its siblings are inherited.
export function patchProperty(
  source: Record<string, unknown>, path: readonly string[], value: unknown,
): Record<string, unknown> {
  const [key, ...rest] = path;
  if (!rest.length) return { ...source, [key]: value };
  const child = source[key];
  if (child !== undefined && (!child || typeof child !== 'object' || Array.isArray(child))) {
    throw new Error('The saved property path is no longer a group.');
  }
  return { ...source, [key]: patchProperty((child ?? {}) as Record<string, unknown>, rest, value) };
}

// Remove a leaf from confirmed placement data and prune only its empty ancestors.
export function removeProperty(source: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  const [key, ...rest] = path;
  if (!Object.hasOwn(source, key)) return source;
  const result = { ...source };
  if (rest.length) {
    const child = source[key];
    if (!child || typeof child !== 'object' || Array.isArray(child)) {
      throw new Error('The saved property path is no longer a group.');
    }
    const remaining = removeProperty(child as Record<string, unknown>, rest);
    if (Object.keys(remaining).length) {
      result[key] = remaining;
      return result;
    }
  }
  delete result[key];
  return result;
}

export type BoxField = keyof BoxDefinition;

export function boxEditError(owner: MeshProps, key: BoxField, value: number) {
  try {
    const geometry = owner.geometry.settings;
    if (geometry.type !== 'box') return 'This Mesh is no longer a Box.';
    resolveBoxDefinition({ ...geometry, [key]: value });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return error.message;
  }
}

export function boxTarget(key: BoxField) {
  return (owner: MeshProps) => {
    let fallback: Readonly<MeshGeometry> | undefined;
    return {
      path: ['geometry', key],
      validate: (value: number) => !boxEditError(owner, key, value),
      field: {
        get: () => owner.geometry[key].get(),
        get override() { return owner.geometry[key].override; },
        replace: (value: number, override: boolean) => {
          // A repair preview temporarily replaces the fallback for an invalid
          // inherited combination. Restore that surface if the repair is cancelled.
          if (owner.geometryError) fallback = owner.runtime.geometry;
          owner.applyModifications({ geometry: { [key]: value } }, override, false, true);
          if (owner.geometryError && fallback) {
            owner.runtime.setGeometry(fallback);
            fallback = undefined;
          }
        },
      },
    };
  };
}

export function cubeTarget<K extends keyof typeof cubeProperties.fields>(
  props: CubeProps, key: K,
): ComponentPropertyTarget<ReturnType<CubeProps[K]['get']>> {
  type Value = ReturnType<CubeProps[K]['get']>;
  const field = props[key];
  return {
    componentType: ComponentType.Cube,
    owner: props,
    path: [key],
    defaultValue: cubeProperties.fields[key].defaultValue as Value,
    field: {
      get: () => field.get() as Value,
      get override() { return field.override; },
      replace: (value, override) => props.applyModifications({ [key]: value }, override),
    },
  };
}

export function lightTarget<K extends keyof LightPropsInterface>(
  props: LightProps, key: K,
): ComponentPropertyTarget<LightPropsInterface[K]> {
  return {
    componentType: ComponentType.Light,
    owner: props,
    path: [key],
    defaultValue: lightProperties.fields[key].defaultValue as LightPropsInterface[K],
    field: {
      get: () => props[key],
      replace: value => props.replace(key, value),
    },
    validate: value => {
      if (key === 'spotInnerAngle') return Number(value) <= props.spotOuterAngle;
      if (key === 'spotOuterAngle') return Number(value) >= Math.min(props.spotInnerAngle, props.spotOuterAngle);
      return true;
    },
  };
}

export function cameraTarget<K extends keyof CameraSettings>(owner: CameraProps, key: K) {
  const field = owner[key];
  return {
    componentType: ComponentType.Camera, owner, path: [key],
    defaultValue: cameraProperties.fields[key].defaultValue as CameraSettings[K],
    field: {
      get: () => field.get() as CameraSettings[K],
      get override() { return field.override; },
      replace: (value: CameraSettings[K], override: boolean) => owner.applyModifications({ [key]: value }, override),
    },
    validate: (value: CameraSettings[K]) => key === 'fieldOfView' || key === 'orthographicSize'
      || validClipRange({ ...owner.settings, [key]: value }),
  };
}
