import type { Machine } from './Machine';
import type { Authored } from './Bindings';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';
import { comparer, computed, makeObservable, observable, runInAction } from 'mobx';

export type PlayerDescriptor = {
  machine?: Machine;
  clips: { alias: string, clipId: number }[];
  autoplay: string | null;
  speed: number;
};

export type Position = [number, number, number];

export type PositionPreview = {
  position: Position;
  components?: Authored;
  rotation?: Position;
  scale?: Position;
  beginDrag: () => {
    move: (position: Position) => void;
    finish: (cancelled: boolean) => void;
  };
};

export type PlayerOverrides = Partial<Pick<PlayerDescriptor, 'clips' | 'autoplay' | 'speed'>>;

function resolve(inherited: PlayerDescriptor, overrides: PlayerOverrides): PlayerDescriptor {
  const settings = { ...inherited, ...overrides };
  if (!settings.clips.some(entry => entry.alias === settings.autoplay)) settings.autoplay = null;
  return settings;
}

// Inner placements form the inherited settings. Only the outer placement is
// editable in this scene. Preview choices never enter either descriptor.
export default class AnimationPlayer {
  previewClipId?: number;
  overrides: PlayerOverrides = {};

  constructor(private inherited: PlayerDescriptor = { clips: [], autoplay: null, speed: 1 }) {
    makeObservable<this, 'inherited'>(this, {
      inherited: observable.ref, overrides: observable.ref, settings: computed,
    });
  }

  get settings() {
    return this.hasOverrides ? resolve(this.inherited, this.overrides) : this.inherited;
  }

  get hasOverrides() { return Object.keys(this.overrides).length > 0; }

  replace(settings: PlayerDescriptor) {
    runInAction(() => {
      this.inherited = settings;
      this.overrides = {};
      this.previewClipId = undefined;
    });
  }

  applyModifications(values: PlayerOverrides, local: boolean) {
    if (!local) return this.replace(resolve(this.inherited, values));
    runInAction(() => {
      if (!comparer.structural(values.clips, this.overrides.clips)) this.previewClipId = undefined;
      this.overrides = values;
    });
  }

  setOverride<K extends keyof PlayerOverrides>(node: SceneNode, key: K, value?: PlayerOverrides[K]) {
    if (node.scene.sceneHistoryPending || !node.getTopLevelModifierNode()?.modifierNode) return;
    const next = { ...this.overrides };
    if (value === undefined || comparer.structural(value, this.inherited[key])) delete next[key];
    else next[key] = value;
    // Removing an assignment and its local autoplay choice is a single edit.
    const clips = next.clips ?? this.inherited.clips;
    if (next.autoplay && !clips.some(entry => entry.alias === next.autoplay)) delete next.autoplay;
    if (comparer.structural(next, this.overrides)) return;
    this.applyModifications(next, true);
    return node.scene.saveOverride(node, ComponentType.AnimationPlayer, this.toDescriptor(true));
  }

  toDescriptor(overridesOnly: false): PlayerDescriptor;
  toDescriptor(overridesOnly: true): PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean): PlayerDescriptor | PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean) {
    return overridesOnly ? (this.hasOverrides ? this.overrides : undefined) : this.settings;
  }
}
