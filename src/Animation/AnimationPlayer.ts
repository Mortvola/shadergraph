import type { Machine } from './Machine';
import type { Authored } from './Bindings';
import { makeObservable, observable, runInAction } from 'mobx';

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

// Each expanded scene object owns its player. Session clip choices and preview
// gestures must never be included in a scene descriptor or prefab override.
export default class AnimationPlayer {
  previewClipId?: number;
  readonly hasOverrides = false;

  constructor(public settings: PlayerDescriptor = { clips: [], autoplay: null, speed: 1 }) {
    makeObservable(this, { settings: observable.ref });
  }

  replace(settings: PlayerDescriptor) {
    runInAction(() => {
      this.settings = settings;
      this.previewClipId = undefined;
    });
  }

  toDescriptor(overridesOnly: boolean) {
    return overridesOnly ? undefined : this.settings;
  }
}
