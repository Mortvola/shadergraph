import type { Property } from './Clip';
import { readChannels } from '../Properties/Animation.ts';
import type { SceneObjectComponents } from '../Scene/Types/Types';
import type SceneNode from '../Scene/Types/SceneNode';

export { descendants } from '../Scene/SceneObjectReference.ts';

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
