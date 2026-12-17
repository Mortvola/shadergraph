import { GeometryBuilder } from '../Geometry';

// One UV square per face. The two tangent axes preserve the original Cube orientation.
const faces = [
  { normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  { normal: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
  { normal: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] },
  { normal: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  { normal: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
  { normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
];
const corners = [[0, 0], [0, 1], [1, 1], [1, 0]];

export function box(width = 2, height = 2, depth = 2) {
  const half = [width / 2, height / 2, depth / 2];
  if (!half.every(value => Math.fround(value) > 0 && Number.isFinite(Math.fround(value)))) {
    throw new RangeError('Expected positive finite box dimensions');
  }
  const mesh = new GeometryBuilder(24, 36);
  const face = [0, 0, 0, 0];
  const position = [0, 0, 0];
  for (const { normal, right, up } of faces) {
    for (let i = 0; i < corners.length; i++) {
      const uv = corners[i];
      for (let axis = 0; axis < 3; axis++) {
        position[axis] = half[axis] * (normal[axis] + (2 * uv[0] - 1) * right[axis] + (1 - 2 * uv[1]) * up[axis]);
      }
      face[i] = mesh.addVertex(position[0], position[1], position[2], normal, uv);
    }
    mesh.addFace(face);
  }
  return mesh.finish();
}
