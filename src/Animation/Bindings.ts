import type { Address, Property } from './Clip';
import { readChannels } from '../Properties/Animation.ts';
import type { SceneObjectComponents } from '../Scene/Types/Types';
import type SceneNode from '../Scene/Types/SceneNode';

// Only prefab boundaries contribute to the path. Ordinary reparenting and
// renaming inside a definition leave the binding intact.
export function descendants(root: SceneNode, includeLabels = true) {
  const entries: { node: SceneNode, address: Address, label: string }[] = [];
  function visit(node: SceneNode, instancePath: number[], parent: string) {
    const label = includeLabels ? parent + (node.sceneObject.name.get() || 'Object') : '';
    const address = { nodeId: node === root ? null : node.id, instancePath };
    entries.push({ node, address, label });
    for (const child of node.children) {
      visit(child, child.modifierNode ? [...instancePath, child.modifierNode.id] : instancePath, label + ' / ');
    }
  }
  visit(root, [], '');
  return entries;
}

export type Authored = Partial<Record<Property, readonly number[]>>;

export function readProperties(components: SceneObjectComponents, materials?: Authored): Authored {
  const values: Authored = { ...materials };
  readChannels(components, values);
  return values;
}

// The fixed-step sampler and the final pinned pose must both mask scalar
// writes from suspended scene playback. Keyed rows replace these defaults.
export function pinnedParticleValues(node: SceneNode, authored: Authored): Authored {
  const values: Authored = {};
  if (authored.emissionRate) {
    // Leave unchanged rates on the emitter's normal constant-rate schedule.
    if (node.particleRuntime?.emissionRate !== authored.emissionRate[0]) values.emissionRate = authored.emissionRate;
    for (const key of ['startSpeed', 'lifetime', 'gravityModifier'] as const) {
      if (authored[key]) values[key] = authored[key];
    }
  }
  return values;
}
