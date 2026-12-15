import type { Machine } from './Machine';
import type { Authored } from './Bindings';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';
import { comparer, runInAction, toJS } from 'mobx';
import PropsBase from '../Renderer/Properties/PropsBase';
import { Property, PSNumber } from '../Renderer/Properties/Property';
import { removeUndefinedKeys } from '../Renderer/Properties/Types';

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

export default class AnimationPlayer extends PropsBase {
  readonly clips: Property<PlayerDescriptor['clips']>;
  readonly autoplay: Property<string | null>;
  readonly speed: PSNumber;
  readonly machine: Property<Machine | undefined>;
  previewClipId?: number;

  constructor(descriptor?: PlayerDescriptor) {
    super();
    this.clips = new Property<PlayerDescriptor['clips']>(descriptor?.clips, []);
    this.autoplay = new Property<string | null>(descriptor?.autoplay, null);
    this.speed = new PSNumber(descriptor?.speed, 1);
    this.machine = new Property<Machine | undefined>(descriptor?.machine, undefined);
  }

  // An instance can replace the clip list without overriding autoplay.
  get effectiveAutoplay() {
    const alias = this.autoplay.get();
    return this.clips.get().some(entry => entry.alias === alias) ? alias : null;
  }

  replace(settings: PlayerDescriptor) {
    runInAction(() => {
      this.clips.replace(settings.clips);
      this.autoplay.replace(settings.autoplay);
      this.speed.replace(settings.speed);
      this.machine.replace(settings.machine);
      this.previewClipId = undefined;
    });
  }

  applyModifications(values: PlayerOverrides, local: boolean) {
    runInAction(() => {
      this.clips.applyModifications(values.clips, local);
      this.autoplay.applyModifications(values.autoplay, local);
      this.speed.applyModifications(values.speed, local);
      if (values.clips !== undefined) this.previewClipId = undefined;
    });
  }

  setOverride<K extends keyof PlayerOverrides>(node: SceneNode, key: K, value?: PlayerOverrides[K]) {
    if (node.scene.sceneHistoryPending || !node.getTopLevelModifierNode()?.modifierNode) return;
    const field: Property<PlayerDescriptor[keyof PlayerOverrides]> = this[key];
    const before = this.toDescriptor(true);
    runInAction(() => {
      field.replaceOverride(value);
      if (key === 'clips') {
        this.previewClipId = undefined;
        // Remove an invalid local alias in the same scene history edit.
        if (this.autoplay.override && this.autoplay.get() !== this.effectiveAutoplay) {
          this.autoplay.replaceOverride();
        }
      }
    });
    const after = this.toDescriptor(true);
    if (comparer.structural(before, after)) return;
    return node.scene.saveOverride(node, ComponentType.AnimationPlayer, after);
  }

  toDescriptor(overridesOnly: false): PlayerDescriptor;
  toDescriptor(overridesOnly: true): PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean): PlayerDescriptor | PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean): PlayerDescriptor | PlayerOverrides | undefined {
    // State machines belong to the definition. Preview state is session-only.
    return removeUndefinedKeys({
      clips: toJS(this.clips.toDescriptor(overridesOnly)),
      speed: this.speed.toDescriptor(overridesOnly),
      autoplay: overridesOnly ? this.autoplay.toDescriptor(true) : this.effectiveAutoplay,
      machine: overridesOnly ? undefined : toJS(this.machine.toDescriptor(false)),
    });
  }
}
