import test from 'node:test';
import assert from 'node:assert/strict';
import { readProperties } from '../src/Animation/Bindings.ts';
import {
  applyPreset, bind, copySelection, createClip, evaluate, insertKey, moveSelection,
  pasteSelection, properties, registry, rootPosition, setTangents,
} from '../src/Animation/Clip.ts';

const address = { nodeId: 3, instancePath: [7] };

test('each registered property binds to its own component and supported channels', () => {
  let clip = createClip();
  for (const property of properties) {
    const target = bind(address, property);
    const { labels, base } = registry[property];
    clip = insertKey(clip, 'x', 0, base, target);
    if (labels.length === 1) assert.equal(insertKey(clip, 'y', 1, base, target), clip);
  }
  assert.equal(clip.tracks.length, properties.length);
  assert.equal(insertKey(clip, 'x', 0, 1, { ...rootPosition, property: 'intensity' }), clip);
  assert.equal(insertKey(clip, 'x', 0, -1, bind(address, 'intensity')), clip);
  assert.equal(insertKey(clip, 'x', 0, 180, bind(address, 'spotOuterAngle')), clip);
});

test('activation switches at the key and rejects continuous curves, tangents and fractional values', () => {
  for (const property of ['enabled', 'cubeEnabled', 'lightEnabled', 'particleEnabled']) {
    const target = bind(address, property);
    const clip = insertKey(insertKey(createClip(), 'x', 0, 1, target), 'x', 1, 0, target);
    const selected = new Set([clip.tracks[0].channels.x[0].id]);
    assert.equal(evaluate(clip, 0.999, target).x, 1);
    assert.equal(evaluate(clip, 1, target).x, 0);
    assert.equal(insertKey(clip, 'x', 1.5, 0.5, target), clip);
    assert.equal(applyPreset(clip, target, selected, 'linear'), clip);
    assert.equal(setTangents(clip, target, selected, 'linked'), clip);
    assert.equal(evaluate(moveSelection(clip, target, selected, 0.5, 3), 0.5, target).x, 1);
  }
});

test('RGB channels remain independent and incompatible paste is rejected as a group', () => {
  const color = bind(address, 'color');
  const clip = insertKey(insertKey(createClip(), 'x', 0, 3, color), 'y', 1, 0.25, color);
  assert.deepEqual(evaluate(clip, 0.5, color), { x: 3, y: 0.25 });
  const ids = new Set(Object.values(clip.tracks[0].channels).flat().map(key => key.id));
  const copied = copySelection(clip, color, ids);
  assert.equal(pasteSelection(clip, bind(address, 'intensity'), copied, 0).clip, clip);
});

test('overshooting cubic handles cannot produce invalid spot angles or negative emission', () => {
  for (const [property, start, expected] of [['spotOuterAngle', 15, 1], ['emissionRate', 2, 0]]) {
    const target = bind(address, property);
    let clip = insertKey(insertKey(createClip(), 'x', 0, start, target), 'x', 1, start, target);
    const selected = new Set([clip.tracks[0].channels.x[0].id]);
    clip = applyPreset(clip, target, selected, 'cubic');
    clip = setTangents(clip, target, selected, 'linked', { side: 'outgoing', slope: -200 });
    assert.equal(evaluate(clip, 0.5, target).x, expected);
  }
});

test('property availability follows light type and preserves random and curve particle fields', () => {
  const light = { lightType: 'spot', color: [2, 1, 0, 0.5], spotRange: 8, spotInnerAngle: 5, spotOuterAngle: 25 };
  const particles = {
    emissions: { rate: { get: () => 10 } }, lifetime: { valueType: 'Constant', value: [4] },
    startSpeed: { valueType: 'Random' }, gravityModifier: { valueType: 'Curve' },
  };
  const values = readProperties({ Light: light, ParticleSystem: particles });
  assert.deepEqual(values.color, [2, 1, 0]);
  assert.deepEqual(values.spotRange, [8]);
  assert.deepEqual(values.emissionRate, [10]);
  assert.deepEqual(values.lifetime, [4]);
  assert.equal(values.startSpeed, undefined);
  assert.equal(values.gravityModifier, undefined);
  assert.equal(values.constant, undefined);
  const point = readProperties({ Light: { ...light, lightType: 'point', quadratic: 0.4 } });
  assert.equal(point.spotRange, undefined);
  assert.deepEqual(point.quadratic, [0.4]);
});

