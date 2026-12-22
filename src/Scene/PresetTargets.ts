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

// Capture authored values, even while another preset owns the live channels.
export function capturePresetLight(
  node: SceneNode, target: SceneObjectReference, id: string, enabled: boolean,
): PresetLight {
  const light = node.sceneObject.components.Light as LightProps | undefined;
  if (!light) throw new Error('The selected light has been removed.');
  const { lightType, lightingMode, useTemperature, temperatureK } = light;
  const common = { id, target, enabled, color: [...light.color], useTemperature, temperatureK };
  if (lightingMode === 'Legacy') return { ...common, lightingMode, lightType, intensity: 1 };
  return lightType === 'directional'
    ? { ...common, lightingMode, lightType, illuminance: light.illuminance }
    : { ...common, lightingMode, lightType, luminousFlux: light.luminousFlux };
}

export function applyIssues(root: SceneNode, preset: LightingPreset) {
  const issues: string[] = [];
  const matches = presetTargets(root, preset.lights);
  for (const [i, match] of matches.entries()) {
    const light = preset.lights[i];
    const label = 'Light ' + (i + 1);
    if (match.status !== 'resolved') {
      issues.push(label + ' · ' + match.status + ' target. Repair it in Lighting preview.');
      continue;
    }
    const name = match.node.sceneObject.name.get() || label;
    if (!light.enabled) issues.push(name + ' has Light On unchecked. Light enablement is preview only.');
    if (light.lightingMode === 'Legacy' && light.intensity !== 1) {
      issues.push(name + ' has a legacy intensity multiplier. Only 1 can be applied.');
    }
  }
  return { issues, matches };
}
