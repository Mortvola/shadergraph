// Double-precision reference for R2.3 GPU readbacks. Integrate all source
// texels directly, independently of the proposed GPU reduction into bins.
import { fresnel } from './coat-energy.mjs';

export function lookupDirection([x, y, z], yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c * x - s * z, y, s * x + c * z];
}

const area = (x, y) => Math.atan2(x * y, Math.sqrt(1 + x * x + y * y));

// read(face, column, row, direction) returns linear RGB. The normal is unit length.
export function irradianceOverPi(normal, size, read) {
  return weightedHemisphere(normal, size, read, cosine => cosine);
}

export function weightedHemisphere(normal, size, read, kernel) {
  const sum = [0, 0, 0];
  let weight = 0;
  for (let row = 0; row < size; row++) {
    const y0 = 2 * row / size - 1, y1 = y0 + 2 / size;
    const y = (y0 + y1) / 2;
    for (let col = 0; col < size; col++) {
      const x0 = 2 * col / size - 1, x1 = x0 + 2 / size;
      const x = (x0 + x1) / 2;
      const omega = area(x1, y1) - area(x0, y1) - area(x1, y0) + area(x0, y0);
      const length = Math.hypot(x, y, 1);
      const faces = [[1, -y, -x], [-1, -y, x], [x, 1, y], [x, -1, -y], [x, -y, 1], [-x, -y, -1]];
      for (const [face, vector] of faces.entries()) {
        const d = vector.map(v => v / length);
        const cosine = normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2];
        if (cosine <= 0) continue;
        const rgb = read(face, col, row, d);
        const w = omega * kernel(cosine);
        weight += w;
        for (let i = 0; i < 3; i++) sum[i] += rgb[i] * w;
      }
    }
  }
  return sum.map(v => v / weight);
}

// Evaluate only the indirect term, before the display transform.
export function diffuseLighting(light, base, { nv = 1, metallic = 0, ao = 1, coverage = 0, intensity = 1 } = {}) {
  if (nv <= 0) return [0, 0, 0];
  const transmission = (32 / 35) * (1 - fresnel(nv));
  const coat = 1 - coverage + coverage * transmission;
  return base.map((color, i) => {
    const f0 = 0.04 * (1 - metallic) + color * metallic;
    return light[i] * color * (1 - metallic) * (1 - fresnel(nv, f0)) * coat * ao * intensity;
  });
}

export function display([r, g, b]) {
  return [0.822462 * r + 0.177538 * g, 0.033194 * r + 0.966806 * g,
    0.017083 * r + 0.072397 * g + 0.910520 * b].map(v =>
    v <= 0.0031308 ? 12.92 * v : 1.055 * Math.min(v, 1) ** (1 / 2.4) - 0.055);
}
