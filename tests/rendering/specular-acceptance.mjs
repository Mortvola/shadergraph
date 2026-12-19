import { check } from '../inspector/input.mjs';
import { brdf, indirectLighting } from './specular-reference.mjs';

// Compare with the independently integrated BRDF at the *stored* material
// values. Only the display transform is bypassed by the linear test bundle.
export async function verifyCombined(pixel, binding, illuminate) {
  const white = [1, 1, 1];
  const report = { samples: 0, maximumEnergy: 0, maximumError: 0, maximumHdrError: 0 };
  const pairs = new Map();
  function lookup(nv, r) {
    const key = nv + '/' + r;
    if (!pairs.has(key)) pairs.set(key, brdf(nv, r));
    return pairs.get(key);
  }
  async function compare(light, options) {
    const { x, coverage, roughness, coatRoughness, metal, base = white, decal = [0, 0, 0, 0] } = options;
    const nv = 4 / Math.hypot(x, 4);
    const stored = value => coverage ? Math.round(value * 1023) / 1023 : value;
    const expected = indirectLighting({
      base: base.map((v, i) => v + (decal[i] - v) * decal[3]), metallic: stored(metal), nv,
      diffuse: light, specular: light, coat: light, coverage: coverage / 255,
      lut: lookup(nv, stored(roughness)), coatLut: lookup(nv, Math.round(coatRoughness * 255) / 255),
    });
    const actual = await pixel(binding, options);
    const label = JSON.stringify({ options, light, expected, actual });
    check(actual.every(v => Number.isFinite(v) && v >= 0), 'Invalid radiance ' + label);
    const error = Math.max(...actual.map((v, i) => Math.abs(v - expected[i])));
    const peak = Math.max(...light);
    check(error <= 0.02 * peak, 'Combined lighting error ' + label);
    if (peak <= 1) {
      report.maximumError = Math.max(report.maximumError, error);
      report.maximumEnergy = Math.max(report.maximumEnergy, ...actual);
      check(report.maximumEnergy <= 1.005, 'White furnace energy gain ' + label);
    } else {
      report.maximumHdrError = Math.max(report.maximumHdrError, error);
      check(actual[0] > 1, 'Clipped HDR ' + label);
    }
    report.samples++;
  }

  illuminate(white);
  for (const x of [0, 4, 12, 40, 200, 2048]) {
    for (const metal of [0, 0.5, 1]) {
      for (const roughness of [0, 0.5, 1]) {
        for (const coverage of [0, 128, 255]) {
          for (const coatRoughness of coverage ? [0, 0.5, 1] : [0]) {
            await compare(white, { x, metal, roughness, coverage, coatRoughness });
          }
        }
      }
    }
  }

  for (const coverage of [0, 128, 255]) {
    const options = { x: 4, metal: 0.5, roughness: 0.25, coverage, coatRoughness: 0.8 };
    await compare(white, { ...options, base: [0.125, 1, 0.5], decal: [1, 0.25, 0, 0.75] });
    // Avoid an aligned mirror peak whose half-float spacing exceeds the indirect signal.
    const material = { coverage, metal: 0.5, coatRoughness: 0.5 };
    const indirect = await pixel(binding, material);
    for (const occluded of [false, true]) for (const spotOccluded of [false, true]) {
      const lights = { lights: 2, ...material, occluded, spotOccluded };
      const direct = await pixel(undefined, lights);
      // Red directional and blue spot each cast shadows. Green stays unshadowed.
      check((direct[0] > 0) === !occluded && direct[1] > 0 && (direct[2] > 0) === !spotOccluded,
        'Invalid shadow control ' + JSON.stringify({ lights, direct }));
      const result = await pixel(binding, lights);
      check(result.every((v, i) => Math.abs(v - direct[i] - indirect[i]) < 0.003),
        'Shadows changed indirect lighting ' + JSON.stringify({ lights, result, direct, indirect }));
    }
  }
  for (const light of [[0, 0, 0], [8, 0.25, 2]]) {
    illuminate(light);
    for (const coverage of [0, 128, 255]) for (const metal of [0, 0.5, 1]) {
      await compare(light, { x: 0, metal, roughness: 0.5, coverage, coatRoughness: 0.25 });
    }
  }
  return report;
}
