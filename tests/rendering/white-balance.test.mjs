import assert from 'node:assert/strict';
import test from 'node:test';
import { mat3, vec3 } from 'wgpu-matrix';
import { WhiteBalance } from '../../src/Renderer/WhiteBalance.ts';
import { temperatureRGB } from '../../src/Renderer/Photometry.ts';

test('white balance adapts warm light to D65 and retains the padded matrix between edits', () => {
  const balance = new WhiteBalance();
  const { matrix } = balance;
  assert.equal(matrix.byteLength, 48);
  assert.equal(balance.update(6500, 0), false);
  assert.deepEqual(matrix, mat3.identity());
  for (const k of [2000, 2700, 3000, 3200.5, 4000]) {
    const white = [];
    temperatureRGB(k, white);
    assert.equal(balance.update(k, 0), true);
    assert.equal(balance.update(k, 0), false);
    assert.equal(balance.matrix, matrix);
    for (const value of vec3.transformMat3(white, matrix)) assert.ok(Math.abs(value - 1) < 1e-6);
  }
  assert.equal(balance.update(6500, 0), true);
  assert.deepEqual(matrix, mat3.identity());
});

test('camera tint direction and temperature remain stable throughout the control range', () => {
  const balance = new WhiteBalance();
  const neutral = [1, 1, 1];
  for (let k = 2000; k <= 12000; k += 10) {
    let previous = -Infinity;
    for (const tint of [-100, -50, 0, 50, 100]) {
      balance.update(k, tint);
      assert.ok(balance.matrix.every(Number.isFinite));
      const [r, g, b] = vec3.transformMat3(neutral, balance.matrix);
      const magenta = (r + b) / 2 - g;
      assert.ok(magenta > previous);
      previous = magenta;
      if (k === 6500) assert.equal(Math.sign(magenta), Math.sign(tint));
      if (!tint) assert.equal(Math.sign(r - b), Math.sign(k - 6500));
    }
  }
});
