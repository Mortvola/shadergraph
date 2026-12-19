import { mat4, vec4 } from 'wgpu-matrix';

// Local +Z is the front of the unit cube insert. Clip in homogeneous space,
// including the near plane, before dividing any corner by w.
function clippedBounds(vp, model) {
  const m = mat4.multiply(vp, model);
  let polygon = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
    vec4.transformMat4([x / 2, y / 2, 0.5, 1], m));
  for (const plane of [[0, 0, 1, 0], [0, 0, -1, 1], [1, 0, 0, 1], [-1, 0, 0, 1], [0, 1, 0, 1], [0, -1, 0, 1]]) {
    const next = [];
    let a = polygon.at(-1);
    for (const b of polygon) {
      const da = vec4.dot(a, plane), db = vec4.dot(b, plane);
      if ((da < 0) !== (db < 0)) next.push(vec4.lerp(a, b, da / (da - db)));
      if (db >= 0) next.push(b);
      a = b;
    }
    if (next.length < 3) return;
    polygon = next;
  }
  const xs = polygon.map(p => p[0] / p[3]), ys = polygon.map(p => p[1] / p[3]);
  const l = Math.min(...xs), b = Math.min(...ys), r = Math.max(...xs), t = Math.max(...ys);
  if (r - l > 1e-6 && t - b > 1e-6) return { l, b, r, t };
}

export function reflection(plane) {
  const matrix = mat4.identity();
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 3; row++) matrix[4 * column + row] -= 2 * plane[row] * plane[column];
  }
  return matrix;
}

export function mirrorView(source, model, bias = 0.001) {
  if (!mat4.determinant(model)) return;
  const plane = vec4.transformMat4([0, 0, 1, -0.5], mat4.transpose(mat4.inverse(model)));
  const length = Math.hypot(plane[0], plane[1], plane[2]);
  for (let i = 0; i < 4; i++) plane[i] /= length;
  const pose = source.cameraToWorld;
  if (!(vec4.dot(plane, [pose[12], pose[13], pose[14], 1]) > bias)) return;
  if (source.lens.mode === 'Orthographic' && vec4.dot(plane, pose.subarray(8, 12)) <= 1e-6) return;
  const bounds = clippedBounds(source.viewProjection, model);
  if (!bounds) return;
  const { l, b, r, t } = bounds;
  // Restore right-handed winding. The composite reads the crop from right to left.
  const cameraToWorld = mat4.scale(mat4.multiply(reflection(plane), pose), [-1, 1, 1]);
  const crop = mat4.scaling([2 / (r - l), 2 / (t - b), 1]);
  crop[12] = (r + l) / (r - l);
  crop[13] = -(t + b) / (t - b);
  const projection = mat4.multiply(crop, source.lens.matrix);
  // WebGPU near is z=0. Replace row two with a scaled eye-space plane,
  // keeping the most distant retained corner of the cropped far plane at z=w.
  const clip = plane.slice();
  clip[3] -= bias;
  const eye = vec4.transformMat4(clip, mat4.transpose(cameraToWorld));
  const inverse = mat4.inverse(projection);
  let scale = 0;
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    scale = Math.max(scale, vec4.dot(eye, vec4.transformMat4([x, y, 1, 1], inverse)));
  }
  if (!(scale > 1e-7)) return;
  for (let i = 0; i < 4; i++) projection[4 * i + 2] = eye[i] / scale;
  if (!projection.every(Number.isFinite)) return;
  return { plane, bounds, cameraToWorld, projection };
}
