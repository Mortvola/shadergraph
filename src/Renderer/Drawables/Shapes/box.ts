import { GeometryBuilder, type GeometryData } from '../Geometry';

// Full outer dimensions in local X, Y and Z, centered on the origin.
export interface BoxDefinition {
  width: number;
  height: number;
  depth: number;
  bevelRadius: number;
  bevelSegments: number;
}

export const defaultBoxDefinition: Readonly<BoxDefinition> = Object.freeze({
  width: 1,
  height: 1,
  depth: 1,
  bevelRadius: 0,
  bevelSegments: 3,
});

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

function halfExtent(size: number) {
  const half = Math.fround(size / 2);
  if (!Number.isFinite(size) || !Number.isFinite(half) || half <= 0) {
    throw new RangeError('Expected positive finite box dimensions');
  }
  return half;
}

export function box(definition: Readonly<BoxDefinition>): GeometryData;
export function box(width?: number, height?: number, depth?: number): GeometryData;
export function box(
  input: number | Readonly<BoxDefinition> = defaultBoxDefinition.width,
  height = defaultBoxDefinition.height,
  depth = defaultBoxDefinition.depth,
) {
  const definition = typeof input === 'number' ? { ...defaultBoxDefinition, width: input, height, depth } : input;
  const half = [halfExtent(definition.width), halfExtent(definition.height), halfExtent(definition.depth)];
  if (definition.bevelRadius !== 0) throw new RangeError('Only flat boxes are supported');
  if (!Number.isSafeInteger(definition.bevelSegments) || definition.bevelSegments < 1) {
    throw new RangeError('Expected a positive integer bevel segment count');
  }
  // Flat faces need no subdivisions, regardless of the selected bevel detail.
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
