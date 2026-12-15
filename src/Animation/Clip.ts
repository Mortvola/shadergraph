export const axes = ['x', 'y', 'z'] as const;
export type Axis = typeof axes[number];
export type Interpolation = 'linear' | 'step';
export type Key = { id: string, time: number, value: number, interpolation: Interpolation };
export type Curve = readonly Key[];

export const properties = ['translate', 'rotate', 'scale'] as const;
export type Property = typeof properties[number];
export type Address = { instancePath: readonly number[], nodeId: number | null };
export type Target = Address & { component: 'Transform', property: Property };
export const rootPosition: Target = { instancePath: [], nodeId: null, component: 'Transform', property: 'translate' };

export function addressKey({ instancePath, nodeId }: Address) {
  return JSON.stringify([instancePath, nodeId]);
}

export function targetKey(target: Target) {
  return addressKey(target) + target.property;
}

export type TransformTrack = {
  id: string;
  kind: 'property';
  target: Target;
  channels: Partial<Record<Axis, Curve>>;
};

export type Clip = {
  schemaVersion: 1;
  duration: number;
  frameRate: number;
  loop: boolean;
  tracks: readonly TransformTrack[];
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

export function findTrack(clip: Clip, target: Target) {
  const id = targetKey(target);
  return clip.tracks.find(track => targetKey(track.target) === id);
}

export function evaluate(clip: Clip, time: number, target = rootPosition) {
  const result: Partial<Record<Axis, number>> = {};
  const track = findTrack(clip, target);
  if (track) {
    for (const axis of axes) {
      const value = sample(track.channels[axis] ?? [], time);
      if (value !== undefined) result[axis] = value;
    }
  }
  return result;
}

export function removeTrack(clip: Clip, target: Target): Clip {
  const current = findTrack(clip, target);
  return current ? { ...clip, tracks: clip.tracks.filter(track => track !== current) } : clip;
}

export function rebindTrack(clip: Clip, from: Target, to: Target): Clip {
  const current = findTrack(clip, from);
  if (!current || from.property !== to.property || findTrack(clip, to)) return clip;
  return { ...clip, tracks: clip.tracks.map(track => track === current ? { ...track, target: to } : track) };
}

function edit(clip: Clip, target: Target, selected: readonly Axis[],
  update: (curve: Curve, axis: Axis) => Curve): Clip {
  const track = findTrack(clip, target);
  const channels = { ...track?.channels };
  for (const axis of selected) {
    const curve = update(channels[axis] ?? [], axis);
    if (curve.length) channels[axis] = curve;
    else delete channels[axis];
  }
  if (!Object.keys(channels).length) return removeTrack(clip, target);
  const next: TransformTrack = { id: track?.id ?? crypto.randomUUID(), kind: 'property', channels, target };
  return { ...clip, tracks: track ? clip.tracks.map(t => t === track ? next : t) : [...clip.tracks, next] };
}

export function insertKey(clip: Clip, axis: Axis, seconds: number, value: number, target = rootPosition) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid key value');
  const time = keyTime(clip, seconds);
  return edit(clip, target, [axis], curve => {
    if (curve.some(key => key.time === time)) {
      return curve.map(key => key.time === time ? { ...key, value } : key);
    }
    const key: Key = { id: crypto.randomUUID(), time, value, interpolation: 'linear' };
    return [...curve, key].sort((a, b) => a.time - b.time);
  });
}

export function setInterpolation(clip: Clip, selected: readonly Axis[], time: number,
  interpolation: Interpolation, target = rootPosition) {
  return edit(clip, target, selected, curve => curve.map(key => key.time === time ? { ...key, interpolation } : key));
}

export function removeKeys(clip: Clip, selected: readonly Axis[], time: number, target = rootPosition) {
  return edit(clip, target, selected, curve => curve.filter(key => key.time !== time));
}

export function moveKeys(clip: Clip, selected: readonly Axis[], from: number, seconds: number, target = rootPosition) {
  if (seconds < 0 || seconds > clip.duration) return clip;
  const to = keyTime(clip, seconds);
  if (from === to) return clip;
  const track = findTrack(clip, target);
  if (!track) return clip;
  const affected = selected.filter(axis => track.channels[axis]?.some(key => key.time === from));
  if (!affected.length || affected.some(axis => track.channels[axis]?.some(key => key.time === to))) {
    return clip;
  }
  return edit(clip, target, affected, curve => curve.map(key => key.time === from ? { ...key, time: to } : key)
    .sort((a, b) => a.time - b.time));
}
