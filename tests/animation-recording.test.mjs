import test from 'node:test';
import assert from 'node:assert/strict';
import { createClip, insertKey, recordTake, rootPosition, evaluate, sample } from '../src/Animation/Clip.ts';
import ClipDocument from '../src/AnimationEditor/ClipDocument.ts';

const base = { ...createClip(3, 30), loop: true };
const edit = (time, value, axis = 'x', target = rootPosition) => ({ time, value, axis, target, before: 0 });
const take = { start: 1, time: 2, fps: 10, reduce: false, edits: [
  edit(1.18, 1), edit(1.21, 2), edit(1.5, 3),
] };

test('recording uses its own rate, keeps the last edit per sample and fills held frames', () => {
  const clip = recordTake(base, take);
  assert.equal(clip.frameRate, 30);
  assert.equal(clip.loop, true);
  assert.deepEqual(clip.tracks[0].channels.x.map(k => [k.time, k.value]), [
    [1.1, 0], [1.2, 2], [1.3, 2], [1.4, 2], [1.5, 3],
    [1.6, 3], [1.7, 3], [1.8, 3], [1.9, 3], [2, 3],
  ]);
  assert.equal(evaluate(clip, 0).x, 0);
  assert.equal(recordTake(base, { ...take, edits: [] }), base);
});

test('only touched channels in the recorded interval are replaced', () => {
  let source = insertKey(base, 'y', 1.3, 7);
  for (const t of [0, 1.3, 2.5]) source = insertKey(source, 'x', t, 10);
  const result = recordTake(source, { ...take, reduce: true });
  const { x, y } = result.tracks[0].channels;
  assert.equal(y, source.tracks[0].channels.y);
  assert.equal(x[0], source.tracks[0].channels.x[0]);
  assert.equal(x.at(-1), source.tracks[0].channels.x.at(-1));
  assert.deepEqual(x.map(k => k.time), [0, 1.1, 1.2, 1.4, 1.5, 2, 2.5]);
  assert.equal(sample(x, 1.1), 10);
  assert.equal(sample(x, 1.3), 2);
});

test('reduction retains the same motion and exact stop time, including step changes', () => {
  const enabled = { ...rootPosition, property: 'enabled' };
  const input = { ...take, time: 1.965, edits: [...take.edits,
    edit(1.2, 1, 'x', enabled), edit(1.6, 0, 'x', enabled), edit(1.96, 5),
  ] };
  const raw = recordTake(base, input);
  const reduced = recordTake(base, { ...input, reduce: true });
  for (const [i, track] of reduced.tracks.entries()) {
    const keys = track.channels.x;
    assert.ok(keys.length < raw.tracks[i].channels.x.length);
    assert.equal(keys.at(-1).time, input.time);
    for (let tick = 0; tick <= 200; tick++) {
      assert.equal(sample(keys, tick / 100), sample(raw.tracks[i].channels.x, tick / 100));
    }
  }
  assert.ok(reduced.tracks[1].channels.x.every(key => key.interpolation === 'step'));
  assert.equal(evaluate(reduced, 1.965).x, 5);
});

test('a take on several targets and material alpha saves once and undoes together', async () => {
  const material = { ...rootPosition, nodeId: 7, component: 'Cube', property: 'material:Cube:4:color:legacy_tint' };
  const edits = [...take.edits, edit(1.4, 0.5, 'w', material), edit(1.5, 8, 'z')];
  const writes = [];
  const doc = new ClipDocument({ id: 1, revision: 1, descriptor: base }, 'Take', {
    async save(id, revision, descriptor) {
      writes.push(descriptor);
      return { id, revision: revision + 1, descriptor };
    },
  });
  doc.change(recordTake(base, { ...take, edits }));
  await doc.flush();
  assert.equal(writes.length, 1);
  assert.equal(evaluate(doc.clip, 2, material).w, 0.5);
  assert.deepEqual(evaluate(doc.clip, 2), { x: 3, z: 8 });
  doc.history(false);
  assert.equal(doc.clip, base);
  assert.equal(doc.canUndo, false);
  await doc.flush();
});

test('an immediate edit after seeking preserves the pose before the take', () => {
  const result = recordTake(base, { ...take, reduce: true, edits: [edit(1, 9)] });
  assert.equal(evaluate(result, 0.9).x, 0);
  assert.equal(evaluate(result, 1).x, 9);
  assert.deepEqual(result.tracks[0].channels.x.map(k => k.time), [0.9, 1, 2]);
});
