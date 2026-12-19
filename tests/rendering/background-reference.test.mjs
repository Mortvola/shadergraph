import assert from 'node:assert/strict';
import test from 'node:test';
import { mat4d } from 'wgpu-matrix';
import { backgroundColor, backgroundDirection } from './background-reference.mjs';

const identity = mat4d.identity();
const lens = mat4d.perspective(Math.PI / 2, 2, 0.1, 1000);
const halfPi = Math.PI / 2;
function close(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-10, actual + ' vs ' + expected));
}

test('perspective rays use the active aspect, vertical FOV and top-left UV origin', () => {
  close(backgroundDirection(0.5, 0.5, lens, identity), [0, 0, -1]);
  close(backgroundDirection(0.25, 0, lens, identity), [-1, 1, -1].map(v => v / Math.sqrt(3)));
  const narrow = mat4d.perspective(Math.PI / 3, 1, 1, 20);
  close(backgroundDirection(0.5, 1, narrow, identity), [0, -0.5, -Math.sqrt(3) / 2]);
});

test('translation is ignored and camera rotation and inverse environment yaw cancel', () => {
  const camera = mat4d.rotationY(halfPi);
  mat4d.setTranslation(camera, [300, -90, 12], camera);
  close(backgroundDirection(0.5, 0.5, lens, camera), [-1, 0, 0]);
  close(backgroundDirection(0.5, 0.5, lens, identity, halfPi), [1, 0, 0]);
  close(backgroundDirection(0.9, 0.3, lens, camera, halfPi), backgroundDirection(0.9, 0.3, lens, identity));
  close(backgroundDirection(0.5, 0.5, lens, identity, -Math.PI), [0, 0, 1]);
});

test('orthographic scene grid and output lenses have parallel rays even at the poles', () => {
  for (const near of [-200, 0.1]) {
    const projection = mat4d.ortho(-5, 5, -2, 2, near, 200);
    for (const [u, v] of [[0, 0], [0.5, 0.5], [1, 1]]) {
      for (const sign of [-1, 1]) {
        close(backgroundDirection(u, v, projection, mat4d.rotationX(sign * halfPi), 1.2), [0, sign, 0]);
      }
    }
  }
});

test('default and unavailable backgrounds preserve the fallback, zero brightness gives opaque black', () => {
  assert.equal(backgroundColor({ mode: 'Default', sample: () => assert.fail() }), null);
  assert.equal(backgroundColor({ mode: 'Environment', intensity: 1 }), null);
  const settings = { mode: 'Environment', intensity: 0, sample: () => [65504, 1, 0] };
  close(backgroundColor(settings), [0, 0, 0, 1]);
  close(backgroundColor({ ...settings, intensity: 3.4028234663852886e38 }), [1, 1, 1, 1]);
});

test('sample mip zero and scale linear HDR before the scene display transform', () => {
  const ray = [0, 0, -1];
  const sample = (direction, level) => {
    assert.deepEqual(direction, ray);
    assert.equal(level, 0);
    return [2, 2, 2];
  };
  close(backgroundColor({ mode: 'Environment', intensity: 0.25, sample }, ray),
    [0.7353569830524495, 0.7353569830524495, 0.7353569830524495, 1]);
});
