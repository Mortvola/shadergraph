import { check } from '../inspector/input.mjs';

// Numeric prototype only. Exercise both hemispheres, poles and fold seams
// using the actual half-float precision of the existing normal attachment.
export function checkLayout() {
  const fold = (x, y) => (x < 0 ? -1 : 1) * (1 - Math.abs(y));
  let maxDegrees = 0, maxScalarError = 0, samples = 0;
  for (let i = 0; i <= 180; i++) {
    const theta = Math.PI * i / 180;
    for (let j = 0; j < 360; j++) {
      const phi = Math.PI * j / 180;
      const x = Math.sin(theta) * Math.cos(phi);
      const y = Math.sin(theta) * Math.sin(phi);
      const z = Math.cos(theta);
      const scale = Math.abs(x) + Math.abs(y) + Math.abs(z);
      let u = x / scale, v = y / scale;
      if (z < 0) [u, v] = [fold(u, v), fold(v, u)];
      u = Math.f16round(u);
      v = Math.f16round(v);
      const w = 1 - Math.abs(u) - Math.abs(v);
      if (w < 0) [u, v] = [fold(u, v), fold(v, u)];
      const dot = (x * u + y * v + z * w) / Math.hypot(u, v, w);
      maxDegrees = Math.max(maxDegrees, Math.acos(Math.min(1, dot)) * 180 / Math.PI);
      samples++;
    }
  }
  const pbr = tag => Math.abs(tag) >= 4 || tag <= -1;
  check([4, -4, 8192, -8192].every(pbr), 'Coated surface misclassified');
  check(![0, -0, 1].some(pbr), 'Legacy or clear pixel classified as PBR');
  for (let i = 0; i <= 10000; i++) {
    const value = i / 10000;
    const tag = Math.f16round(-1 - value);
    check(pbr(tag), 'Lost PBR tag');
    maxScalarError = Math.max(maxScalarError, Math.abs(-tag - 1 - value), Math.abs(Math.f16round(value) - value));
  }
  check(maxDegrees < 0.15 && maxScalarError < 0.0005, 'Surface packing precision');
  return { samples, maxDegrees, maxScalarError };
}
