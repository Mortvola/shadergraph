// R2.4 double-precision references. Inputs are linear RGB and unit directions.
import { alpha, fresnel, integrate } from './coat-energy.mjs';
import { lookupDirection, weightedHemisphere } from './diffuse-reference.mjs';

export function mipSizes(size) {
  const levels = [];
  for (; size >= 1; size = Math.floor(size / 2)) levels.push(size);
  return levels;
}

export function specularLod(size, roughness) {
  return roughness * (mipSizes(size).length - 1);
}

export function reflection(normal, view, yaw = 0) {
  const nv = normal.reduce((sum, n, i) => sum + n * view[i], 0);
  return lookupDirection(normal.map((n, i) => 2 * nv * n - view[i]), yaw);
}

// Integrate all source texels for a filtered level. Level zero is a direct copy.
// With V=N=R the GGX half-vector density becomes D(H)/4 in light space.
// Common factors cancel when normalizing by the sum of the weights.
export function prefiltered(direction, roughness, size, read) {
  const a2 = alpha(roughness) ** 2;
  return weightedHemisphere(direction, size, read, cosine =>
    cosine / ((1 - cosine) + a2 * (1 + cosine)) ** 2);
}

// Schlick is affine in F0. Integrate its endpoints with the R1 quadrature
// independently of the GPU sample sequence and texture encoding.
export function brdf(nv, roughness, steps = 256) {
  const a = alpha(roughness);
  const b = integrate(nv, a, 0, steps).plain;
  return [integrate(nv, a, 1, steps).plain - b, b];
}

const reflectance = ([a, b], f0) => Math.min(1, Math.max(0, a * f0 + b));

// Supply separate filtered radiances and BRDF pairs at the base and coat
// roughnesses. The zero-coverage path deliberately needs no coat samples.
export function indirectLighting({ base, diffuse, specular, lut, nv = 1, metallic = 0,
  ao = 1, coverage = 0, coat, coatLut, intensity = 1 }) {
  if (nv <= 0 || !intensity) return [0, 0, 0];
  const sc = coverage ? reflectance(coatLut, 0.04) : 0;
  const transmission = Math.min((32 / 35) * (1 - fresnel(nv)), 1 - sc);
  return base.map((color, i) => {
    const f0 = 0.04 * (1 - metallic) + color * metallic;
    const s = reflectance(lut, f0);
    const d = (1 - Math.max(s, fresnel(nv, f0))) * color * (1 - metallic) * ao;
    const substrate = diffuse[i] * d + specular[i] * s;
    const covered = coverage ? transmission * substrate + coat[i] * sc : 0;
    return intensity * ((1 - coverage) * substrate + coverage * covered);
  });
}
