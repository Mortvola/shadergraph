import type { Clip, Cue } from './Clip';
import type AnimationPlayer from './AnimationPlayer';

type EventCue = Cue & { kind: 'event' };
type Resolve = (id: number) => Clip | undefined;
export type Sequence = {
  clip: Clip;
  id: number;
  children: { start: number, sequence: Sequence }[];
  events: EventCue[];
  hasEvents: boolean;
};

export function compileSequence(id: number, clip: Clip, resolve: Resolve) {
  const visiting = new Set<number>();
  const sequences = new Map<number, Sequence>();
  let missing = 0;
  function visit(id: number, clip: Clip): Sequence {
    const cached = sequences.get(id);
    if (cached) return cached;
    visiting.add(id);
    const children: Sequence['children'] = [];
    const events: EventCue[] = [];
    for (const cue of clip.sequence ?? []) {
      if (cue.kind === 'event') events.push({ ...cue, kind: 'event' });
      if (cue.kind !== 'clip') continue;
      const child = resolve(cue.clipId);
      if (!child || visiting.has(cue.clipId)) { missing++; continue; }
      children.push({ start: cue.time, sequence: visit(cue.clipId, child) });
    }
    visiting.delete(id);
    const hasEvents = !!events.length || children.some(child => child.sequence.hasEvents);
    const result = { id, clip, children, events, hasEvents };
    sequences.set(id, result);
    return result;
  }
  return { root: visit(id, clip), sequences, missing };
}

// Decimal cue times can differ by a few floating-point units after addition.
function near(a: number, b: number) {
  return Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b))
    && Number.isFinite(a) && Number.isFinite(b);
}

// The caller supplies the root's local time, including its exact preview endpoint.
// Adjacent clips hand off at their shared boundary without double-writing channels.
export function activeClips(root: Sequence, time: number) {
  const active = new Map<Clip, number[]>();
  function visit(sequence: Sequence, local: number, final: boolean) {
    const times = active.get(sequence.clip) ?? [];
    times.push(local);
    active.set(sequence.clip, times);
    for (const { start, sequence: child } of sequence.children) {
      const { loop, duration } = child.clip;
      const elapsed = near(local, start) ? 0 : near(local, start + duration) ? duration : local - start;
      if (elapsed < 0 || (!loop && (elapsed > duration || (elapsed === duration && !final)))) continue;
      visit(child, loop ? elapsed % duration : elapsed, final && !loop && elapsed === duration);
    }
  }
  visit(root, time, time === root.clip.duration);
  return active;
}

export type Crossing = { clipId: number, cue: EventCue, elapsed: number };

// Use unwrapped playback times. A negative lower bound includes initial events.
// Simulation and scrubbing only sample poses and never call this function.
export function crossings(root: Sequence, from: number, to: number, cutoff = Infinity) {
  const hits: Crossing[] = [];
  function visit(sequence: Sequence, start: number, parentEnd: number) {
    const end = Math.min(to, parentEnd);
    if (!sequence.hasEvents || (start > end && !near(start, end)) || end <= from) return;
    const { duration, loop } = sequence.clip;
    const first = loop ? Math.max(0, Math.floor((from - start) / duration) - 1) : 0;
    const last = loop ? Math.ceil((end - start) / duration) : 0;
    if (!Number.isSafeInteger(last)) return;
    for (let cycle = first; cycle <= last; cycle++) {
      const base = start + cycle * duration;
      // A looping child cannot begin another cycle once its parent has ended.
      if (cycle && (base >= parentEnd || near(base, parentEnd))) break;
      if (base > end && !near(base, end)) break;
      const limit = Math.min(parentEnd, base + duration);
      for (const cue of sequence.events) {
        const elapsed = base + cue.time;
        if (elapsed > from && !near(elapsed, from) && (elapsed <= end || near(elapsed, end))) {
          hits.push({ clipId: sequence.id, cue, elapsed });
        }
      }
      for (const child of sequence.children) visit(child.sequence, base + child.start, limit);
    }
  }
  visit(root, 0, cutoff);
  return hits.sort((a, b) => a.elapsed - b.elapsed);
}

type AnimationEventDetail = Crossing & { name: string, player?: AnimationPlayer, preview: boolean };
declare global {
  interface WindowEventMap {
    'animation-event': CustomEvent<AnimationEventDetail>;
  }
}

export function dispatchCrossing(hit: Crossing, player: AnimationPlayer | undefined, preview: boolean) {
  window.dispatchEvent(new CustomEvent('animation-event', {
    detail: { ...hit, name: hit.cue.name, player, preview },
  }));
}
