import type { Clip } from './Clip';

export type Transport = { time: number, playing: boolean };
export const stopped: Transport = { time: 0, playing: false };

export function seek(clip: Clip, time: number): Transport {
  return { time: Math.min(clip.duration, Math.max(0, time)), playing: false };
}

export function play(clip: Clip, state: Transport): Transport {
  return { time: state.time >= clip.duration ? 0 : state.time, playing: true };
}

export function pause(state: Transport): Transport {
  return state.playing ? { ...state, playing: false } : state;
}

// Advance from a fixed playback origin to avoid accumulating frame rounding errors.
export function advance(clip: Clip, origin: Transport, elapsedSeconds: number): Transport {
  if (!origin.playing) return origin;
  const time = origin.time + Math.max(0, elapsedSeconds);
  if (time < clip.duration) return { time, playing: true };
  if (!clip.loop) return seek(clip, clip.duration);
  return { time: time % clip.duration, playing: true };
}

export function stepFrame(clip: Clip, time: number, direction: 1 | -1) {
  const frame = time * clip.frameRate;
  // A key stored at microsecond precision may sit just off its display frame.
  const nearest = Math.round(frame);
  const current = Math.abs(frame - nearest) <= clip.frameRate * 0.0000005 ? nearest : frame;
  const next = direction > 0 ? Math.floor(current) + 1 : Math.ceil(current) - 1;
  return seek(clip, next / clip.frameRate);
}
