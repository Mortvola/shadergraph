import { ComponentType, type LightPropsInterface } from '../Renderer/Types';
import { createPropertyRegistry, lightProperties } from './Components';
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

export function lightTarget<K extends keyof LightPropsInterface>(
  props: LightPropsInterface, key: K,
): ComponentPropertyTarget<LightPropsInterface[K]> {
  return {
    componentType: ComponentType.Light,
    owner: props,
    path: [key],
    defaultValue: lightProperties.fields[key].defaultValue as LightPropsInterface[K],
    field: {
      get: () => props[key],
      replace: value => { props[key] = value; },
    },
    validate: value => {
      if (key === 'spotInnerAngle') return Number(value) <= props.spotOuterAngle;
      if (key === 'spotOuterAngle') return Number(value) >= Math.min(props.spotInnerAngle, props.spotOuterAngle);
      return true;
    },
  };
}
