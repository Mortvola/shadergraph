import type CubeProps from '../Renderer/Properties/CubeProps';
import type LightProps from '../Renderer/Properties/LightProps';
import { comparer } from 'mobx';
import { ComponentType, type LightPropsInterface } from '../Renderer/Types';
import { createPropertyRegistry, cubeProperties, lightProperties } from './Components';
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

// Legacy controls submit the entire component. Carry only their changes over
// the last confirmed state, keeping arrays atomic and omitted fields sparse.
export function rebaseDescriptor(
  previous: unknown, requested: unknown, saved: unknown, protectedPaths: readonly (readonly string[])[],
): unknown {
  const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  if (!protectedPaths.length) {
    if (comparer.structural(previous, requested)) return saved;
    if (!record(requested) || !record(previous)) return requested;
  }
  const before = record(previous) ? previous : {};
  const next = record(requested) ? requested : {};
  const confirmed = record(saved) ? saved : {};
  const result: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(next), ...Object.keys(confirmed)])) {
    const paths = protectedPaths.filter(path => path[0] === key);
    const value = paths.some(path => path.length === 1)
      ? confirmed[key]
      : rebaseDescriptor(before[key], next[key], confirmed[key], paths.map(path => path.slice(1)));
    if (value !== undefined) result[key] = value;
  }
  return Object.keys(result).length ? result : undefined;
}
