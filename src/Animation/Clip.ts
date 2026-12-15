import type { MaterialKey } from './Material';

export const axes = ['x', 'y', 'z', 'w'] as const;
export type Axis = typeof axes[number];
export type Interpolation = 'linear' | 'step' | 'cubic';
export type Preset = Interpolation | 'ease-in' | 'ease-out' | 'ease-in-out';
export type Tangent = { mode: 'linked', slope: number } | { mode: 'broken', incoming: number, outgoing: number };
export type Key = { id: string, time: number, value: number, interpolation: Interpolation, tangent?: Tangent };
export type Curve = readonly Key[];

type Component = 'Transform' | 'Light' | 'ParticleSystem' | 'Cube';
const xyz = ['X', 'Y', 'Z'];
const rgb = ['R', 'G', 'B'];
const scalar = ['Value'];
const boolean = ['On'];
function spec(component: Component, label: string, labels = scalar, min = -Infinity, max = Infinity, base = 0) {
  return { component, label, labels, min, max, base, discrete: labels === boolean };
}
function toggle(component: Component, label: string) {
  return spec(component, label, boolean, 0, 1, 1);
}

// Scalar properties use the x slot. RGB shares the existing three curve slots.
export const registry = {
  translate: spec('Transform', 'Position', xyz),
  rotate: spec('Transform', 'Rotation', xyz),
  scale: spec('Transform', 'Scale', xyz, -Infinity, Infinity, 1),
  enabled: toggle('Transform', 'Object active'),
  cubeEnabled: toggle('Cube', 'Cube active'),
  lightEnabled: toggle('Light', 'Light active'),
  intensity: spec('Light', 'Intensity', scalar, 0, Infinity, 1),
  color: spec('Light', 'Color', rgb, 0, Infinity, 1),
  spotRange: spec('Light', 'Spot range', scalar, 0.1, Infinity, 10),
  spotInnerAngle: spec('Light', 'Inner angle', scalar, 0, 179, 30),
  spotOuterAngle: spec('Light', 'Outer angle', scalar, 1, 179, 60),
  constant: spec('Light', 'Constant', scalar, 0, Infinity, 1),
  linear: spec('Light', 'Linear', scalar, 0),
  quadratic: spec('Light', 'Quadratic', scalar, 0),
  particleEnabled: toggle('ParticleSystem', 'Particles active'),
  emissionRate: spec('ParticleSystem', 'Emission rate', scalar, 0),
  startSpeed: spec('ParticleSystem', 'Start speed'),
  lifetime: spec('ParticleSystem', 'Lifetime', scalar, 0),
  gravityModifier: spec('ParticleSystem', 'Gravity'),
};
export type Property = keyof typeof registry | MaterialKey;
export function propertySpec(property: Property) {
  if (!property.startsWith('material:')) return registry[property as keyof typeof registry];
  const [, slot, , type, id] = property.split(':');
  const labels = type === 'color' ? ['R', 'G', 'B', 'A']
    : type === 'vec4f' ? [...xyz, 'W'] : type === 'vec3f' ? xyz : type === 'vec2f' ? ['X', 'Y'] : scalar;
  return spec(slot as Component, id, labels);
}
export const properties = Object.keys(registry) as Property[];
export type Address = { instancePath: readonly number[], nodeId: number | null };
export type Target = Address & { component: Component, property: Property };

export function bind(address: Address, property: Property): Target {
  return { ...address, component: propertySpec(property).component, property };
}

export function constrain(property: Property, value: number) {
  const { min, max, discrete } = propertySpec(property);
  return discrete ? Number(value >= 0.5) : Math.max(min, Math.min(max, value));
}

export const rootPosition: Target = { instancePath: [], nodeId: null, component: 'Transform', property: 'translate' };

export function addressKey({ instancePath, nodeId }: Address) {
  return JSON.stringify([instancePath, nodeId]);
}

export function targetKey(target: Target) {
  return addressKey(target) + target.component + '.' + target.property;
}

