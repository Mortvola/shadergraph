import type { Clip } from './Clip';

export type State = { id: string, name: string, clipId: number, x: number, y: number };
export type Operator = '>' | '>=' | '<' | '<=' | '==' | '!=';
export type Transition = {
  from: string, to: string, fade: number,
  condition?: { parameter: string, op: Operator, value: number },
};
export type Machine = {
  enabled: boolean, entry: string, states: State[], transitions: Transition[],
  parameters: { id: string, name: string, value: number }[],
  layers: { clipId: number, weight: number }[],
};

// Give the scene scrubber one pass through the automatic path, including
// the first return fade in a cycle. User-driven transitions have no fixed span.
export function machineSpan(machine: Machine, duration: (id: number) => number) {
  const seen = new Set<string>();
  let total = 0, fade = 0;
  let id = machine.entry;
  while (!seen.has(id)) {
    seen.add(id);
    const state = machine.states.find(s => s.id === id)!;
    total += Math.max(fade, duration(state.clipId));
    const exit = machine.transitions.find(edge => edge.from === id && !edge.condition);
    if (!exit) return total;
    fade = exit.fade;
    id = exit.to;
  }
  return total + fade;
}

type Input = { time: number, parameter: string, value: number };
type Visit = { state: State, start: number, fade: number, automatic?: boolean };
export type Part = { clipId: number, time: number, weight: number, holdEnd?: boolean };

function writePart(rows: Part[], index: number, clipId: number, time: number, weight: number, holdEnd = false) {
  const row = rows[index] ??= { clipId, time, weight };
  row.clipId = clipId;
  row.time = time;
  row.weight = weight;
  if (holdEnd) row.holdEnd = true;
  else if (row.holdEnd) delete row.holdEnd;
}

function matches(op: Operator, a: number, b: number) {
  switch (op) {
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '==': return a === b;
    case '!=': return a !== b;
  }
}

// State visits are indexed by player seconds. Sampling a previous pose never
// consumes commands or events, including during fixed-step particle replay.
export class MachineTimeline {
  private visits: Visit[] = [];
  private inputs: Input[] = [];
  private cursor = 0;
  private values = new Map<string, number>();
  private pending = true;
  private machine: Machine;
  private clips: Map<number, Clip>;

  constructor(machine: Machine, clips: Map<number, Clip>, previous?: MachineTimeline) {
    this.machine = machine;
    this.clips = clips;
    this.inputs = previous?.inputs.slice() ?? [];
    this.reset();
  }

  private reset() {
    this.values = new Map(this.machine.parameters.map(p => [p.id, p.value]));
    const state = this.machine.states.find(s => s.id === this.machine.entry)!;
    this.visits = [{ state, start: 0, fade: 0 }];
    this.cursor = 0;
    this.pending = true;
  }

  set(time: number, parameter: string, value: number) {
    if (!Number.isFinite(value) || !this.machine.parameters.some(p => p.id === parameter)) return;
    this.inputs = this.inputs.filter(input => input.time <= time);
    this.inputs.push({ time, parameter, value });
    this.reset();
  }

  parameterAt(time: number, id: string) {
    for (let i = this.inputs.length - 1; i >= 0; i--) {
      const input = this.inputs[i];
      if (input.time <= time && input.parameter === id) return input.value;
    }
    return this.machine.parameters.find(p => p.id === id)?.value;
  }

  parameters(time: number) {
    const values = new Map(this.machine.parameters.map(p => [p.id, p.value]));
    for (const input of this.inputs) {
      if (input.time > time) break;
      values.set(input.parameter, input.value);
    }
    return values;
  }

  private extend(time: number) {
    for (;;) {
      const visit = this.visits[this.visits.length - 1];
      const edges = this.machine.transitions;
      const exit = edges.find(edge => edge.from === visit.state.id && !edge.condition);
      const duration = this.clips.get(visit.state.clipId)?.duration ?? Infinity;
      const end = exit ? visit.start + Math.max(duration, visit.fade) : Infinity;
      const ready = visit.start + visit.fade;
      const next = Math.min(end, this.pending ? ready : Math.max(ready, this.inputs[this.cursor]?.time ?? Infinity));
      if (next > time || !Number.isFinite(next)) break;
      while (this.inputs[this.cursor]?.time <= next) {
        const input = this.inputs[this.cursor++];
        this.values.set(input.parameter, input.value);
      }
      // One conditional transition per input batch, even for zero-fade cycles.
      const conditional = edges.find(({ from, condition: c }) =>
        from === visit.state.id && c && matches(c.op, this.values.get(c.parameter)!, c.value));
      this.pending = false;
      const edge = conditional ?? (next === end ? exit : undefined);
      if (!edge) continue;
      const state = this.machine.states.find(s => s.id === edge.to);
      if (!state || (next <= visit.start && !conditional)) break;
      this.visits.push({ state, start: next, fade: edge.fade, automatic: edge === exit });
    }
  }

