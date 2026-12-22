import { observable, runInAction } from 'mobx';
import type Light from '../Renderer/Drawables/Light';
import type { LightingPreset, PresetLight } from './LightingPresets';
import { presetTargets } from './PresetTargets';
import { referenceKey, referenceFor, referenceLabels } from './SceneObjectReference';
import type { SceneInterface } from './Types/Types';

type Issue = { entry: string, reason: string };
type Failure = { preset: LightingPreset, issues: Issue[] };

function snapshot(light: Light) {
  const { runtime, enabled } = light;
  const { temperatureK, useTemperature, illuminance, luminousFlux } = runtime;
  const color = [...runtime.colorChannels];
  return () => {
    light.enabled = enabled;
    runtime.color = color;
    runtime.temperatureK = temperatureK;
    runtime.useTemperature = useTemperature;
    runtime.illuminance = illuminance;
    runtime.luminousFlux = luminousFlux;
  };
}

function apply(light: Light, value: PresetLight) {
  const { runtime } = light;
  const color = [...value.color];
  if (value.lightingMode === 'Legacy') {
    for (let i = 0; i < 3; i++) color[i] *= value.intensity;
  } else if (value.lightType === 'directional') {
    runtime.illuminance = value.illuminance;
  } else {
    runtime.luminousFlux = value.luminousFlux;
  }
  runtime.color = color;
  runtime.temperatureK = value.temperatureK;
  runtime.useTemperature = value.useTemperature;
  light.enabled = value.enabled;
}

// One reversible layer per open scene. Write the live channels once per switch
// so indirect lighting can compare actual values and animation retains its own sample.
export default class LightingPreview {
  private readonly selection = observable.box<string>();
  private readonly rejected = observable.box<Failure>(undefined, { deep: false });
  private readonly playback = observable.box(false);
  private readonly animation = observable.box(false);
  private readonly restore = new Map<Light, () => void>();

  constructor(private scene: SceneInterface) {}

  get activeId() { return this.selection.get(); }
  get failure() { return this.rejected.get(); }

  get blocked() {
    const scene = this.scene;
    if (!scene.root || scene.rootStack.length !== 1) return 'Return to the scene to preview lighting.';
    if (this.animation.get() || this.playback.get()) return 'Stop playback or animation preview first.';
    if (scene.sceneHistoryPending || scene.probeEditPending) return 'Finish editing before previewing lighting.';
    if (scene.saveErrors.has('selection-refresh')) return 'Reload the scene to refresh light references.';
    if (scene.probeRuntime?.status === 'Capturing' || scene.indirectRuntime?.status === 'Baking') {
      return 'Wait for the lighting capture to finish.';
    }
  }

  setPlayback(active: boolean) {
    if (active) this.exit();
    runInAction(() => this.playback.set(active));
  }

  setAnimation(active: boolean) {
    if (active) this.exit();
    runInAction(() => this.animation.set(active));
  }

  exit() {
    for (const restore of this.restore.values()) restore();
    this.restore.clear();
    runInAction(() => {
      this.selection.set(undefined);
      this.rejected.set(undefined);
    });
  }

  start(id: string) {
    const { root, lightingPresets } = this.scene;
    const preset = lightingPresets.find(p => p.id === id);
    if (!root || !preset || this.blocked) return false;
    const plan = new Map<Light, PresetLight>();
    const issues: Issue[] = [];
    const matches = presetTargets(root, preset.lights);
    for (const [i, match] of matches.entries()) {
      const value = preset.lights[i];
      const entry = value.id;
      if (match.status !== 'resolved') {
        issues.push({ entry, reason: referenceLabels[match.status] });
        continue;
      }
      const light = match.node.lightDrawable;
      if (!light || light.runtime.lightType !== value.lightType || light.runtime.lightingMode !== value.lightingMode) {
        issues.push({ entry, reason: 'Incompatible live light' });
      } else if (plan.has(light)) {
        issues.push({ entry, reason: 'Duplicate light' });
      } else if (match.node.positionPreview || light.props !== light.runtime) {
        issues.push({ entry, reason: 'Another preview owns this light' });
      } else if (value.lightingMode === 'Legacy'
        && value.color.slice(0, 3).some(c => !Number.isFinite(Math.fround(c * value.intensity)))) {
        issues.push({ entry, reason: 'Intensity exceeds the light color range' });
      } else plan.set(light, value);
    }
    if (issues.length) {
      this.exit();
      runInAction(() => this.rejected.set({ preset, issues }));
      return false;
    }

    try {
      // Restore omitted entries and reset overlapping channels to the same baseline.
      for (const [light, reset] of this.restore) {
        reset();
        if (!plan.has(light)) this.restore.delete(light);
      }
      for (const [light, value] of plan) {
        if (!this.restore.has(light)) this.restore.set(light, snapshot(light));
        apply(light, value);
      }
      runInAction(() => {
        this.rejected.set(undefined);
        this.selection.set(id);
      });
      return true;
    } catch (error) {
      this.exit();
      throw error;
    }
  }

  // A repair is an explicit authored edit, independent of preview.
  replacement(entry: string) {
    const { root, selectedNode } = this.scene;
    const preset = this.failure?.preset;
    const light = preset?.lights.find(item => item.id === entry);
    if (!root || !selectedNode || !preset || !light) return;
    const target = referenceFor(root, selectedNode);
    if (!target || preset.lights.some(item =>
      item.target && referenceKey(item.target) === referenceKey(target))) return;
    if (presetTargets(root, [{ ...light, target }])[0].status === 'resolved') return target;
  }

  async repair(entry: string, remove = false) {
    const preset = this.failure?.preset;
    if (!preset || !this.scene.lightingPresets.includes(preset) || this.blocked) return;
    const target = remove ? undefined : this.replacement(entry);
    if (!remove && !target) return;
    const lights = preset.lights.flatMap(light => light.id !== entry ? [light] : target ? [{ ...light, target }] : []);
    const next = this.scene.lightingPresets.flatMap(p =>
      p !== preset ? [p] : lights.length ? [{ ...p, lights }] : []);
    await this.scene.setLightingPresets(next);
  }
}
