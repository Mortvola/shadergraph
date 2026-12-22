import { descendants, referenceKey, SceneReferenceIndex, type SceneObjectReference } from './SceneObjectReference.ts';
import { validateLightingPresets, type LightingPreset, type PresetLight } from './LightingPresets.ts';
import type SceneNode from './Types/SceneNode';
import type LightProps from '../Renderer/Properties/LightProps';

// Resolve the entire selection against a single snapshot, including disabled lights.
export function presetTargets(root: SceneNode, lights: readonly PresetLight[]) {
  const index = new SceneReferenceIndex(descendants(root, false));
  return lights.map(({ target, lightType, lightingMode }) => {
    if (!target) return { status: 'missing' as const };
    const match = index.resolve(target);
    if (match.status !== 'resolved') return match;
    const props = match.node.sceneObject.components.Light as LightProps | undefined;
    return props?.lightType === lightType && props.lightingMode === lightingMode
      ? match : { status: 'incompatible' as const };
  });
}

// Scene copies can retain local IDs, but must translate every live placement.
// Never fall back to an address from the source when a copy map is incomplete.
export function copyLightingPresets(
  presets: readonly LightingPreset[], placements: ReadonlyMap<string, SceneObjectReference>,
) {
  const lightingPresets = presets.map(preset => ({
    ...preset,
    lights: preset.lights.map(light => {
      const target = light.target && placements.get(referenceKey(light.target));
      if (target === undefined) throw new Error('Missing copied light placement.');
      return {
        ...light, color: [...light.color], target: target && { ...target, instancePath: [...target.instancePath] },
      };
    }),
  }));
  validateLightingPresets(lightingPresets);
  return { lightingPresets, lightingPresetsRevision: 0 };
}
