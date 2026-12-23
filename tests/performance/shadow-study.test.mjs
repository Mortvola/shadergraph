import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { checkShadows } from './shadow-checks.mjs';

const archive = new URL('rendering-r9.4.samples.json.gz', import.meta.url);
const { room, roomReference, arena, arenaReference } = JSON.parse(gunzipSync(readFileSync(archive)));
const data = { room, roomReference, arena, arenaReference };

test('reject stale output after a projectile disappears', () => {
  const frames = arena.frames.slice();
  frames[84] = { ...frames[84], png: frames[83].png };
  assert.throws(() => checkShadows({ ...data, arena: { ...arena, frames } }), /Output mismatch at 84/);
});

test('reject missing redraws even if the final image matches', () => {
  const frames = room.frames.map(row => row.name === 'eligibility' ? { ...row, passes: [] } : row);
  assert.throws(() => checkShadows({ ...data, room: { ...room, frames } }), /Redraw mask mismatch/);
});

test('reject a static copy without a corresponding build', () => {
  const frames = room.frames.map(row => row.name === 'static0'
    ? { ...row, passes: row.passes.filter(p => p.mode !== 'fixed') } : row);
  assert.throws(() => checkShadows({ ...data, room: { ...room, frames } }), /Static depth mismatch/);
});
