import { vec4, type Vec4 } from 'wgpu-matrix';

// Clip coordinates from the submitted view map to a top-left, 0–100 overlay.
// Handles can reserve a margin at the edges without shrinking the depth range.
export function projectPoint([x, y, z, w]: Vec4, limit = 1, out?: { x: number; y: number }) {
  if (Number.isFinite(w) && w > 0 && z >= 0 && z <= w && Math.abs(x) <= w * limit && Math.abs(y) <= w * limit) {
    const point = out ?? { x: 0, y: 0 };
    point.x = (1 + x / w) * 50;
    point.y = (1 - y / w) * 50;
    return point;
  }
}

const clipPlanes = [
  [1, 0, 0, 1], [-1, 0, 0, 1],
  [0, 1, 0, 1], [0, -1, 0, 1],
  [0, 0, 1, 0], [0, 0, -1, 1],
];

export function projectSegment(from: Vec4, to: Vec4): string {
  if (!from.every(Number.isFinite) || !to.every(Number.isFinite)) return '';

  // Clip in homogeneous coordinates before dividing by w so the guide
  // stays continuous when the camera crosses the guide or its near plane.
  let start = 0;
  let end = 1;
  for (const plane of clipPlanes) {
    const a = vec4.dot(plane, from);
    const b = vec4.dot(plane, to);
    if (a < 0 && b < 0) return '';
    if (a < 0) start = Math.max(start, a / (a - b));
    if (b < 0) end = Math.min(end, a / (a - b));
    if (start > end) return '';
  }

  const first = vec4.lerp(from, to, start);
  const last = vec4.lerp(from, to, end);
  if (first[3] <= 0 || last[3] <= 0) return '';
  const point = ([x, y, , w]: Vec4) => `${((1 + x / w) * 50).toFixed(3)} ${((1 - y / w) * 50).toFixed(3)}`;
  return `M${point(first)}L${point(last)}`;
}
