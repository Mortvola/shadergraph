/* global structuredClone */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { loads, replay } from './arena-model.mjs';
import { checkReplay, checkRestarts, reviewRooms } from './fixture-checks.mjs';

const raw = JSON.parse(gunzipSync(readFileSync(new URL('rendering-r9.1.samples.json.gz', import.meta.url))));

test('each shot hits an opponent after exactly 72 ticks and retires', () => {
  for (const load of Object.values(loads)) {
    const model = replay(load, 144);
    const live = new Map();
    for (const [tick, type, id, actor, target] of model.events) {
      if (type === 'fire') {
        assert(!live.has(id));
        assert.notEqual(actor % 2, target % 2);
        live.set(id, [tick, target]);
      } else {
        assert.equal(type, 'hit');
        assert.deepEqual(live.get(id), [tick - 72, actor]);
        live.delete(id);
      }
    }
    assert.equal(live.size, 0);
    assert(!model.shots.some(s => s.active));
    assert.equal(model.actors.reduce((n, a) => n + a.hits, 0), load.shots * 7);
  }
});

test('reject lost particles, altered targeting and stale replies', () => {
  const { outcome, cycles } = raw.arena.normal;
  const missing = structuredClone(outcome);
  missing.bursts[4][2]--;
  assert.throws(() => checkReplay(loads.normal, missing));
  const changed = structuredClone(outcome);
  changed.events[0][4] = 0;
  assert.throws(() => checkReplay(loads.normal, changed));
  assert.throws(() => checkRestarts([{ ...cycles[0], accepted: 2 }, ...cycles.slice(1)]));
  assert.throws(() => checkRestarts([{ ...cycles[0], instances: 1 }, ...cycles.slice(1)]));
});

test('reject a changed camera and a stale moving shadow', () => {
  const rooms = structuredClone(raw.rooms);
  rooms.control.frames[0].camera++;
  assert.throws(() => reviewRooms(rooms));
  rooms.control.frames[0].camera--;
  const row = rooms.control.motion.table.gpu.samples[0];
  row[7] = null;
  row[5]--;
  row[4] = row[8] + row[9];
  assert.throws(() => reviewRooms(rooms));
});
