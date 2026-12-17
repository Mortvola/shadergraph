import { meshProperties, meshDefaults, type MeshShape } from './Mesh';
import { particleProperties } from './Particles';
import { comparer } from 'mobx';
import { ComponentType } from '../Renderer/Types';
import type ModifierNode from '../Scene/Types/ModifierNode';
import type SceneNode from '../Scene/Types/SceneNode';

export type ModifierEntry = { modifier: ModifierNode; node?: SceneNode; paths?: Set<number> };

// The outermost modifier owns the editable overrides. An attachment skips
// the instance it attaches to and belongs to its containing scene.
export function modifierChain(start?: SceneNode): ModifierEntry[] {
  const entries: ModifierEntry[] = [];
  for (let node = start; node; node = node.parentModifierNode?.parent ?? node.parent) {
    if (node.modifierNode) entries.push({ modifier: node.modifierNode, node });
  }
  return entries.reverse();
}

// Both expansion and subsequent edits use the same relative addresses.
// Apply the innermost prefab first and the editable placement last.
export function inheritanceLayers(id: number, chain: readonly ModifierEntry[]) {
  const layers = [];
  let pathId = id;
  for (let index = chain.length - 1; index >= 0; index--) {
    const entry = chain[index];
    layers.push({ entry, index, pathId, local: index === 0 });
    pathId ^= entry.modifier.id;
  }
  return layers;
}

export function placementLayers(node: SceneNode) {
  return inheritanceLayers(node.id, modifierChain(node));
}

export function layerPath(node: SceneNode, modifier: ModifierNode) {
  const layer = placementLayers(node).find(({ entry }) =>
    entry.modifier.id === modifier.id && entry.modifier.sceneId === modifier.sceneId);
  if (!layer) throw new Error('The prefab modifier no longer owns this placement.');
  return layer.pathId;
}

// Only groups split into independently overridable fields. Curves, colors,
// vector distributions and transform channels are atomic.
type ResolvedField = { value: unknown; local: boolean; inherited?: unknown };
type Fields = Map<string, ResolvedField>;

export function resolveFields(type: ComponentType, base: unknown, layers: ReturnType<typeof inheritanceLayers>) {
  const fields: Fields = new Map();
  function apply(value: unknown, local: boolean, path = '') {
    if (value === undefined) return;
    if (type === ComponentType.Mesh && path === 'geometry' && value && typeof value === 'object'
      && Object.hasOwn(value, 'type')) {
      // A typed group replaces the inner shape. Untyped layers remain sparse.
      for (const key of fields.keys()) if (key.startsWith('geometry.')) fields.delete(key);
    }
    const nested = (type === ComponentType.ParticleSystem && particleProperties.isGroup(path))
      || (type === ComponentType.Mesh && meshProperties.isGroup(path));
    if (type !== ComponentType.Self && (!path || nested)) {
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) apply(child, local, path ? path + '.' + key : key);
      }
      return;
    }
    fields.set(path, { value, local, inherited: local ? fields.get(path)?.value : undefined });
  }
  apply(base, false);
  for (const { entry, pathId, local } of layers) {
    apply(entry.modifier.modifications.get(pathId)?.sceneObject[type], local);
  }
  return fields;
}

export function* changedFields(
  before: Fields, after: Fields, fallback: (path: string) => unknown, type: ComponentType,
) {
  const shape = after.get('geometry.type');
  const defaults = type === ComponentType.Mesh ? meshDefaults(shape?.value as MeshShape | undefined) : undefined;
  const replace = defaults && !comparer.structural(before.get('geometry.type'), shape);
  if (replace) {
    // Publish the whole new group, including parameters shared by both types.
    // Skip retired leaves and keep unrelated live placement values intact.
    for (const [key, initial] of Object.entries(defaults)) {
      const path = 'geometry.' + key;
      const next = after.get(path);
      yield { path, value: next?.value ?? initial, local: next?.local ?? shape?.local ?? false };
    }
  }
  const initial = (path: string) => {
    if (defaults && path.startsWith('geometry.')) {
      return defaults[path.slice('geometry.'.length) as keyof typeof defaults];
    }
    return fallback(path);
  };
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    if (replace && path.startsWith('geometry.')) continue;
    const previous = before.get(path);
    const current = after.get(path);
    const local = current?.local ?? false;
    const value = current ? current.value : initial(path);
    const oldValue = previous ? previous.value : initial(path);
    if ((previous?.local ?? false) === local && comparer.structural(oldValue, value)) {
      continue;
    }
    yield { path, value, local };
  }
}

export type FieldUpdate = { path: string; value: unknown; local: boolean };

// Materialize only fields supplied by modifiers. Component constructors have
// already applied the definition and its defaults. Keep the parent value
// underneath a local override so an explicit removal can restore it.
export function* resolvedOverrides(layers: ReturnType<typeof inheritanceLayers>, only?: ComponentType) {
  const types = new Set<ComponentType>();
  for (const { entry, pathId } of layers) {
    const mods = entry.modifier.modifications.get(pathId);
    if (!mods) continue;
    for (const key of Object.keys(mods.sceneObject)) {
      if (!only || key === only) types.add(key as ComponentType);
    }
  }
  for (const type of types) {
    const updates: FieldUpdate[] = [];
    for (const [path, field] of resolveFields(type, undefined, layers)) {
      if (field.local && field.inherited !== undefined) {
        updates.push({ path, value: field.inherited, local: false });
      }
      updates.push({ path, value: field.value, local: field.local });
    }
    yield { type, updates };
  }
}
