import type { SceneObjectReference } from './SceneObjectReference';

// IDs are local to a scene and entry IDs are local to a preset. A deleted
// placement leaves a vacant slot so history can restore its exact identity.
export type PresetLight = {
  readonly id: string;
  readonly target: SceneObjectReference | null;
  readonly enabled: boolean;
  readonly color: readonly number[];
  readonly useTemperature: boolean;
  readonly temperatureK: number;
} & Readonly<(
  | { lightingMode: 'Legacy', lightType: 'point' | 'spot' | 'directional', intensity: number }
  | { lightingMode: 'Physical', lightType: 'point' | 'spot', luminousFlux: number }
  | { lightingMode: 'Physical', lightType: 'directional', illuminance: number }
)>;

export type LightingPreset = {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly lights: readonly PresetLight[];
};

export type LightingPresetState = {
  readonly lightingPresets: readonly LightingPreset[];
  readonly lightingPresetsRevision: number;
};

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid lighting preset data.');
}

function unique(ids: Set<string>, id: string) {
  requireValid(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id));
  ids.add(id);
}

function fields(value: unknown, keys: string[]) {
  requireValid(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

export function validateLightingPresets(value: unknown): asserts value is readonly LightingPreset[] {
  requireValid(Array.isArray(value));
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const preset of value) {
    fields(preset, ['version', 'id', 'name', 'lights']);
    unique(ids, preset.id);
    requireValid(preset.version === 1 && typeof preset.name === 'string' && preset.name.trim() === preset.name
      && preset.name.length > 0 && preset.name.length <= 128 && Array.isArray(preset.lights) && preset.lights.length);
    const name = preset.name.normalize().toLowerCase();
    requireValid(!names.has(name));
    names.add(name);
    const entries = new Set<string>();
    const targets = new Set<string>();
    for (const light of preset.lights) {
      const physical = light?.lightingMode === 'Physical';
      const unit = !physical ? 'intensity' : light.lightType === 'directional' ? 'illuminance' : 'luminousFlux';
      fields(light, [
        'id', 'target', 'lightType', 'lightingMode', 'enabled', 'color', 'useTemperature', 'temperatureK', unit,
      ]);
      unique(entries, light.id);
      requireValid((physical || light.lightingMode === 'Legacy')
        && ['point', 'spot', 'directional'].includes(light.lightType)
        && typeof light.enabled === 'boolean' && typeof light.useTemperature === 'boolean'
        && Number.isFinite(light.temperatureK) && light.temperatureK >= 1000 && light.temperatureK <= 40000
        && Number.isFinite(light[unit]) && light[unit] >= 0 && Number.isFinite(Math.fround(light[unit]))
        && (!physical || light[unit] <= 1e8));
      requireValid(Array.isArray(light.color) && light.color.length === 4);
      for (const [i, channel] of light.color.entries()) {
        requireValid(Number.isFinite(channel) && Number.isFinite(Math.fround(channel))
          && (!physical || i === 3 || Math.abs(channel) <= 1e12));
      }
      if (light.target === null) continue;
      fields(light.target, ['instancePath', 'nodeId']);
      const { instancePath, nodeId } = light.target;
      requireValid(Array.isArray(instancePath)
        && (nodeId === null ? !instancePath.length : Number.isSafeInteger(nodeId)));
      for (const id of instancePath) requireValid(Number.isSafeInteger(id));
      const key = JSON.stringify([instancePath, nodeId]);
      requireValid(!targets.has(key));
      targets.add(key);
    }
  }
}

export function readLightingPresets(input: Partial<LightingPresetState>): LightingPresetState {
  const { lightingPresets = [], lightingPresetsRevision = 0 } = input;
  validateLightingPresets(lightingPresets);
  requireValid(Number.isSafeInteger(lightingPresetsRevision) && lightingPresetsRevision >= 0);
  return { lightingPresets, lightingPresetsRevision };
}
