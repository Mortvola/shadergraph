import test from 'node:test';
import assert from 'node:assert/strict';
import { bind, rootPosition, targetKey } from '../src/Animation/Clip.ts';
import { compilePreview } from '../src/Animation/TrackBindings.ts';
import { compileSequence } from '../src/Animation/Sequence.ts';

const curve = value => [{ time: 0, value, interpolation: 'linear' }];
const tint = bind(rootPosition, 'material:Cube:42:color:tint');

test('preview keeps sparse curve references and recompiles only for a new clip revision', () => {
  const channels = { w: curve(0.5) };
  let reads = 0;
  const track = { target: tint, get channels() { reads++; return channels; } };
  const clip = { duration: 2, tracks: [track] };
  const preview = compilePreview(compileSequence(1, clip, () => undefined));
  const initial = reads;
  assert.ok(initial > 0);
  for (const time of [0, 1, 2, 0.25]) {
    const row = preview(time).sampled.get(targetKey(tint));
    assert.deepEqual(Object.keys(row.values), ['3']);
    assert.equal(row.values[3], 0.5);
    assert.equal(row.spec.labels[3], 'A');
  }
  assert.equal(reads, initial);
  const next = { ...clip, tracks: [{ target: tint, channels: { x: curve(1) } }] };
  const updated = compilePreview(compileSequence(1, next, () => undefined));
  assert.deepEqual(updated(0).sampled.get(targetKey(tint)).values, [1]);
});

test('preview counts overlapping sequence channels once and releases conflicts on seek', () => {
  const child = { duration: 1, tracks: [{ target: tint, channels: { w: curve(0.9) } }] };
  const clip = { duration: 3, tracks: [{ target: tint, channels: { x: curve(0.2), w: curve(0.5) } }],
    sequence: [1, 1.25].map(time => ({ kind: 'clip', clipId: 2, time })) };
  const preview = compilePreview(compileSequence(1, clip, () => child));
  for (const time of [1, 1.5, 2]) {
    const { sampled, conflicts } = preview(time);
    assert.equal(conflicts, 1);
    assert.equal(sampled.get(targetKey(tint)).conflicts, 8);
    assert.equal(sampled.get(targetKey(tint)).values[0], 0.2);
  }
  assert.equal(preview(2.25).conflicts, 0);
  assert.equal(preview(0).conflicts, 0);
});

test('invalid numeric IDs cannot alias self in pinned preview', () => {
  const malformed = { ...rootPosition, nodeId: NaN };
  const clip = { duration: 1, tracks: [{ target: malformed, channels: { x: curve(99) } }] };
  const preview = compilePreview(compileSequence(1, clip, () => undefined));
  assert.equal(preview(0).sampled.size, 0);
});
