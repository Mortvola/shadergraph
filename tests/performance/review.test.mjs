import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { reviewLifetime, reviewMatrix } from './review-checks.mjs';

const path = new URL('rendering-r9.9.samples.json.gz',import.meta.url);
const { candidate } = JSON.parse(gunzipSync(readFileSync(path)));

function reject(name,changes) {
  for (const corrupt of changes) {
    const entry = globalThis.structuredClone(candidate[name]);
    corrupt(entry.result);
    assert.throws(() => reviewMatrix({ ...candidate,[name]:entry },'candidate'),assert.AssertionError,String(corrupt));
  }
}

test('require the frozen revision, images, workloads and clean history', () => {
  assert.throws(() => reviewMatrix(candidate,'baseline'),assert.AssertionError);
  reject('control',[
    t => t.inputs = 'other',
    t => t.before[1] = t.after[1] = 1,
    t => t.frames[2].png = 'other',
    t => t.motion.camera.gpu.samples.pop(),
    t => t.motion.still.writes.bufferBytes++,
  ]);
  reject('stress',[
    t => t.image += 'x',
    t => t.outcome.events.pop(),
    t => t.writes.draws--,
    t => t.writes.bufferBytes = -1,
    t => t.writes.bufferWrites = 0,
    t => t.trial.gpu.lost.push(t.trial.first),
  ]);
});

test('reject stale completions, retained objects and allocation drift', () => {
  for (const corrupt of [
    t => t.batches[1].cycles[3].accepted++,
    t => t.batches[2].cycles[7].instances++,
    t => t.batches[3].active[3].geometry++,
    t => t.batches[4].live.actor++,
    t => t.batches.pop(),
    t => t.retired.rendererReleased = false,
  ]) {
    const copy = globalThis.structuredClone(candidate.lifetime.result);
    corrupt(copy);
    assert.throws(() => reviewLifetime(copy),assert.AssertionError,String(corrupt));
  }
});
