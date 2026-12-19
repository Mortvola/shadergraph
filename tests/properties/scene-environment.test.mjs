import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readSceneEnvironment, sceneEnvironmentProperties as properties, sceneEnvironmentState, sceneEnvironmentUpdate,
} from '../../src/Properties/SceneEnvironment.ts';

const defaults = { assetId: null, intensity: 1, rotation: 0, backgroundMode: 'Default', backgroundIntensity: 1 };
const environment = { ...defaults, assetId: 42, intensity: 0, rotation: -Math.PI / 2,
  backgroundMode: 'Environment', backgroundIntensity: 0 };

test('legacy scenes get independent defaults without mutating the scene descriptor', () => {
  const scene = Object.freeze({ id: 1, defaultCameraRevision: 9 });
  const first = readSceneEnvironment(scene);
  assert.deepEqual(first, { environment: defaults, environmentRevision: 0 });
  first.environment.assetId = 4;
  assert.deepEqual(readSceneEnvironment(scene).environment, defaults);
  assert.deepEqual(properties.encode(properties.decode()), defaults);
});

test('scene properties have stable IDs and only numeric controls allow runtime writes', () => {
  assert.deepEqual(properties.entries.map(entry => entry.id), [
    'SceneEnvironment.assetId', 'SceneEnvironment.intensity',
    'SceneEnvironment.rotation', 'SceneEnvironment.backgroundMode', 'SceneEnvironment.backgroundIntensity',
  ]);
  assert.deepEqual(properties.entries.filter(entry => entry.scriptWritable).map(entry => entry.id),
    ['SceneEnvironment.intensity', 'SceneEnvironment.rotation', 'SceneEnvironment.backgroundIntensity']);
  for (const entry of properties.entries) {
    assert(entry.serializable && entry.scriptReadable && !entry.animatable && !entry.overridable);
    assert.throws(() => properties.decodeOverrides({ [entry.path[0]]: entry.defaultValue }), /Cannot override/);
  }
});

test('scene reads and updates preserve zero, radians and explicit clearing across JSON round trips', () => {
  for (const assetId of [null, 42, 2147483647]) {
    const settings = { ...environment, assetId };
    const state = { environment: settings, environmentRevision: 7 };
    const saved = sceneEnvironmentState.encode(state);
    assert.notEqual(saved.environment, settings);
    const loaded = readSceneEnvironment({ ...JSON.parse(JSON.stringify(saved)), defaultCameraRevision: 8 });
    assert.deepEqual(loaded, state);
    const update = { environment: loaded.environment, expectedRevision: 7 };
    const encoded = sceneEnvironmentUpdate.encode(update);
    loaded.environment.rotation = 0;
    assert.deepEqual(sceneEnvironmentUpdate.decode(encoded), { environment: settings, expectedRevision: 7 });
  }
});

test('reject invalid settings consistently across property, read and write boundaries', () => {
  for (const [key, invalid] of Object.entries({
    assetId: [0, -1, 1.5, '42', 2147483648, NaN],
    intensity: [null, -1, NaN, Infinity, Number.MAX_VALUE, '1'],
    rotation: [null, NaN, -Infinity, '90'],
    backgroundMode: [null, 'Sky'],
    backgroundIntensity: [null, -1, Infinity, NaN, Number.MAX_VALUE, '0'],
    exposure: [1],
  })) {
    for (const value of invalid) {
      const bad = { ...environment, [key]: value };
      assert.throws(() => properties.decode(bad), TypeError);
      assert.throws(() => readSceneEnvironment({ environment: bad, environmentRevision: 0 }), TypeError);
      assert.throws(() => sceneEnvironmentUpdate.encode({ environment: bad, expectedRevision: 0 }), TypeError);
    }
  }
});

test('persistence requires a complete snapshot and a distinct valid scene revision', () => {
  for (const revision of [undefined, null, -1, 0.5, '1', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => readSceneEnvironment({ environment, environmentRevision: revision }), TypeError);
    assert.throws(() => sceneEnvironmentUpdate.decode({ environment, expectedRevision: revision }), TypeError);
  }
  for (const missing of Object.keys(defaults)) {
    const partial = { ...environment };
    delete partial[missing];
    assert.throws(() => readSceneEnvironment({ environment: partial, environmentRevision: 1 }), TypeError);
    assert.throws(() => sceneEnvironmentUpdate.decode({ environment: partial, expectedRevision: 0 }), TypeError);
  }
  assert.throws(() => readSceneEnvironment({ environmentRevision: 1 }), TypeError);
  assert.throws(() => sceneEnvironmentUpdate.decode({ environment, expectedRevision: 0, revision: 1 }), TypeError);
});

test('only a completely absent tree snapshot falls back to the scene descriptor', () => {
  const saved = { environment, environmentRevision: 3 };
  assert.deepEqual(readSceneEnvironment({}, saved), saved);
  const newer = { environment: defaults, environmentRevision: 4 };
  assert.deepEqual(readSceneEnvironment(newer, saved), newer);
  assert.throws(() => readSceneEnvironment({ environmentRevision: 4 }, saved), TypeError);
  assert.throws(() => readSceneEnvironment({ environment: defaults }, saved), TypeError);
});

test('only complete legacy Default snapshots upgrade on read and never on write', () => {
  const old = Object.freeze({ assetId: 7, intensity: 0, rotation: 2, backgroundMode: 'Default' });
  const state = { environment: old, environmentRevision: 12 };
  const upgraded = { environment: { ...old, backgroundIntensity: 1 }, environmentRevision: 12 };
  assert.deepEqual(readSceneEnvironment(state), upgraded);
  assert.deepEqual(readSceneEnvironment({}, state), upgraded);
  assert.throws(() => sceneEnvironmentUpdate.decode({ environment: old, expectedRevision: 12 }), TypeError);
  for (const bad of [{ ...old, extra: 1 }, { ...old, backgroundIntensity: undefined },
    { ...old, backgroundMode: 'Environment' }, { backgroundMode: 'Default' }]) {
    assert.throws(() => readSceneEnvironment({ ...state, environment: bad }), TypeError);
  }
});
