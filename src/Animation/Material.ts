import type { PropertyInterface } from '../Renderer/ShaderBuilder/Types';
import type { ShaderDescriptor } from '../Renderer/shaders/ShaderDescriptor';
import type MaterialRuntime from '../Renderer/Materials/MaterialRuntime';
import type { Authored } from './Bindings';

export type Slot = 'Cube' | 'Mesh' | 'ParticleSystem';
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

export function materialValues(slot: Slot, shaderId: number, shader: ShaderDescriptor, values: PropertyInterface[],
  runtime?: MaterialRuntime) {
  const names = runtime && new Map<MaterialKey, string>();
  const result: Authored = {};
  for (const { field, override } of resolveFields(shader, values)) {
    const key = materialKey(slot, shaderId, field);
    if (!key) continue;
    const value = override?.value.value ?? field.value;
    const channels = typeof value === 'number' ? [value] : Array.isArray(value) ? [...value] : [];
    if (channels.length === labels[field.dataType as Kind].length && channels.every(Number.isFinite)) {
      result[key] = channels;
      names?.set(key, field.name);
    }
  }
  if (names) runtime!.sync(result, names);
  return result;
}

// Only connected graph properties reach fragment uniforms. Vertex uniforms
// are supplied by the drawable and are independent of exposed graph fields.
export function compileUniforms(slot: Slot, shaderId: number, shader: ShaderDescriptor,
  properties: readonly PropertyInterface[]) {
  const plan: { name: string, key: MaterialKey, size: number }[] = [];
  for (const field of shader.properties ?? []) {
    const key = materialKey(slot, shaderId, field);
    if (!key || !properties.some(p => p.name === field.name && p.value.dataType === field.dataType)) continue;
    plan.push({ name: field.name, key, size: labels[field.dataType as Kind].length });
  }
  return plan;
}

// Retain complete uniform values per owner because the pipeline view is shared
// scratch space. Compare effective channels even when the same pose is resubmitted.
export class UniformValues {
  readonly values: Record<string, unknown>;
  private readonly plan: ReturnType<typeof compileUniforms>;
  private revision = -1;
  private defaultsRevision = -1;
  active = false;
  dirty = true;

  constructor(plan: ReturnType<typeof compileUniforms>, defaults: Record<string, unknown>) {
    this.plan = plan;
    this.values = { ...defaults };
    for (const { name, size } of plan) if (size > 1) this.values[name] = new Array<number>(size);
  }

  update(runtime: MaterialRuntime, defaults: Record<string, unknown>, defaultsRevision = 0) {
    if (this.revision === runtime.revision && this.defaultsRevision === defaultsRevision) return;
    // Graph constants outside the animation plan can change in the editor.
    // Their detached defaults are replaced on edit, never mutated in place.
    if (this.defaultsRevision !== defaultsRevision) {
      for (const name in defaults) {
        if (this.values[name] === defaults[name] || this.plan.some(field => field.name === name)) continue;
        this.values[name] = defaults[name];
        this.dirty = true;
      }
    }
    this.defaultsRevision = defaultsRevision;
    this.revision = runtime.revision;
    this.active = false;
    for (const { key, name, size } of this.plan) {
      const pose = runtime.pose?.[key];
      const live = runtime.writes && !runtime.pinned ? runtime.override(key) : undefined;
      if (pose || live) this.active = true;
      if (size === 1) {
        const next = pose?.[0] ?? live?.[0] ?? defaults[name];
        if (this.values[name] !== next) {
          this.values[name] = next;
          this.dirty = true;
        }
      } else {
        const mask = runtime.masks?.[key] ?? 15;
        const row = this.values[name] as number[];
        const base = defaults[name] as readonly number[];
        for (let i = 0; i < size; i++) {
          const next = pose && (mask & (1 << i)) ? pose[i] : live?.[i] ?? base[i];
          if (row[i] !== next) {
            row[i] = next;
            this.dirty = true;
          }
        }
      }
    }
  }
}
