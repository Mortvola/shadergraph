export const axes = ['x', 'y', 'z'] as const;
export type Axis = typeof axes[number];
export type Interpolation = 'linear' | 'step';
export type Key = { id: string, time: number, value: number, interpolation: Interpolation };
export type Curve = readonly Key[];

export type PositionTrack = {
  id: string;
  kind: 'property';
  target: { instancePath: [], nodeId: null, component: 'Transform', property: 'translate' };
  channels: Partial<Record<Axis, Curve>>;
};

export type Clip = {
  schemaVersion: 1;
  duration: number;
  frameRate: number;
  loop: boolean;
  tracks: readonly PositionTrack[];
};

export function createClip(duration = 2, frameRate = 30): Clip {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isInteger(frameRate) || frameRate <= 0) {
    throw new RangeError('Expected positive duration and positive integer frame rate');
  }
  return { schemaVersion: 1, duration, frameRate, loop: false, tracks: [] };
}

// Only authored times are quantized. Sampling stays continuous between frames.
export function keyTime(clip: Clip, seconds: number) {
  if (!Number.isFinite(seconds)) throw new RangeError('Invalid key time');
  return Math.max(0, Math.min(clip.duration, Math.round(seconds * 1e6) / 1e6));
}

export function sample(curve: Curve, time: number): number | undefined {
  if (!curve.length) return undefined;
  if (time <= curve[0].time) return curve[0].value;
  let lo = 0;
  let hi = curve.length;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (curve[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const left = curve[lo];
  const right = curve[hi];
  if (!right || left.interpolation === 'step') return left.value;
  return left.value + (right.value - left.value) * (time - left.time) / (right.time - left.time);
}

// V1 has a single possible binding, the player's local translation.
// Leave unkeyed axes absent so a future scene binding can supply the authored pose.
export function evaluate(clip: Clip, time: number) {
  const result: Partial<Record<Axis, number>> = {};
  for (const track of clip.tracks) {
    for (const axis of axes) {
      const value = sample(track.channels[axis] ?? [], time);
      if (value !== undefined) result[axis] = value;
    }
  }
  return result;
}

function edit(clip: Clip, selected: readonly Axis[], update: (curve: Curve, axis: Axis) => Curve): Clip {
  const track = clip.tracks[0];
  const channels = { ...track?.channels };
  for (const axis of selected) {
    const curve = update(channels[axis] ?? [], axis);
    if (curve.length) channels[axis] = curve;
    else delete channels[axis];
  }
  if (!Object.keys(channels).length) return { ...clip, tracks: [] };
  return { ...clip, tracks: [{
    id: track?.id ?? crypto.randomUUID(), kind: 'property', channels,
    target: { instancePath: [], nodeId: null, component: 'Transform', property: 'translate' },
  }] };
}

export function insertKey(clip: Clip, axis: Axis, seconds: number, value: number) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid key value');
  const time = keyTime(clip, seconds);
  return edit(clip, [axis], curve => {
    if (curve.some(key => key.time === time)) {
      return curve.map(key => key.time === time ? { ...key, value } : key);
    }
    const key: Key = { id: crypto.randomUUID(), time, value, interpolation: 'linear' };
    return [...curve, key].sort((a, b) => a.time - b.time);
  });
}

export function setInterpolation(clip: Clip, selected: readonly Axis[], time: number, interpolation: Interpolation) {
  return edit(clip, selected, curve => curve.map(key => key.time === time ? { ...key, interpolation } : key));
}

export function removeKeys(clip: Clip, selected: readonly Axis[], time: number) {
  return edit(clip, selected, curve => curve.filter(key => key.time !== time));
}

export function moveKeys(clip: Clip, selected: readonly Axis[], from: number, seconds: number) {
  if (seconds < 0 || seconds > clip.duration) return clip;
  const to = keyTime(clip, seconds);
  if (from === to) return clip;
  const affected = selected.filter(axis => clip.tracks[0]?.channels[axis]?.some(key => key.time === from));
  if (!affected.length || affected.some(axis => clip.tracks[0].channels[axis]?.some(key => key.time === to))) {
    return clip;
  }
  return edit(clip, affected, curve => curve.map(key => key.time === from ? { ...key, time: to } : key)
    .sort((a, b) => a.time - b.time));
}
