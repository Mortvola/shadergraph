import type { Machine } from './Machine';
import type { Authored } from './Bindings';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';
import { runInAction } from 'mobx';
import PropsBase from '../Renderer/Properties/PropsBase';
import { Property, PSNumber } from '../Renderer/Properties/Property';
import { removeUndefinedKeys } from '../Renderer/Properties/Types';
import { playerProperties } from '../Properties/Components';
import type { DescriptorOf, OverridesOf } from '../Properties/Schema';

export type PlayerDescriptor = DescriptorOf<typeof playerProperties>;

export type Position = [number, number, number];

export type PositionPreview = {
  position: Position;
  positionMask?: number;
  rotationMask?: number;
  scaleMask?: number;
  components?: Authored;
  rotation?: Position;
  scale?: Position;
  beginDrag: () => {
    move: (position: Position) => void;
    finish: (cancelled: boolean) => void;
  };
};

export type PlayerOverrides = OverridesOf<typeof playerProperties>;

export default class AnimationPlayer extends PropsBase {
  readonly clips: Property<PlayerDescriptor['clips']>;
  readonly autoplay: Property<string | null>;
  readonly speed: PSNumber;
  readonly machine: Property<Machine | undefined>;
  previewClipId?: number;

  constructor(descriptor?: PlayerDescriptor) {
    super();
    const fields = playerProperties.fields;
    this.clips = new Property<PlayerDescriptor['clips']>(descriptor?.clips, fields.clips.defaultValue);
    this.autoplay = new Property<string | null>(descriptor?.autoplay, fields.autoplay.defaultValue);
    this.speed = new PSNumber(descriptor?.speed, fields.speed.defaultValue);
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
      if (!local && 'machine' in values) this.machine.replace((values as PlayerDescriptor).machine);
      if (values.clips !== undefined) this.previewClipId = undefined;
    });
  }

  refreshInherited(path: string, value: unknown) {
    if (path === 'speed' || path === 'autoplay' || path === 'clips') {
      const field: Property<PlayerDescriptor[keyof PlayerOverrides]> = this[path];
      field.refreshInherited(value as PlayerDescriptor[keyof PlayerOverrides]);
    }
  }

  setOverride<K extends keyof PlayerOverrides>(node: SceneNode, key: K, value?: PlayerOverrides[K]) {
    if (node.scene.sceneHistoryPending || !node.getTopLevelModifierNode()?.modifierNode) return;
    const field: Property<PlayerDescriptor[keyof PlayerOverrides]> = this[key];
    const changed = runInAction(() => {
      if (!field.replaceOverride(value)) return false;
      if (key === 'clips') {
        this.previewClipId = undefined;
        // Remove an invalid local alias in the same scene history edit.
        if (this.autoplay.override && this.autoplay.get() !== this.effectiveAutoplay) {
          this.autoplay.replaceOverride();
        }
      }
      return true;
    });
    if (changed) return node.scene.saveOverride(node, ComponentType.AnimationPlayer, this.toDescriptor(true));
  }

  toDescriptor(overridesOnly: false): PlayerDescriptor;
  toDescriptor(overridesOnly: true): PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean): PlayerDescriptor | PlayerOverrides | undefined;
  toDescriptor(overridesOnly: boolean): PlayerDescriptor | PlayerOverrides | undefined {
    // State machines belong to the definition. Preview state is session-only.
    return removeUndefinedKeys({
      clips: this.clips.toDescriptor(overridesOnly),
      speed: this.speed.toDescriptor(overridesOnly),
      autoplay: overridesOnly ? this.autoplay.toDescriptor(true) : this.effectiveAutoplay,
      machine: overridesOnly ? undefined : this.machine.toDescriptor(false),
    });
  }
}