test('physical channels follow the authored mode, light type and temperature toggle', () => {
  const light = { lightType: 'point', lightingMode: 'Physical', color: [1, 1, 1, 1],
    luminousFlux: 800, illuminance: 100, temperatureK: 3000, sourceRadius: 0.25 };
  const values = readProperties({ Light: light });
  assert.equal(values.constant, undefined);
  assert.equal(values.linear, undefined);
  assert.equal(values.quadratic, undefined);
  assert.deepEqual(values.luminousFlux, [800]);
  assert.deepEqual(values.sourceRadius, [0.25]);
  assert.equal(values.illuminance, undefined);
  assert.equal(values.temperatureK, undefined);
  const sun = readProperties({ Light: { ...light, lightType: 'directional', useTemperature: true } });
  assert.deepEqual(sun.illuminance, [100]);
  assert.deepEqual(sun.temperatureK, [3000]);
  assert.equal(sun.sourceRadius, undefined);
  assert.equal(sun.luminousFlux, undefined);
});

test('camera color tracks enforce limits and stay inactive on Legacy cameras', () => {
  const values = mode => readProperties({ Camera: {
    colorPipeline: { get: () => mode }, exposureEV: { get: () => -1.5 },
    whiteBalanceK: { get: () => 3000 }, tint: { get: () => -7.5 },
  } });
  assert.deepEqual(values('Legacy'), {});
  assert.deepEqual(values('Linear HDR'), { exposureEV: [-1.5], whiteBalanceK: [3000], tint: [-7.5] });
  const target = bind(address, 'exposureEV');
  const clip = createClip();
  assert.equal(insertKey(clip, 'x', 0, 16.01, target), clip);
  assert.equal(insertKey(clip, 'x', 0, -17, target), clip);
  for (const [key, min, max] of [['whiteBalanceK', 2000, 12000], ['tint', -100, 100]]) {
    const channel = bind(address, key);
    assert.equal(insertKey(clip, 'x', 0, min - 1, channel), clip);
    assert.equal(insertKey(clip, 'x', 0, max + 1, channel), clip);
    assert.notEqual(insertKey(clip, 'x', 0, min, channel), clip);
  }
});

test('built-in clip IDs, channel order and virtual controls remain stable', () => {
  assert.deepEqual(properties, [
    'translate', 'rotate', 'scale', 'enabled', 'cubeEnabled', 'lightEnabled', 'intensity', 'color',
    'spotRange', 'spotInnerAngle', 'spotOuterAngle', 'constant', 'linear', 'quadratic',
    'luminousFlux', 'illuminance', 'sourceRadius', 'temperatureK',
    'particleEnabled', 'emissionRate', 'startSpeed', 'lifetime', 'gravityModifier', 'exposureEV',
    'whiteBalanceK', 'tint',
  ]);
  assert.deepEqual(registry.color.labels, ['R', 'G', 'B']);
  for (const id of ['translate', 'rotate', 'scale']) assert.deepEqual(registry[id].labels, ['X', 'Y', 'Z']);
  assert.ok(Object.isFrozen(registry));
  for (const id of properties) {
    assert.ok(Object.isFrozen(registry[id]) && Object.isFrozen(registry[id].labels));
  }
  const light = { lightType: 'directional', color: [1, 2, 3, 0.4] };
  assert.deepEqual(readProperties({ Cube: {}, Light: light }), {
    cubeEnabled: [1], lightEnabled: [1], intensity: [1], color: [1, 2, 3],
  });
});
