import test from 'node:test';
import assert from 'node:assert/strict';
import ClipDocument from '../src/AnimationEditor/ClipDocument.ts';
import { createClip, insertKey } from '../src/Animation/Clip.ts';

const initial = { id: 2, projectId: 1, revision: 1, descriptor: createClip() };
const keyed = value => insertKey(initial.descriptor, 'y', 0, value);

function fixture() {
  const writes = [];
  let record = initial;
  const storage = {
    async save(id, expectedRevision, descriptor) {
      assert.equal(id, record.id);
      assert.equal(expectedRevision, record.revision);
      writes.push(descriptor);
      record = { ...record, revision: expectedRevision + 1, descriptor };
      return record;
    },
    async read() { return record; },
  };
  return { storage, writes, doc: new ClipDocument(initial, 'Test', storage) };
}

test('a gesture saves once and undo/redo persist the same clip and key identities', async () => {
  const { doc, writes } = fixture();
  const last = keyed(3);
  doc.begin();
  doc.change(keyed(1));
  doc.change(last);
  assert.equal(writes.length, 0);
  doc.finish();
  await doc.flush();
  assert.equal(doc.revision, 2);
  doc.history(false);
  await doc.flush();
  assert.equal(doc.canUndo, false);
  doc.history(true);
  await doc.flush();
  assert.deepEqual(writes, [last, initial.descriptor, last]);
  assert.equal(doc.dirty, false);
  doc.begin();
  doc.change(keyed(9));
  doc.finish(true);
  assert.equal(doc.clip, last);
  assert.equal(writes.length, 3);
});

test('newer snapshots coalesce behind an outstanding save', async () => {
  const { doc, writes, storage } = fixture();
  const { promise, resolve } = Promise.withResolvers();
  const save = storage.save;
  storage.save = async (...args) => { await promise; return save(...args); };
  const first = keyed(1);
  const last = keyed(3);
  doc.change(first);
  doc.change(keyed(2));
  doc.change(last);
  assert.equal(doc.dirty, true);
  resolve();
  await doc.flush();
  assert.deepEqual(writes, [first, last]);
  assert.equal(doc.clip, last);
  assert.equal(doc.revision, 3);
});

test('failed saves retain later edits, retry checks the server revision', async () => {
  const { doc, storage, writes } = fixture();
  const save = storage.save;
  storage.save = async () => { throw Error('offline'); };
  doc.change(keyed(1));
  await doc.flush();
  assert.equal(doc.error, 'offline');
  const next = keyed(2);
  doc.change(next);
  storage.save = save;
  await doc.recover(false);
  assert.equal(doc.error, '');
  assert.deepEqual(writes, [next]);
});

test('a lost response is acknowledged without repeating the write', async () => {
  const { doc, storage, writes } = fixture();
  const save = storage.save;
  storage.save = async (...args) => { await save(...args); throw Error('timeout'); };
  doc.change(keyed(1));
  await doc.flush();
  await doc.recover(false);
  assert.equal(doc.revision, 2);
  assert.equal(doc.dirty, false);
  assert.equal(writes.length, 1);
});

test('a concurrent edit requires an explicit reload and leaves the local copy intact until then', async () => {
  const { doc, storage } = fixture();
  const remote = keyed(1);
  const local = keyed(4);
  await storage.save(initial.id, 1, remote);
  doc.change(local);
  await doc.flush();
  await doc.recover(false);
  assert.match(doc.error, /changed elsewhere/);
  assert.equal(doc.clip, local);
  await doc.recover(true);
  assert.equal(doc.clip, remote);
  assert.equal(doc.canUndo, false);
  assert.equal(doc.dirty, false);
});
