import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';

// Study dimensions in millimetres. Only the floor and underside come from R5.0.
// Each station is [height, outward offset, radius] in the leg's local plane.
export const stations = Object.freeze([
  [0, 14, 21], [12, 14, 26], [45, -3, 14], [110, -18, 11],
  [213, -4, 15], [323, 26, 35], [370, 16, 29], [416.48, 0, 27],
].map(Object.freeze));
export const methods = ['Taper', 'Bend', 'Twist', 'Loft'];
export const sides = 24;
export const steps = 6;
export const height = stations.at(-1)[0];

// Monotone cubic interpolation. The weighted harmonic slope vanishes at
// reversals, so a station at the ankle or knee remains an extremum.
function curve(profile, key) {
  const spans = profile.slice(1).map((p, i) => p[0] - profile[i][0]);
  const slopes = spans.map((h, i) => (profile[i + 1][key] - profile[i][key]) / h);
  const derivatives = profile.map((_, i) => {
    if (!i) return slopes[0];
    if (i === spans.length) return slopes.at(-1);
    const a = slopes[i - 1], b = slopes[i];
    if (a * b <= 0) return 0;
    const u = 2 * spans[i] + spans[i - 1], v = spans[i] + 2 * spans[i - 1];
    return (u + v) / (u / a + v / b);
  });
  return (i, t) => {
    if (t === 1) return [profile[i + 1][key], derivatives[i + 1]];
    const h = spans[i], a = derivatives[i], b = derivatives[i + 1];
    const c = 3 * slopes[i] - 2 * a - b, d = a + b - 2 * slopes[i];
    return [profile[i][key] + h * t * (a + t * (c + t * d)), a + t * (2 * c + 3 * d * t)];
  };
}

export function sampleLeg(method, profile = stations) {
  if (!methods.includes(method) || !Array.isArray(profile) || profile.length < 2 || profile.length > 32
    || profile[0]?.[0] !== 0 || profile.at(-1)?.[0] !== height) throw new RangeError('Invalid leg span or method');
  for (const [i, p] of profile.entries()) {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite) || Math.abs(p[1]) > 60
      || !(p[2] >= 5 && p[2] <= 50) || (i && !(p[0] - profile[i - 1][0] >= 1))) {
      throw new RangeError('Invalid leg station ' + (i + 1));
    }
  }
  const offset = curve(profile, 1), radius = curve(profile, 2);
  const linear = (key, y) => {
    const slope = (profile.at(-1)[key] - profile[0][key]) / height;
    return [profile[0][key] + y * slope, slope];
  };
  // Start with a straight taper through the two attachment centres. Bend
  // changes the spine, twist rotates the bent spine, loft varies each radius.
  const spin = method === 'Twist' ? Math.PI / (2 * height) : 0;
  return Array.from({ length: (profile.length - 1) * steps + 1 }, (_, j) => {
    const i = Math.min(Math.floor(j / steps), profile.length - 2);
    const t = j / steps - i;
    const y = (1 - t) * profile[i][0] + t * profile[i + 1][0];
    const [x, dx] = method === 'Taper' ? linear(1, y) : offset(i, t);
    const [r, dr] = method === 'Loft' ? radius(i, t) : linear(2, y);
    const c = Math.cos(spin * y), s = Math.sin(spin * y);
    return { y, x: x * c, z: x * s, r, dx: dx * c - x * spin * s, dz: dx * s + x * spin * c, dr, angle: spin * y };
  });
}

export function buildLeg(method, profile = stations) {
  const rings = sampleLeg(method, profile);
  const stride = sides + 1;
  const builder = new GeometryBuilder(rings.length * stride + 2 * stride, rings.length * sides * 6);
  function vertex(row, k, cap = 0) {
    const theta = row.angle + 2 * Math.PI * (k % sides) / sides;
    const c = Math.cos(theta), s = Math.sin(theta);
    // The twist derivative within the ring is tangential and cancels.
    const normal = cap ? [0, cap, 0] : [c, -row.dx * c - row.dz * s - row.dr, s];
    return builder.addVertex((row.x + row.r * c) / 1000, row.y / 1000, (row.z + row.r * s) / 1000,
      normal, cap ? [0.5 + c / 2, 0.5 + s / 2] : [k / sides, row.y / height]);
  }
  rings.forEach((row, j) => {
    for (let k = 0; k <= sides; k++) {
      const b = vertex(row, k);
      if (j && k) builder.addFace([b - stride - 1, b - 1, b, b - stride]);
    }
  });
  for (const sign of [-1, 1]) {
    const row = sign < 0 ? rings[0] : rings.at(-1);
    const center = builder.addVertex(row.x / 1000, row.y / 1000, row.z / 1000, [0, sign, 0], [0.5, 0.5]);
    for (let k = 0; k < sides; k++) vertex(row, k, sign);
    for (let k = 0; k < sides; k++) {
      const a = center + 1 + k, b = center + 1 + (k + 1) % sides;
      builder.addFace(sign < 0 ? [center, a, b] : [center, b, a]);
    }
  }
  return builder.finish();
}