  private index(time: number) {
    this.extend(time);
    let lo = 0, hi = this.visits.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.visits[mid].start <= time) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  // A conditional exit can still respond to live parameter changes.
  endTime(time: number) {
    const visit = this.visits[this.index(time)];
    if (this.machine.transitions.some(edge => edge.from === visit.state.id)) return Infinity;
    const duration = (id: number) => {
      const clip = this.clips.get(id);
      return clip?.loop ? Infinity : clip?.duration ?? 0;
    };
    let end = visit.start + Math.max(visit.fade, duration(visit.state.clipId));
    for (const layer of this.machine.layers) {
      if (layer.weight > 0) end = Math.max(end, duration(layer.clipId));
    }
    return end;
  }

  // Playback supplies private rows. Status and editor callers get independent snapshots.
  pose(time: number, output?: { parts: Part[], layers: Part[] }) {
    const i = this.index(time);
    const visit = this.visits[i];
    const elapsed = time - visit.start;
    const weight = visit.fade ? Math.min(1, elapsed / visit.fade) : 1;
    const parts = output?.parts ?? [];
    const layers = output?.layers ?? [];
    let count = 0;
    if (weight < 1) {
      const previous = this.visits[i - 1];
      const clipId = previous.state.clipId;
      const holdEnd = visit.automatic && this.clips.get(clipId)?.loop;
      writePart(parts, count++, clipId, time - previous.start, 1 - weight, holdEnd);
    }
    writePart(parts, count++, visit.state.clipId, elapsed, weight);
    parts.length = count;
    count = 0;
    for (const layer of this.machine.layers) {
      if (layer.weight > 0) writePart(layers, count++, layer.clipId, time, layer.weight);
    }
    layers.length = count;
    return { state: visit.state, weight, elapsed, parts, layers };
  }

  // Events belong to the destination as soon as a transition begins.
  intervals(from: number, to: number) {
    const first = this.index(Math.max(0, from));
    const last = this.index(to);
    const result = [];
    for (let i = first; i <= last; i++) {
      const { state, start } = this.visits[i];
      const end = Math.min(to, this.visits[i + 1]?.start ?? Infinity);
      result.push({ clipId: state.clipId, from: from < start ? -1 : from - start, to: end - start, start,
        ...(i < last ? { cutoff: end - start } : {}) });
    }
    for (const layer of this.machine.layers) {
      if (layer.weight > 0) result.push({ clipId: layer.clipId, from, to, start: 0 });
    }
    return result;
  }
}

// A missing channel blends with the current live value. Discrete channels
// release their mask as soon as the unkeyed side wins the switch.
export function mix(base: number | undefined, discrete: boolean, parts: Part[], layers: Part[],
  read: (part: Part) => number | undefined) {
  // A timeline has one state or a pair of states during a crossfade.
  // Blend two keys directly so even a very large live value cannot affect them.
  const first = parts[0], second = parts[1];
  let value: number | undefined;
  if (discrete) {
    const winner = second && second.weight >= 0.5 ? second : first;
    if (winner && winner.weight >= 0.5) value = read(winner);
  } else {
    const a = first && first.weight > 0 ? read(first) : undefined;
    const b = second && second.weight > 0 ? read(second) : undefined;
    if (a !== undefined && b !== undefined) value = a * first.weight + b * second.weight;
    else {
      // A live distribution has no scalar base. Hold the key until release.
      value = a ?? b;
      if (value !== undefined && base !== undefined) {
        const weight = a !== undefined ? first.weight : second.weight;
        if (weight < 1) value = base * (1 - weight) + value * weight;
      }
    }
  }
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.weight <= 0 || (discrete && layer.weight < 0.5)) continue;
    const sample = read(layer);
    if (sample === undefined) continue;
    const from = value ?? base;
    value = discrete || layer.weight === 1 || from === undefined
      ? sample : from * (1 - layer.weight) + sample * layer.weight;
  }
  return value;
}
