import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { checkRefresh, checkSurface } from './probe-checks.mjs';

const path = new URL('rendering-r9.6.samples.json.gz', import.meta.url);
const { refresh, surface } = JSON.parse(gunzipSync(readFileSync(path)));

test('a missing or displaced probe cannot retain a captured binding', () => {
  for (const key of ['missing', 'displaced', 'cancelled']) {
    const states = { ...refresh.states, [key]: { ...refresh.states[key], bound: true } };
    assert.throws(() => checkRefresh({ ...refresh, states }), new RegExp(key));
  }
});

test('reject stale output after recapture at a changed table pose', () => {
  const { changed, stale } = refresh.states;
  const states = { ...refresh.states, changed: { ...changed, hash: stale.hash } };
  assert.throws(() => checkRefresh({ ...refresh, states }), /moved geometry/);
});

test('reject leaked allocations, missing face timestamps and invalid filters', () => {
  for (const corrupt of [
    r => r.memory.allocatedBytes++,
    r => r.facesMs.pop(),
    r => { r.filterMs = -1; },
  ]) {
    const refreshes = JSON.parse(JSON.stringify(refresh.refreshes));
    corrupt(refreshes[7]);
    assert.throws(() => checkRefresh({ ...refresh, refreshes }));
  }
});

test('a matching center frame alone cannot pass the motion check', () => {
  const frames = surface.frames.slice();
  frames[13] = { ...frames[13], png: frames[11].png };
  assert.throws(() => checkSurface({ ...surface, frames }));
  assert.throws(() => checkSurface({ ...surface, motion: { ...surface.motion, difference: 0 } }));
});
