import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { reviewSession } from './schedule-checks.mjs';

const path = new URL('rendering-r9.8.samples.json.gz',import.meta.url);
const { headless } = JSON.parse(gunzipSync(readFileSync(path)));

function reject(mode,timed,changes) {
  const index = headless.trials.findIndex(t => t.mode === mode && t.timed === timed);
  for (const corrupt of changes) {
    const trials = [...headless.trials];
    trials[index] = globalThis.structuredClone(trials[index]);
    corrupt(trials[index]);
    assert.throws(() => reviewSession({ ...headless,trials }),assert.AssertionError,String(corrupt));
  }
}

test('reject timing loss and mislabeled stages', () => {
  reject('still',true,[
    t => t.gpu.lost.push(t.first),
    t => t.gpu.samples[0][0]++,
    t => t.gpu.samples[0][5]++,
    t => t.rows[0][9] = null,
    t => t.rows[0][7]++,
    t => t.rows.pop(),
    t => t.drain = -1,
  ]);
});

test('reject wrong camera work or missing cuts', () => {
  reject('move',false,[
    t => t.changed = t.before,
    t => t.after = t.changed,
    t => t.writes.bufferBytes--,
    t => t.gpu = {},
  ]);
  reject('autoCut',true,[
    t => t.resets--,
    t => t.gpu.samples[0][11] = null,
  ]);
});

test('reject hidden sessions, paused playback and changed captures', () => {
  assert.throws(() => reviewSession({ ...headless,visibility: ['hidden','visible'] }));
  for (const change of [{ resumed: headless.control.paused },{ png: 'changed' }]) {
    assert.throws(() => reviewSession({ ...headless,control: { ...headless.control,...change } }));
  }
});

test('a late callback is paired with the preceding frame, including at the warmup boundary', () => {
  const trials = [...headless.trials];
  const t = trials[0] = globalThis.structuredClone(trials[0]);
  for (const row of t.rows) row.splice(1,5,16.67,1,0.2,0,2);
  t.rows[0][1] = 33;
  t.rows[3][5] = 20;
  t.rows[4][1] = 33;
  t.rows[4][3] = 18;
  t.rows[5][1] = 33;
  t.rows[6][1] = 25;
  const { late,longest,preceding } = reviewSession({ ...headless,trials }).runs.plain[0].still;
  assert.equal(late,3);
  assert.equal(longest,2);
  assert.deepEqual(preceding,{ host: 1,dispatch: 1,combined: 2,gpu: 0,missing: 1 });
});
