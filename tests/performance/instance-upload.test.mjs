import assert from 'node:assert/strict';
import test from 'node:test';
import InstanceUpload from '../../src/Renderer/InstanceUpload.ts';

function fixture() {
  const stream = new InstanceUpload();
  const words = new Uint32Array(16000);
  const buffer = new Uint32Array(words.length);
  const calls = [];
  const queue = {
    writeBuffer(target, offset, source, start, length) {
      assert.equal(offset, start * 4);
      calls.push([offset, length * 4]);
      target.set(source.subarray(start, start + length), offset / 4);
    },
  };
  function upload(count, target = buffer, source = words) {
    stream.write(queue, target, source.buffer, count);
    assert.deepEqual(target.subarray(0, count), source.subarray(0, count));
    return calls.splice(0);
  }
  return { stream, words, buffer, upload };
}

test('initialize once, preserve bit changes and coalesce disjoint edits', () => {
  const { words, upload } = fixture();
  assert.deepEqual(upload(16), [[0, 64]]);
  assert.deepEqual(upload(16), []);
  words[2] = 0x80000000;
  assert.deepEqual(upload(16), [[8, 4]]);
  words[0] = 0x7fc00001;
  words[14] = 1;
  assert.deepEqual(upload(16), [[0, 60]]);
  assert.deepEqual(upload(16), []);
  words[0]++;
  assert.deepEqual(upload(16), [[0, 4]]);
});

test('compare retained bytes after shrink, reorder, source and target replacement', () => {
  const { words, upload, buffer } = fixture();
  words[0] = 1;
  words[17] = 2;
  upload(32);
  assert.deepEqual(upload(16), []);
  words[17]++;
  assert.deepEqual(upload(32), [[68, 4]]);
  const source = words.slice();
  source.copyWithin(0, 16, 32);
  assert.deepEqual(upload(32, buffer, source), [[0, 8]]);
  assert.deepEqual(upload(32, new Uint32Array(32), source), [[0, 128]]);
});

test('capacity growth initializes previously unused words and stable frames reuse storage', () => {
  const { words, upload, stream } = fixture();
  upload(16);
  assert.equal(stream.previous.length, 16);
  upload(24);
  assert.equal(stream.previous.length, 32);
  assert.deepEqual(upload(32), [[96, 32]]);
  words[15999] = 7;
  upload(16000);
  const previous = stream.previous;
  assert.deepEqual(upload(16000), []);
  assert.equal(stream.previous, previous);
});

test('a failed write cannot suppress a retry or publish an abandoned edit', () => {
  const { stream, buffer, words, upload } = fixture();
  upload(16);
  words[5] = 123;
  assert.throws(() => stream.write({ writeBuffer() { throw new Error('failed'); } }, buffer, words.buffer, 16));
  assert.deepEqual(upload(16), [[20, 4]]);
  words[5] = 77;
  words[5] = 123;
  assert.deepEqual(upload(16), []);
});
