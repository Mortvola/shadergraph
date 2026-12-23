import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { reviewAudit, reviewPlayback } from './full-checks.mjs';

const path = new URL('rendering-r9.7.samples.json.gz', import.meta.url);
const { playback, audit } = JSON.parse(gunzipSync(readFileSync(path)));

test('reject changed controls, stale bindings and missing stages', () => {
  for (const corrupt of [
    a => a.directViews.reverse(),
    a => a.fullViews.reverse(),
    a => a.stale = 'Ready',
    a => a.restored = a.direct,
    a => a.cleared = a.full,
    a => a.moved = a.full,
    a => a.movable--,
    a => a.fullShadow.departed = 0,
    a => a.table.moved.hits++,
    a => a.memory.resident++,
    a => a.storage.levels.pop(),
    a => delete a.ms.decode,
    a => a.ms.total += 100,
  ]) {
    const copy = globalThis.structuredClone(audit);
    corrupt(copy);
    assert.throws(() => reviewAudit(copy),assert.AssertionError,String(corrupt));
  }
});

test('reject mismatched frames, receiver timestamps and draw counts', () => {
  for (const corrupt of [
    t => t.hash = audit.direct,
    t => t.rows.pop(),
    t => t.writes.draws--,
    t => t.gpu.samples[0].pop(),
    t => t.gpu.samples[0][10] = null,
  ]) {
    const trials = [...playback.trials];
    trials[2] = globalThis.structuredClone(trials[2]);
    corrupt(trials[2]);
    assert.throws(() => reviewPlayback({ ...playback,trials },audit),assert.AssertionError,String(corrupt));
  }
});

test('distinguish transport outliers from chart, filter and fallback failures', () => {
  for (const corrupt of [
    p => p.count--,
    p => p.edge = 1,
    p => p.rays[0]++,
    p => p.raw++,
    p => p.nearest = 0,
    p => p.field = p.full,
    p => p.strongest = 'Unknown',
    p => p.dense[2] = p.raw,
  ]) {
    const copy = globalThis.structuredClone(audit);
    corrupt(copy.points[0]);
    assert.throws(() => reviewAudit(copy),assert.AssertionError,String(corrupt));
  }
});
