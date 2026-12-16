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
// vector distributions, clip lists and transform channels are atomic.
const particleGroups = new Set([
  'emissions', 'shape', 'shape.cone', 'shape.sphere', 'shape.hemisphere', 'collision', 'renderer',
  'lifetimeSize', 'lifetimeRotation', 'lifetimeVelocity', 'lifetimeColor',
]);

type ResolvedField = { value: unknown; local: boolean; inherited?: unknown };
type Fields = Map<string, ResolvedField>;

export function resolveFields(type: ComponentType, base: unknown, layers: ReturnType<typeof inheritanceLayers>) {
  const fields: Fields = new Map();
  function apply(value: unknown, local: boolean, path = '') {
    if (value === undefined) return;
    if (type !== ComponentType.Self && (!path || (type === ComponentType.ParticleSystem && particleGroups.has(path)))) {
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

export function* changedFields(before: Fields, after: Fields, fallback: (path: string) => unknown) {
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(path);
    const current = after.get(path);
    const local = current?.local ?? false;
    const value = current ? current.value : fallback(path);
    const oldValue = previous ? previous.value : fallback(path);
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
