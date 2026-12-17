import assert from 'node:assert/strict';
import test from 'node:test';
import { MachineTimeline, machineSpan, mix } from '../src/Animation/Machine.ts';

const clips = new Map([[1, { duration: 2 }], [2, { duration: 1 }]]);
const graph = {
  entry: 'a', enabled: true,
  states: [{ id: 'a', clipId: 1 }, { id: 'b', clipId: 2 }],
  transitions: [{ from: 'a', to: 'b', fade: 0.5 }, { from: 'b', to: 'a', fade: 0 }],
  parameters: [{ id: 'p', name: 'Velocity', value: 0 }],
  layers: [{ clipId: 2, weight: 0.5 }, { clipId: 1, weight: 0 }],
};

test('automatic cycles and fades sample identically on direct, incremental and backward seeks', () => {
  const timeline = new MachineTimeline(graph, clips);
  const expected = timeline.pose(5.25);
  assert.equal(expected.state.id, 'b');
  assert.deepEqual(expected.parts, [
    { clipId: 1, time: 2.25, weight: 0.5 }, { clipId: 2, time: 0.25, weight: 0.5 },
  ]);
  assert.deepEqual(expected.layers, [{ clipId: 2, weight: 0.5, time: 5.25 }]);
  assert.equal(timeline.pose(3).state.id, 'a');
  assert.equal(timeline.pose(1).state.id, 'a');
  const stepped = new MachineTimeline(graph, clips);
  for (let i = 0; i <= 315; i++) stepped.pose(i / 60);
  assert.deepEqual(stepped.pose(5.25), expected);
  assert.deepEqual(timeline.intervals(1, 3.5), [
    { clipId: 1, from: 1, to: 2, start: 0, cutoff: 2 }, { clipId: 2, from: -1, to: 1, start: 2, cutoff: 1 },
    { clipId: 1, from: -1, to: 0.5, start: 3 }, { clipId: 2, from: 1, to: 3.5, start: 0 },
  ]);
});

test('parameter changes queue during fades, replay on seek and stay isolated per player', () => {
  const machine = { ...graph, transitions: [
    { from: 'a', to: 'b', fade: 1, condition: { parameter: 'p', op: '>=', value: 1 } },
    { from: 'b', to: 'a', fade: 0, condition: { parameter: 'p', op: '<', value: 1 } },
  ] };
  const first = new MachineTimeline(machine, clips);
  const second = new MachineTimeline(machine, clips);
  first.set(1, 'p', 1);
  first.set(1.25, 'p', 0);
  assert.equal(first.pose(2).state.id, 'a');
  assert.equal(first.pose(1.5).weight, 0.5);
  assert.equal(first.pose(1.5).state.id, 'b');
  assert.equal(second.pose(1.5).state.id, 'a');
  assert.equal(first.parameters(1).get('p'), 1);
  first.set(0.5, 'p', 0);
  assert.equal(first.pose(1.5).state.id, 'a');
});

test('mixer blends sparse channels against the supplied base, with ordered overrides and discrete switches', () => {
  const parts = [{ weight: 0.5, value: 10 }, { weight: 0.5, value: 20 }];
  const layers = [{ value: 30, weight: 0.5 }, { value: 40, weight: 0.25 }];
  const read = p => p.value;
  assert.equal(mix(2, false, parts, layers, read), 26.875);
  assert.equal(mix(2, true, parts, [], read), 20);
  assert.equal(mix(2, false, parts, [], p => p.value === 10 ? 10 : undefined), 6);
  assert.equal(mix(2, false, parts, layers, () => undefined), undefined);
});

test('scrubber spans an automatic cycle and a looping source holds its end when fading out', () => {
  assert.equal(machineSpan(graph, id => clips.get(id).duration), 3);
  const looping = new Map(clips);
  looping.set(1, { duration: 2, loop: true });
  assert.equal(new MachineTimeline(graph, looping).pose(2.1).parts[0].holdEnd, true);
});

test('discrete masks release at the midpoint and ignore layers below the threshold', () => {
  const read = part => part.value;
  const fade = time => [{ weight: 1 - time, value: 1 }, { weight: time }];
  assert.equal(mix(0, true, fade(0.49), [], read), 1);
  assert.equal(mix(0, true, fade(0.5), [], read), undefined);
  assert.equal(mix(1, true, fade(1), [{ weight: 0.4, value: 0 }], read), undefined);
  assert.equal(mix(1, true, fade(1), [{ weight: 0.5, value: 0 }], read), 0);
});

test('a distribution has no numeric fallback and only positive-weight keys control it', () => {
  const read = part => part.value;
  const from = { weight: 0.25, value: 8 };
  const to = { weight: 0.75, value: 4 };
  assert.equal(mix(undefined, false, [from, { weight: 0.75 }], [], read), 8);
  assert.equal(mix(undefined, false, [{ weight: 0.25 }, to], [], read), 4);
  assert.equal(mix(undefined, false, [from, to], [], read), 5);
  assert.equal(mix(1e30, false, [from, to], [], read), 5);
  assert.equal(mix(undefined, false, [], [from, to], read), 5);
  assert.equal(mix(undefined, false, [{ weight: 0, value: 3 }], [], read), undefined);
  assert.equal(mix(1e30, false, [{ weight: 1, value: 1 }], [], read), 1);
});

test('private playback rows reset held endpoints and leave captured poses unchanged', () => {
  const looping = new Map(clips);
  looping.set(1, { duration: 2, loop: true });
  const timeline = new MachineTimeline(graph, looping);
  const captured = timeline.pose(2.25);
  const output = { parts: [], layers: [] };
  timeline.pose(2.25, output);
  const outgoing = output.parts[0];
  const layer = output.layers[0];
  assert.equal(outgoing.holdEnd, true);
  for (const time of [2.5, 2.25, 1, 2, 3.5, 5.25, 0]) {
    const expected = new MachineTimeline(graph, looping).pose(time);
    const actual = timeline.pose(time, output);
    assert.equal(actual.parts[0], outgoing);
    assert.equal(actual.layers[0], layer);
    assert.deepEqual(actual, expected);
  }
  assert.deepEqual(captured, new MachineTimeline(graph, looping).pose(2.25));
});
