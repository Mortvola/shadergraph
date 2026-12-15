export type PlayerDescriptor = {
  clips: { alias: string, clipId: number }[];
  autoplay: string | null;
  speed: number;
};

export type Position = [number, number, number];

export type PositionPreview = {
  position: Position;
  beginDrag: () => {
    move: (position: Position) => void;
    finish: (cancelled: boolean) => void;
  };
};

// Each expanded scene object owns its player. Session clip choices and preview
// gestures must never be included in a scene descriptor or prefab override.
export default class AnimationPlayer {
  clipIndex = 0;
  readonly hasOverrides = false;

  constructor(public settings: PlayerDescriptor = { clips: [], autoplay: null, speed: 1 }) {}

  toDescriptor(overridesOnly: boolean) {
    return overridesOnly ? undefined : this.settings;
  }
}
