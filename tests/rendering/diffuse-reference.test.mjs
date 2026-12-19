import assert from 'node:assert/strict';
import test from 'node:test';
import { EnvironmentMemory, environmentLimits } from '../../src/Environment/EnvironmentMemory.ts';
import { diffuseLighting, irradianceOverPi, lookupDirection } from './diffuse-reference.mjs';
import { transmission } from './coat-energy.mjs';

function close(actual, expected, tolerance = 1e-10) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= tolerance,
    'channel ' + i + ' expected ' + expected[i] + ', got ' + value));
}

const white = [1, 1, 1];
const axis = [0, 0, -1];
const edge = [Math.SQRT1_2, 0, Math.SQRT1_2];
const corner = white.map(v => v / Math.sqrt(3));

test('normalized diffuse convolution preserves constant HDR on faces, edges and corners', () => {
  for (const n of [axis, edge, corner, [0, -1, 0]]) {
    for (const color of [white, [0, 4, 65504]]) {
      close(irradianceOverPi(n, 17, () => color), color, 1e-8);
    }
  }
});

test('linear directional radiance has the analytic cosine-weighted mean, including inverse yaw', () => {
  close(lookupDirection(axis, Math.PI / 2), [1, 0, 0]);
  close(lookupDirection(axis, -Math.PI / 2), [-1, 0, 0]);
  close(lookupDirection([0, 1, 0], 0.7), [0, 1, 0]);
  for (const n of [axis, edge, corner, [0, 1, 0], lookupDirection(axis, 0.7)]) {
    const result = irradianceOverPi(n, 32, (_face, _x, _y, d) => d.map(v => 1 + v));
    close(result, n.map(v => 1 + 2 * v / 3), 0.001);
  }
});

test('a bright texel on the +X and +Z seam contributes from both faces and never from behind', () => {
  const patch = (face, x, y) => y === 7 && ((face === 0 && x === 0) || (face === 4 && x === 15))
    ? [64, 0, 0] : [0, 0, 0];
  const sample = n => irradianceOverPi(n, 16, patch);
  const right = sample([1, 0, 0]);
  assert.ok(right[0] > 0);
  close(sample([0, 0, 1]), right);
  close(sample(edge), right.map(v => v * Math.SQRT2), 0.001);
  close(sample(axis), [0, 0, 0]);
});

test('diffuse response applies base, metallic, Fresnel, AO and intensity once', () => {
  close(diffuseLighting(white, white), [0.96, 0.96, 0.96]);
  close(diffuseLighting([4, 2, 1], [1, 0.5, 0.25], { intensity: 2, ao: 0.25 }), [1.92, 0.48, 0.12]);
  close(diffuseLighting(white, [1, 0.5, 0], { metallic: 0.5 }), [0.24, 0.1825, 0]);
  for (const options of [{ metallic: 1 }, { intensity: 0 }, { ao: 0 }, { nv: 0 }, { nv: -1 }]) {
    close(diffuseLighting(white, white, options), [0, 0, 0]);
  }
});

test('coat transmission agrees with integrating the direct-light coat over a uniform hemisphere', () => {
  for (const nv of [0.2, 0.5, 1]) {
    let mean = 0;
    for (let i = 0; i < 4096; i++) {
      const nl = (i + 0.5) / 4096;
      mean += 2 * nl * transmission(nv, nl) / 4096;
    }
    for (const coverage of [0, 0.25, 1]) {
      const expected = 0.96 * (1 - (1 - nv) ** 5) * (1 - coverage + coverage * mean);
      close(diffuseLighting(white, white, { nv, coverage }), white.map(() => expected), 1e-7);
    }
  }
});

test('the device ledger fits a full and reduced pair but rejects two full diffuse sets', async () => {
  const ledger = new EnvironmentMemory();
  const device = { queue: { onSubmittedWorkDone: () => Promise.resolve() } };
  const begin = () => ledger.begin(device, new globalThis.AbortController().signal);
  const cube = size => size ** 2 * 6 * 8;
  const bytes = size => cube(size) + cube(32);
  const create = () => ({ destroy() {} });
  const first = begin(), second = begin();
  first.build.allocate(bytes(512), 'resident', create);
  first.finish();
  assert.equal(cube(32), 49152);
  assert.equal(2 * bytes(512) - environmentLimits.steadyBytes, 98304);
  assert.throws(() => second.build.allocate(bytes(512), 'resident', create), /resident budget/);
  second.build.allocate(bytes(256), 'resident', create);
  second.build.allocate(2048 * 1024 * 8 + 6 * 32 ** 2 * 32, 'temporary', create);
  second.finish();
  assert.equal(ledger.usage.residentBytes, bytes(512) + bytes(256));
  assert.ok(ledger.usage.peakBytes < environmentLimits.peakBytes);
  first.release();
  second.release();
  await Promise.resolve();
  assert.equal(ledger.usage.allocatedBytes, 0);
});
