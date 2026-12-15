import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPreset, controlValues, copySelection, createClip, deleteSelection, evaluate, insertKey,
  moveSelection, pasteSelection, setClipTiming, rootPosition as target, setTangents, slope,
} from '../src/Animation/Clip.ts';
import ClipDocument from '../src/AnimationEditor/ClipDocument.ts';

const line = insertKey(insertKey(createClip(4), 'x', 0, 0), 'x', 2, 8);
const curve = clip => clip.tracks[0].channels.x;
const ids = (...keys) => new Set(keys.map(key => key.id));
const first = ids(curve(line)[0]);

test('easing presets use seconds, hold endpoints and preserve neighboring segments', () => {
  for (const [preset, halfway] of [['ease-in', 3], ['ease-out', 5], ['ease-in-out', 4]]) {
    const clip = applyPreset(line, target, first, preset);
    assert.equal(evaluate(clip, 1).x, halfway);
    assert.equal(evaluate(clip, 2).x, 8);
    assert.equal(evaluate(clip, 3).x, 8);
    assert.equal(evaluate(JSON.parse(JSON.stringify(clip)), 0.5).x, evaluate(clip, 0.5).x);
  }
  const cubic = applyPreset(line, target, first, 'cubic');
  assert.equal(evaluate(cubic, 0.5).x, 1.25);
  assert.equal(evaluate(line, 0.5).x, 2);
  assert.deepEqual(controlValues(curve(cubic), 0), [0, 8]);
});

test('automatic slopes respond to neighbors, linked and broken handles edit the intended sides', () => {
  const clip = insertKey(line, 'x', 1, 4);
  const middle = ids(curve(clip)[1]);
  assert.equal(slope(curve(clip), 1, 'incoming'), 4);
  assert.equal(slope(curve(insertKey(clip, 'x', 1, 12)), 1, 'outgoing'), 0);
  const linked = setTangents(clip, target, middle, 'linked', { side: 'incoming', slope: 3 });
  const broken = setTangents(linked, target, middle, 'broken', { side: 'outgoing', slope: -2 });
  assert.equal(slope(curve(linked), 1, 'outgoing'), 3);
  assert.equal(slope(curve(broken), 1, 'incoming'), 3);
  assert.equal(slope(curve(broken), 1, 'outgoing'), -2);
  assert.deepEqual(setTangents(broken, target, middle, 'auto'), clip);
  assert.equal(setTangents(clip, target, middle, 'linked', { side: 'incoming', slope: Infinity }), clip);
});

test('group edits, paste and delete are atomic across axes and preserve relative spacing', () => {
  const clip = insertKey(applyPreset(line, target, first, 'ease-in'), 'y', 0.5, 3);
  const selected = ids(curve(clip)[0], clip.tracks[0].channels.y[0]);
  assert.equal(moveSelection(clip, target, selected, 2), clip);
  assert.equal(moveSelection(clip, target, selected, -1), clip);
  const moved = moveSelection(clip, target, selected, 1, 5);
  assert.deepEqual(evaluate(moved, 1), { x: 5, y: 8 });
  assert.equal(moved.tracks[0].channels.y[0].time, 1.5);
  const copied = copySelection(clip, target, selected);
  assert.equal(pasteSelection(clip, target, copied, 2).clip, clip);
  assert.equal(pasteSelection(clip, target, copied, 4).clip, clip);
  const pasted = pasteSelection(clip, target, copied, 3);
  assert.equal(pasted.ids.size, 2);
  assert.ok([...pasted.ids].every(id => !selected.has(id)));
  assert.deepEqual(curve(pasted.clip)[2].tangent, curve(clip)[0].tangent);
  assert.equal(pasted.clip.tracks[0].channels.y[1].time, 3.5);
  assert.deepEqual(deleteSelection(pasted.clip, target, pasted.ids), clip);
});

test('timing edits preserve key times and reject truncation or invalid frame rates', () => {
  assert.equal(setClipTiming(line, 2, 60).tracks, line.tracks);
  assert.throws(() => setClipTiming(line, 1, 60), /beyond/);
  for (const rate of [0, -1, 1.5, Infinity]) assert.throws(() => setClipTiming(line, 4, rate));
});

test('a canceled curve drag writes nothing and a committed gesture is one undo step', async () => {
  const record = { id: 1, revision: 1, descriptor: line };
  const writes = [];
  const doc = new ClipDocument(record, 'Curve', { async save(id, revision, descriptor) {
    writes.push(descriptor);
    return { id, revision: revision + 1, descriptor };
  } });
  doc.begin();
  doc.change(moveSelection(line, target, first, 0.25, 3));
  doc.finish(true);
  assert.equal(doc.clip, line);
  assert.equal(writes.length, 0);
  doc.begin();
  doc.change(moveSelection(line, target, first, 0.5, 3));
  doc.change(moveSelection(line, target, first, 1, 4));
  doc.finish();
  await doc.flush();
  assert.equal(writes.length, 1);
  doc.history(false);
  assert.equal(doc.clip, line);
});