export type PropertyTrack = {
  id: string;
  kind: 'property';
  target: Target;
  channels: Partial<Record<Axis, Curve>>;
};

export type Cue = { id: string, time: number } & (
  | { kind: 'marker' | 'event', name: string }
  | { kind: 'clip', clipId: number }
);

export type Clip = {
  sequence?: readonly Cue[];
  schemaVersion: 1;
  duration: number;
  frameRate: number;
  loop: boolean;
  tracks: readonly PropertyTrack[];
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
      if (value !== undefined) result[axis] = constrain(target.property, value);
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
  if (!current || from.component !== to.component || from.property !== to.property || findTrack(clip, to)) {
    return clip;
  }
  return { ...clip, tracks: clip.tracks.map(track => track === current ? { ...track, target: to } : track) };
}

function edit(clip: Clip, target: Target, selected: readonly Axis[],
  update: (curve: Curve, axis: Axis) => Curve): Clip {
  const definition = propertySpec(target.property);
  if (!definition || target.component !== definition.component) return clip;
  const track = findTrack(clip, target);
  const channels = { ...track?.channels };
  for (const axis of selected) {
    const curve = update(channels[axis] ?? [], axis);
    if (curve.length && (axes.indexOf(axis) >= definition.labels.length ||
      curve.some(key => key.value !== constrain(target.property, key.value) ||
        (definition.discrete && (key.interpolation !== 'step' || key.tangent))))) return clip;
    if (curve.length) channels[axis] = curve;
    else delete channels[axis];
  }
  if (!Object.keys(channels).length) return removeTrack(clip, target);
  const next: PropertyTrack = { id: track?.id ?? crypto.randomUUID(), kind: 'property', channels, target };
  return { ...clip, tracks: track ? clip.tracks.map(t => t === track ? next : t) : [...clip.tracks, next] };
}

