import { vec4, type Vec4, type Vec4d } from 'wgpu-matrix';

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

export function projectSegment(from: Vec4 | Vec4d, to: Vec4 | Vec4d): string {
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

  // Interpolate in double precision without allocating two vectors per edge.
  const point = (t: number) => {
    const w = (1 - t) * from[3] + t * to[3];
    if (w <= 0) return;
    const x = (1 - t) * from[0] + t * to[0];
    const y = (1 - t) * from[1] + t * to[1];
    return `${((1 + x / w) * 50).toFixed(3)} ${((1 - y / w) * 50).toFixed(3)}`;
  };
  const first = point(start);
  const last = point(end);
  return first && last ? `M${first}L${last}` : '';
}
