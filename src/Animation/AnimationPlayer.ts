import type { MaterialMasks } from '../Renderer/Materials/MaterialRuntime';
import type { Machine } from './Machine';
import type { Authored } from './Bindings';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';
import PlayerRuntime from './PlayerRuntime';
import { runInAction, toJS } from 'mobx';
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
  colorMask?: number;
  components?: Authored;
  materialMasks?: MaterialMasks;
  pinnedMaterials?: boolean;
  rotation?: Position;
  scale?: Position;
  beginDrag: () => {
    move: (position: Position) => void;
    finish: (cancelled: boolean) => void;
  };
};

export type PlayerOverrides = OverridesOf<typeof playerProperties>;

function freezeSnapshot<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

// Property.replace suppresses persistence reactions during loading and history.
// Synchronize at assignment so those edits also reach the live placement.
class PlayerField<T> extends Property<T> {
  constructor(initial: T, private sync: (value: T) => void) {
    super(initial, initial);
    sync(freezeSnapshot(toJS(this.value)));
  }

  protected assign(value: T, override: boolean) {
    super.assign(value, override);
    this.sync(freezeSnapshot(toJS(this.value)));
  }
}

class PlayerSpeed extends PSNumber {
  constructor(initial: number, private runtime: PlayerRuntime) {
    super(initial);
  }

  protected assign(value: number, override: boolean) {
    playerProperties.fields.speed.codec.decode(value);
    super.assign(value, override);
    this.runtime.speed = value;
  }
}

export default class AnimationPlayer extends PropsBase {
  readonly runtime: PlayerRuntime;
  readonly clips: Property<PlayerDescriptor['clips']>;
  readonly autoplay: Property<string | null>;
  readonly speed: PSNumber;
  readonly machine: Property<Machine | undefined>;
  previewClipId?: number;

  constructor(descriptor?: PlayerDescriptor) {
    super();
    const fields = playerProperties.fields;
    const speed = fields.speed.codec.decode(descriptor?.speed ?? fields.speed.defaultValue);
    this.runtime = new PlayerRuntime(speed);
    this.speed = new PlayerSpeed(speed, this.runtime);
    this.clips = new PlayerField(descriptor?.clips ?? fields.clips.defaultValue, v => this.runtime.replaceClips(v));
    this.autoplay = new PlayerField<string | null>(descriptor?.autoplay ?? null, v => this.runtime.replaceAutoplay(v));
    this.machine = new PlayerField(descriptor?.machine, v => this.runtime.replaceMachine(v));
  }

  // Subscribe the editor binding pass only to structural changes. Sampling
  // uses detached data and speed edits update the command timeline directly.
  get bindingSettings() {
    this.clips.get();
    this.autoplay.get();
    this.machine.get();
    return this.runtime;
  }

  resetRuntime() {
    this.runtime.restoreSpeed(this.speed.get());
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