export function insertKey(clip: Clip, axis: Axis, seconds: number, value: number, target = rootPosition) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid key value');
  const time = keyTime(clip, seconds);
  return edit(clip, target, [axis], curve => {
    if (curve.some(key => key.time === time)) {
      return curve.map(key => key.time === time ? { ...key, value } : key);
    }
    const key: Key = { id: crypto.randomUUID(), time, value,
      interpolation: propertySpec(target.property).discrete ? 'step' : 'linear' };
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
  if (propertySpec(target.property).discrete) valueDelta = 0;
  if (!delta && !valueDelta) return clip;
  const entries = copySelection(clip, target, ids).map(({ axis, key }) => ({
    axis, key: { ...key, time: delta ? shiftedTime(clip, key.time + delta) : key.time,
      value: key.value + valueDelta },
  }));
  return place(clip, target, entries, ids);
}

export function pasteSelection(clip: Clip, target: Target, entries: CopiedKey[], time: number,
  first = Math.min(...entries.map(entry => entry.key.time))) {
  const copies = entries.map(({ axis, key }) => ({ axis, key: {
    ...key, id: crypto.randomUUID(), time: shiftedTime(clip, time + key.time - first),
  } }));
  const next = place(clip, target, copies, new Set());
  return { clip: next, ids: new Set(next === clip ? [] : copies.map(entry => entry.key.id)) };
}

export function selectedTracks(clip: Clip, ids: KeySet) {
  if (!ids.size) return [];
  return clip.tracks.filter(track => axes.some(axis => track.channels[axis]?.some(key => ids.has(key.id))));
}

// A rejected edit on one track must roll back the whole gesture.
export function editSelection(clip: Clip, ids: KeySet, update: (current: Clip, target: Target) => Clip) {
  let result = clip;
  for (const { target } of selectedTracks(clip, ids)) {
    const next = update(result, target);
    if (next === result) return clip;
    result = next;
  }
  return result;
}

export type CopiedTrack = { target: Target, entries: CopiedKey[] };

export function copyTracks(clip: Clip, ids: KeySet): CopiedTrack[] {
  return selectedTracks(clip, ids).map(({ target }) => ({ target, entries: copySelection(clip, target, ids) }));
}

export function pasteTracks(clip: Clip, active: Target, groups: CopiedTrack[], time: number) {
  const first = Math.min(...groups.flatMap(group => group.entries.map(entry => entry.key.time)));
  let result = clip;
  const ids = new Set<string>();
  for (const { target, entries } of groups) {
    const pasted = pasteSelection(result, groups.length === 1 ? active : target, entries, time, first);
    if (pasted.clip === result) return { clip, ids: new Set<string>() };
    result = pasted.clip;
    pasted.ids.forEach(id => ids.add(id));
  }
  return { clip: result, ids };
}

export function setClipTiming(clip: Clip, duration: number, frameRate: number) {
  createClip(duration, frameRate);
  if (clip.sequence?.some(cue => cue.time > duration)) {
    throw new RangeError('Move or delete sequence items beyond the new duration first.');
  }
  if (clip.tracks.some(track => axes.some(axis => track.channels[axis]?.some(key => key.time > duration)))) {
    throw new RangeError('Move or delete keys beyond the new duration first.');
  }
  return { ...clip, duration, frameRate };
}

export type RecordedEdit = { target: Target, axis: Axis, time: number, before: number, value: number };
export type Take = { start: number, time: number, fps: number, reduce: boolean, edits: RecordedEdit[] };

// Buffer input events while playing. Build the curves once, so playback and
// particle simulation never restart in response to the recorder's own writes.
export function recordTake(clip: Clip, take: Take) {
  const { fps, start, reduce } = take;
  if (!Number.isSafeInteger(fps) || fps < 1) throw new RangeError('Invalid recording rate');
  const end = keyTime(clip, take.time);
  const groups = new Map<string, RecordedEdit[]>();
  for (const edit of take.edits) {
    const id = targetKey(edit.target) + '/' + edit.axis;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(edit);
  }
  let result = clip;
  for (const edits of groups.values()) {
    const { target, axis, before } = edits[0];
    const discrete = propertySpec(target.property).discrete;
    const frameOf = (time: number) => Math.max(0, Math.round((time - start) * fps));
    const seconds = (frame: number) => Math.min(end, keyTime(clip, start + frame / fps));
    const changes = new Map(edits.map(e => [frameOf(e.time), constrain(target.property, e.value)]));
    const first = frameOf(edits[0].time);
    const last = Math.ceil((end - start) * fps);
    result = edit(result, target, [axis], curve => {
      const from = seconds(first);
      const keys = curve.filter(k => k.time < from);
      // Preserve the incoming pose until the sample before the first edit.
      const anchor = seconds(first - 1);
      if (anchor < from && (!keys.length || keys[keys.length - 1].time < anchor)) {
        keys.push({ id: crypto.randomUUID(), time: anchor, value: sample(curve, anchor) ?? before,
          interpolation: discrete ? 'step' : 'linear' });
      }
      const samples: Key[] = [];
      let value = before;
      // In a held interval only its endpoints can survive reduction.
      function* frames() {
        if (!reduce) {
          for (let frame = first; frame <= last; frame++) yield frame;
          return;
        }
        let previous = first;
        for (const frame of changes.keys()) {
          if (frame > previous + 1) yield frame - 1;
          yield frame;
          previous = frame;
        }
        if (last > previous) yield last;
      }
      for (const frame of frames()) {
        value = changes.get(frame) ?? value;
        const time = seconds(frame);
        const b = samples[samples.length - 1];
        const a = samples[samples.length - 2];
        if (b?.time === time) {
          b.value = value;
          continue;
        }
        if (reduce && a && b) {
          const redundant = discrete ? a.value === b.value
            : (b.value - a.value) * (time - a.time) === (value - a.value) * (b.time - a.time);
          if (redundant) samples.pop();
        }
        samples.push({ id: crypto.randomUUID(), time, value, interpolation: discrete ? 'step' : 'linear' });
      }
      return keys.concat(samples, curve.filter(k => k.time > end));
    });
  }
  return result;
}
