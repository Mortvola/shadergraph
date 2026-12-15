import type { PropertyInterface } from '../Renderer/ShaderBuilder/Types';
import type { ShaderDescriptor } from '../Renderer/shaders/ShaderDescriptor';
import type { Authored } from './Bindings';

export type Slot = 'Cube' | 'ParticleSystem';
export const labels = {
  float: ['Value'], vec2f: ['X', 'Y'], vec3f: ['X', 'Y', 'Z'], vec4f: ['X', 'Y', 'Z', 'W'],
  color: ['R', 'G', 'B', 'A'],
};
type Kind = keyof typeof labels;
export type MaterialKey = `material:${Slot}:${number}:${Kind}:${string}`;
type Field = NonNullable<ShaderDescriptor['properties']>[number];

// Existing projects get a deterministic ID before their first shader save.
// It retains the original name so a legacy material can still supply its value.
export function fieldId(field: { propertyId?: string, name: string }) {
  return field.propertyId ?? 'legacy_' + field.name;
}

export function resolveFields(shader: ShaderDescriptor, values: PropertyInterface[]) {
  const fields = shader.properties ?? [];
  return fields.map(field => {
    const id = fieldId(field);
    const override = values.find(item => fieldId(item) === id && item.value.dataType === field.dataType);
    return { field, override };
  });
}

export function materialKey(slot: Slot, shaderId: number, field: Field): MaterialKey | undefined {
  if (!Object.hasOwn(labels, field.dataType)) return;
  return `material:${slot}:${shaderId}:${field.dataType as Kind}:${fieldId(field)}`;
}

export function materialValues(slot: Slot, shaderId: number, shader: ShaderDescriptor, values: PropertyInterface[]) {
  const result: Authored = {};
  for (const { field, override } of resolveFields(shader, values)) {
    const key = materialKey(slot, shaderId, field);
    if (!key) continue;
    const value = override?.value.value ?? field.value;
    const channels = typeof value === 'number' ? [value] : Array.isArray(value) ? [...value] : [];
    if (channels.length === labels[field.dataType as Kind].length && channels.every(Number.isFinite)) {
      result[key] = channels;
    }
  }
  return result;
}

export function overrides(slot: Slot, shaderId: number, shader: ShaderDescriptor, pose?: Authored) {
  if (!pose) return;
  let result: Record<string, number | readonly number[]> | undefined;
  for (const field of shader.properties ?? []) {
    const key = materialKey(slot, shaderId, field);
    const values = key && pose[key];
    if (!values) continue;
    result ??= {};
    result[field.name] = field.dataType === 'float' ? values[0] : values;
  }
  return result;
}
