import assert from 'node:assert/strict';
import test from 'node:test';
import { cubeBudget, environmentLimits, radianceBytes } from '../../src/Environment/EnvironmentMemory.ts';
import { alpha, integrate } from './coat-energy.mjs';
import { brdf, indirectLighting, mipSizes, prefiltered, reflection, specularLod } from './specular-reference.mjs';

const white = [1, 1, 1], black = [0, 0, 0];
function close(actual, expected, tolerance = 1e-10) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= tolerance,
    'expected ' + expected[i] + ', got ' + value));
}

test('fractional mip selection uses perceptual roughness for the actual face size', () => {
  assert.deepEqual(mipSizes(17), [17, 8, 4, 2, 1]);
  assert.equal(specularLod(1, 1), 0);
  assert.equal(specularLod(512, 0), 0);
  assert.equal(specularLod(512, 0.5), 4.5);
  assert.equal(specularLod(256, 1), 8);
});

test('full and reduced chains share one table within the device budget', () => {
  const set = size => 48 * (32 ** 2 + mipSizes(size).reduce((sum, n) => sum + n * n, 0));
  const table = 256 ** 2 * 4;
  assert.equal(cubeBudget + table, environmentLimits.steadyBytes);
  for (const size of [1, 17, 65, 256, 511, 512]) {
    assert.equal(radianceBytes(size) + 49152, set(size));
  }
  assert.equal(set(512), 16826352);
  assert.equal(set(256), 4243440);
  assert.ok(set(512) + set(256) + table <= environmentLimits.steadyBytes);
  assert.ok(2 * set(512) + table > environmentLimits.steadyBytes);
  const replacing = 2 * set(512) + table + 2048 * 1024 * 8 + 6 * 32 ** 2 * 32;
  assert.equal(environmentLimits.peakBytes - replacing, 16220192);
});

test('reflection uses the outgoing view direction and inverse environment yaw', () => {
  const n = [0, 0, -1];
  close(reflection(n, n, Math.PI / 2), [1, 0, 0]);
  close(reflection(n, [0.6, 0, -0.8]), [-0.6, 0, -0.8]);
  close(reflection([Math.SQRT1_2, 0, Math.SQRT1_2], [0, 0, 1]), [1, 0, 0]);
});

test('normalized GGX preserves HDR and broadens towards the cosine mean', () => {
  const direction = white.map(() => 1 / Math.sqrt(3));
  const hdr = [0, 4, 65504];
  const field = (_face, _x, _y, d) => d.map(x => x + 1);
  let previous = 2;
  for (const roughness of [0.25, 0.5, 0.75, 1]) {
    close(prefiltered(direction, roughness, 17, () => hdr), hdr, 1e-8);
    const value = prefiltered(direction, roughness, 32, field);
    assert.ok(value[0] < previous);
    previous = value[0];
    close(value, value.map(() => previous));
  }
  close([previous], [1 + 2 / (3 * Math.sqrt(3))], 0.001);
});

test('split sum reproduces the analytic rough normal limit and R1 Smith integration', () => {
  const [a, b] = brdf(1, 1);
  close([a + b], [1 - Math.log(2)], 1e-5);
  for (const nv of [1, 0.5, 0.02, 1 / 512]) {
    const [scale, bias] = brdf(nv, 0.35);
    close([0.04 * scale + bias], [integrate(nv, alpha(0.35), 0.04, 256).plain]);
  }
});

test('AO affects only diffuse, coat has its own lookup and HDR is scaled once', () => {
  const input = { diffuse: white, specular: [3, 2, 1], base: white, lut: [1, 0], ao: 0, intensity: 2 };
  close(indirectLighting(input), [0.24, 0.16, 0.08]);
  close(indirectLighting({ ...input, metallic: 1 }), [6, 4, 2]);
  close(indirectLighting({ ...input, nv: 0 }), black);
  close(indirectLighting({ ...input, intensity: 0 }), black);
  const coated = { ...input, coat: [0, 0, 4], coatLut: [0.5, 0], coverage: 0.5 };
  const weight = 0.5 + 0.5 * 32 / 35 * 0.96;
  close(indirectLighting(coated), [0.24 * weight, 0.16 * weight, 0.08 * weight + 0.08]);
  close(indirectLighting({ ...coated, diffuse: black, ao: 1, specular: black, coat: black }), black);
});

test('unit radiance bounds base and coated energy through grazing angles', () => {
  for (const nv of [1, 0.5, 0.2, 0.02, 1 / 512]) {
    const pairs = [0, 0.35, 0.7, 1].map(r => brdf(nv, r));
    for (const lut of pairs) for (const coatLut of pairs) {
      assert.ok(lut.every(v => v >= 0) && lut[0] + lut[1] <= 1.001);
      for (const metallic of [0, 0.5, 1]) for (const coverage of [0, 0.5, 1]) {
        const rgb = indirectLighting({ base: [1, 0.5, 0], diffuse: white, specular: white,
          coat: white, nv, lut, coatLut, metallic, coverage });
        assert.ok(rgb.every(v => v >= 0 && v <= 1 + 1e-12));
      }
    }
  }
});
