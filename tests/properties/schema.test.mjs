import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  codec, collection, defineComponent, field, flag, group, nullable, numeric, PropertyRegistry, text, vector3,
} from '../../src/Properties/Schema.ts';

test('user-defined components have stable IDs, discoverable capabilities and independent defaults', () => {
  const registry = new PropertyRegistry();
  const source = [0, 1, 0];
  const fields = {
    speed: field(numeric(0), 90, { animatable: true, scriptReadable: true, scriptWritable: true }),
    axis: field(vector3, source),
    clockwise: field(flag, true),
    label: field(text, 'Default'),
    selected: field(flag, false, { serializable: false }),
  };
  const rotator = registry.register(defineComponent('Rotator', fields));
  fields.speed = field(numeric(), 0);
  source[0] = 42;
  const definition = registry.find('Rotator');
  assert.equal(definition, rotator);
  assert.throws(() => registry.register(rotator), /Duplicate/);
  assert.throws(() => { definition.fields.speed.codec.min = -1; }, TypeError);
  assert.throws(() => { definition.entries[0].path.push('bad'); }, TypeError);
  assert.deepEqual(definition.entries.filter(e => e.animatable && e.scriptWritable).map(e => e.id), ['Rotator.speed']);
  const state = rotator.decode();
  assert.equal(state.speed, 90);
  assert.deepEqual(state.axis, [0, 1, 0]);
  state.axis[0] = 1;
  state.selected = true;
  assert.deepEqual(rotator.decode().axis, [0, 1, 0]);
  assert.deepEqual(rotator.encode(state), { speed: 90, axis: [1, 1, 0], clockwise: true, label: 'Default' });
  const patch = { clockwise: false, label: '', speed: 0 };
  assert.deepEqual(rotator.encodeOverrides(rotator.decodeOverrides(patch)), patch);
  assert.throws(() => rotator.decodeOverrides({ selected: true }), /Cannot override/);
  assert.throws(() => rotator.decode({ speed: -1 }), /Rotator.speed/);
});

test('sparse nested fields preserve null and falsy values without adding defaults', () => {
  const component = defineComponent('Test', {
    nested: group({ label: field(nullable(text), 'parent'), enabled: field(flag, true) }),
  });
  assert.deepEqual(component.decode(), { nested: { label: 'parent', enabled: true } });
  assert.deepEqual(component.encodeOverrides({ nested: { label: undefined } }), {});
  assert.deepEqual(component.decodeOverrides({}), {});
  for (const label of [null, '']) {
    const patch = { nested: { label, enabled: false } };
    assert.deepEqual(component.encodeOverrides(component.decodeOverrides(patch)), patch);
  }
  assert.throws(() => component.decode({ nested: null }), /Expected an object/);
  assert.throws(() => component.decode({ nested: { typo: true } }), /Test.nested.typo/);
  assert.throws(() => defineComponent('Test', { 'nested.label': field(text, '') }), /Invalid field ID/);
});

test('custom codecs convert both full and sparse snapshots with different authored and stored types', () => {
  const seconds = numeric(0);
  const duration = codec('duration', input => ({ ms: seconds.decode(input) * 1000 }),
    value => seconds.encode(value.ms / 1000));
  const timer = defineComponent('Timer', { durations: field(collection(duration), [{ ms: 500 }]) });
  const stored = { durations: [0, 1.5] };
  const live = timer.decode(stored);
  const snapshot = timer.encode(live);
  assert.deepEqual(timer.encode(timer.decode()), { durations: [0.5] });
  assert.deepEqual(timer.encodeOverrides(timer.decodeOverrides(stored)), stored);
  live.durations[1].ms = 50;
  assert.deepEqual(snapshot, { durations: [0, 1.5] });
  assert.deepEqual(stored, snapshot);
  assert.throws(() => timer.encode({ durations: [{ ms: Infinity }] }), /Timer.durations/);
});
