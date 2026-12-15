export const axes = ['x', 'y', 'z'] as const;
export type Axis = typeof axes[number];
export type Interpolation = 'linear' | 'step' | 'cubic';
export type Preset = Interpolation | 'ease-in' | 'ease-out' | 'ease-in-out';
export type Tangent = { mode: 'linked', slope: number } | { mode: 'broken', incoming: number, outgoing: number };
export type Key = { id: string, time: number, value: number, interpolation: Interpolation, tangent?: Tangent };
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
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(frameRate) || frameRate <= 0
    || !Number.isSafeInteger(Math.ceil(duration * frameRate))) {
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
  if (left.interpolation === 'cubic') {
    const t = (time - left.time) / (right.time - left.time);
    const u = 1 - t;
    const [a, b] = controlValues(curve, lo);
    return u ** 3 * left.value + 3 * u * u * t * a + 3 * u * t * t * b + t ** 3 * right.value;
  }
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

// Slopes are in local units per second. Automatic tangents flatten at extrema
// and use a harmonic mean elsewhere to avoid overshooting monotone segments.
export type Side = 'incoming' | 'outgoing';
export function slope(curve: Curve, i: number, side: Side): number {
  const { tangent } = curve[i];
  if (tangent) return tangent.mode === 'linked' ? tangent.slope : tangent[side];
  const before = curve[i - 1], after = curve[i + 1];
  if (!before || !after) return 0;
  const a = (curve[i].value - before.value) / (curve[i].time - before.time);
  const b = (after.value - curve[i].value) / (after.time - curve[i].time);
  return a * b <= 0 ? 0 : 2 / (1 / a + 1 / b);
}

// Bézier control times at thirds make time linear in the curve parameter.
export function controlValues(curve: Curve, i: number) {
  const a = curve[i], b = curve[i + 1];
  const third = (b.time - a.time) / 3;
  return [a.value + third * slope(curve, i, 'outgoing'), b.value - third * slope(curve, i + 1, 'incoming')];
}

export type KeySet = ReadonlySet<string>;
export type TangentMode = 'auto' | Tangent['mode'];

export function setTangents(clip: Clip, target: Target, ids: KeySet, mode: TangentMode,
  handle?: { side: Side, slope: number }) {
  if (handle && !Number.isFinite(handle.slope)) return clip;
  return edit(clip, target, axes, curve => curve.map((key, i) => {
    if (!ids.has(key.id)) return key;
    const next = { ...key };
    if (mode === 'auto') delete next.tangent;
    else if (mode === 'linked') {
      const side = key.interpolation === 'cubic' && curve[i + 1] ? 'outgoing' : 'incoming';
      next.tangent = { mode, slope: handle?.slope ?? slope(curve, i, side) };
    } else {
      next.tangent = { mode, incoming: slope(curve, i, 'incoming'), outgoing: slope(curve, i, 'outgoing') };
      if (handle) next.tangent[handle.side] = handle.slope;
    }
    return next;
  }));
}

export function applyPreset(clip: Clip, target: Target, ids: KeySet, preset: Preset) {
  return edit(clip, target, axes, curve => {
    const keys = curve.map(key => ({ ...key }));
    function setSide(i: number, side: Side, value: number) {
      const tangent: Tangent = { mode: 'broken', incoming: slope(keys, i, 'incoming'),
        outgoing: slope(keys, i, 'outgoing') };
      tangent[side] = value;
      keys[i].tangent = tangent;
    }
    keys.forEach((key, i) => {
      if (!ids.has(key.id)) return;
      if (preset === 'linear' || preset === 'step' || preset === 'cubic') {
        key.interpolation = preset;
        return;
      }
      const right = keys[i + 1];
      if (!right) return;
      const speed = (right.value - key.value) / (right.time - key.time);
      if (!Number.isFinite(speed)) return;
      key.interpolation = 'cubic';
      setSide(i, 'outgoing', preset === 'ease-out' ? speed : 0);
      setSide(i + 1, 'incoming', preset === 'ease-in' ? speed : 0);
    });
    return keys;
  });
}

export type CopiedKey = { axis: Axis, key: Key };
export function copySelection(clip: Clip, target: Target, ids: KeySet): CopiedKey[] {
  const track = findTrack(clip, target);
  return axes.flatMap(axis => (track?.channels[axis] ?? []).filter(key => ids.has(key.id)).map(key => ({ axis, key })));
}

export function deleteSelection(clip: Clip, target: Target, ids: KeySet) {
  return edit(clip, target, axes, curve => curve.filter(key => !ids.has(key.id)));
}

// Validate the entire group before replacing any channels, including collisions
// introduced by rounding. A drag may move through another selected key's time.
function place(clip: Clip, target: Target, entries: CopiedKey[], moving: KeySet): Clip {
  if (!entries.length) return clip;
  let valid = true;
  const next = edit(clip, target, axes, (curve, axis) => {
    const keys = curve.filter(key => !moving.has(key.id));
    for (const entry of entries) {
      if (entry.axis === axis) keys.push(entry.key);
    }
    keys.sort((a, b) => a.time - b.time);
    if (keys.some(({ time, value }, i) => !Number.isFinite(value) || !Number.isFinite(time)
      || time < 0 || time > clip.duration || time === keys[i - 1]?.time)) valid = false;
    return keys;
  });
  return valid ? next : clip;
}

function shiftedTime(clip: Clip, time: number) {
  // Keep sub-microsecond clip endpoints intact, without clamping invalid groups.
  if (Math.abs(time - clip.duration) < 0.0000005) return clip.duration;
  return Math.round(time * 1e6) / 1e6;
}

export function moveSelection(clip: Clip, target: Target, ids: KeySet, delta: number, valueDelta = 0) {
  if (!delta && !valueDelta) return clip;
  const entries = copySelection(clip, target, ids).map(({ axis, key }) => ({
    axis, key: { ...key, time: delta ? shiftedTime(clip, key.time + delta) : key.time,
      value: key.value + valueDelta },
  }));
  return place(clip, target, entries, ids);
}

export function pasteSelection(clip: Clip, target: Target, entries: CopiedKey[], time: number) {
  const first = Math.min(...entries.map(entry => entry.key.time));
  const copies = entries.map(({ axis, key }) => ({ axis, key: {
    ...key, id: crypto.randomUUID(), time: shiftedTime(clip, time + key.time - first),
  } }));
  const next = place(clip, target, copies, new Set());
  return { clip: next, ids: new Set(next === clip ? [] : copies.map(entry => entry.key.id)) };
}

export function setClipTiming(clip: Clip, duration: number, frameRate: number) {
  createClip(duration, frameRate);
  if (clip.tracks.some(track => axes.some(axis => track.channels[axis]?.some(key => key.time > duration)))) {
    throw new RangeError('Move or delete keys beyond the new duration first.');
  }
  return { ...clip, duration, frameRate };
}
