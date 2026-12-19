// Unit radiance from the entire upper hemisphere. Use the Smith lambda form
// independently of the shader's combined visibility denominator.
export const fresnel = (cos, f0 = 0.04) => f0 + (1 - f0) * (1 - cos) ** 5;
export const alpha = roughness => Math.max(0.0025, roughness ** 2);
export const transmission = (v, l) => (1 - fresnel(v)) * (1 - fresnel(l));

export function masking(v, l, a) {
  const lambda = c => (Math.sqrt(1 + a * a * (1 / (c * c) - 1)) - 1) / 2;
  return 1 / (1 + lambda(v) + lambda(l));
}

// Integrate diffuse by cosine-weighted incoming direction and specular by
// GGX-distributed half vector. The latter resolves even the mirror peak.
// Return the ordinary and twice-transmitted terms separately.
export function integrate(v, a, f0, steps) {
  let plain = 0, covered = 0;
  const vx = Math.sqrt(1 - v * v);
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * Math.PI / (2 * steps);
    const weight = Math.sin(2 * t) * Math.PI / (2 * steps * steps);
    const z = a ? 1 / Math.hypot(1, a * Math.tan(t)) : Math.cos(t);
    const x = Math.sqrt(1 - z * z);
    for (let j = 0; j < steps; j++) {
      const dot = v * z + vx * x * Math.cos((j + 0.5) * Math.PI / steps);
      const l = a ? 2 * dot * z - v : z;
      if (l <= 0) continue;
      const value = a
        ? fresnel(dot, f0) * masking(v, l, a) * dot / (v * z)
        : 1 - fresnel(Math.sqrt((1 + dot) / 2));
      plain += weight * value;
      covered += weight * value * transmission(v, l);
    }
  }
  return { plain, covered };
}

export function coatEnergy(steps = 192) {
  const rows = [];
  for (const v of [1, 0.5, 0.3, 0.2, 0.1, 0.02]) {
    const diffuse = integrate(v, 0, 0.04, steps);
    const finishes = [0, 0.35, 1].map(r => integrate(v, alpha(r), 0.04, steps));
    for (const metallic of [false, true]) {
      for (const [i, roughness] of [0, 0.35, 1].entries()) {
        const spec = metallic ? integrate(v, alpha(roughness), 1, steps) : finishes[i];
        const plain = spec.plain + (metallic ? 0 : diffuse.plain);
        const base = spec.covered + (metallic ? 0 : diffuse.covered);
        const coated = Math.max(...finishes.map(coat => base + coat.plain));
        // Scaling white to 80% changes only the diffuse term for dielectrics.
        const gray = metallic ? {} : { coatedGray: coated - 0.2 * diffuse.covered };
        rows.push({ v, metallic, roughness, plain, coated, ...gray });
      }
    }
  }
  return rows;
}
