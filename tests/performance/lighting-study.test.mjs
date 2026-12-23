import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { lightingTrial, relativeOrder, reviewLighting } from './lighting-checks.mjs';
import { arenaModes, lightingOrder, roomModes } from './lighting-plan.mjs';

const archive = new URL('rendering-r9.5.samples.json.gz', import.meta.url);
const { room, arena } = JSON.parse(gunzipSync(readFileSync(archive)));

test('each comparison runs three times in each relative order', () => {
  for (const modes of [roomModes, arenaModes]) {
    const groups = Array.from({ length: 6 }, (_, i) =>
      Object.fromEntries(lightingOrder(modes, i).map(mode => [mode, true])));
    for (const mode of modes.filter(k => k !== 'base')) {
      const order = relativeOrder(groups, mode);
      assert.equal(new Set(order).size, 6);
      order.forEach((index, i) => {
        const keys = Object.keys(groups[index]);
        assert.equal(keys.indexOf('base') < keys.indexOf(mode), i % 2 === 0);
      });
    }
  }
});

test('a missing composite or truncated pass list invalidates the trial', () => {
  const t = room.trials[1];
  const samples = t.gpu.samples.slice();
  const bad = { ...t, gpu: { ...t.gpu, samples } };
  samples[0] = samples[0].slice(0, -1);
  assert.throws(() => lightingTrial(bad, 1, false));
  samples[0].push(null);
  assert.throws(() => lightingTrial(bad, 1, false), /Final composite/);
});

test('wrong camera or light coverage fails even with valid timings', () => {
  assert.throws(() => reviewLighting({ ...room, after: room.before.toReversed() }, false));
  assert.throws(() => reviewLighting({ ...arena, coverage: { base: 1, narrow: 1 } }, true));
});

test('local shadow generation and extra pass ranges use separate columns', () => {
  const t = arena.trials[1];
  const sample = lightingTrial(t, 1, true);
  assert.equal(sample.rebuilds, 600);
  assert.equal(sample.metrics['Final composite'].active, 600);
  const samples = t.gpu.samples.slice();
  samples[0] = samples[0].slice();
  samples[0][7] = null;
  assert.throws(() => lightingTrial({ ...t, gpu: { ...t.gpu, samples } }, 1, true));
});

test('bloom timing must follow particle activity even when final pixels match', () => {
  const t = arena.trials[1];
  const samples = t.gpu.samples.slice();
  samples[0] = samples[0].slice();
  samples[0][samples[0].length - 3] = null;
  assert.throws(() => lightingTrial({ ...t, gpu: { ...t.gpu, samples } }, 1, true), /Unexpected bloom/);
});
