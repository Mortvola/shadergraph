// Double-precision reference independent of the symmetric-lens shortcut in R2.5.
// Unproject two points within WebGPU's [0,1] depth range to handle both lens types.
import { mat4d, vec4d } from 'wgpu-matrix';
import { display, lookupDirection } from './diffuse-reference.mjs';

export function backgroundDirection(u, v, projection, cameraToWorld, yaw = 0) {
  const inverse = mat4d.inverse(projection);
  function point(depth) {
    const p = vec4d.transformMat4([2 * u - 1, 1 - 2 * v, depth, 1], inverse);
    return [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
  }
  const near = point(0);
  const ray = point(0.5).map((value, i) => value - near[i]);
  const [x, y, z] = vec4d.transformMat4([...ray, 0], cameraToWorld);
  const length = Math.hypot(x, y, z);
  return lookupDirection([x / length, y / length, z / length], yaw);
}

// A missing result means preserve the existing background, distinct from opaque black.
export function backgroundColor({ mode, intensity, sample }, direction) {
  if (mode !== 'Environment' || !sample) return null;
  const linear = sample(direction, 0).map(value => value * intensity);
  return [...display(linear), 1];
}
