import { GeometryBuilder, type GeometryData } from '../Geometry';

// Full outer dimensions in local X, Y and Z, centered on the origin.
export interface BoxDefinition {
  width: number;
  height: number;
  depth: number;
  bevelRadius: number;
  bevelSegments: number;
}

export const maxBoxBevelSegments = 64;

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
  // Keep authored precision until emission so decimal dimensions collapse exactly.
  return size / 2;
}

// Resolve after inheritance. Keep the authored radius available for later resizes.
export function resolveBoxDefinition(definition: Readonly<BoxDefinition>) {
  const half = [halfExtent(definition.width), halfExtent(definition.height), halfExtent(definition.depth)];
  const { bevelRadius: radius, bevelSegments: segments } = definition;
  if (!Number.isInteger(segments) || segments < 1 || segments > maxBoxBevelSegments) {
    throw new RangeError(`Expected 1 to ${maxBoxBevelSegments} bevel segments`);
  }
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Expected a nonnegative bevel radius');
  const maxBevelRadius = Math.min(...half);
  const bevelRadius = Math.min(radius, maxBevelRadius);
  if (bevelRadius > 0) {
    for (const extent of half) {
      const inset = extent - bevelRadius;
      // An intentional zero removes a patch. A positive interval must survive
      // storage both in local coordinates and around the center of the UV square.
      const span = inset / extent;
      if (inset > 0 && (!Math.fround(inset) || Math.fround((1 - span) / 2) === Math.fround((1 + span) / 2))) {
        throw new RangeError('Flat region is too narrow for float32 precision. Reduce the radius or use the maximum.');
      }
      // Leave a safety margin for rounding curved positions. A linear step maps
      // to step / (2 * extent) in UVs. Include the float32 subnormal spacing.
      const minStep = 2 * Math.max(extent * 2 ** -23, 2 ** -149);
      if (bevelRadius / segments < minStep) {
        throw new RangeError('Bevel exceeds float32 precision. Increase the radius or use fewer segments.');
      }
    }
  }
  return { half, bevelRadius, maxBevelRadius, bevelSegments: segments };
}

export function box(definition: Readonly<BoxDefinition>): GeometryData;
export function box(width?: number, height?: number, depth?: number): GeometryData;
export function box(
  input: number | Readonly<BoxDefinition> = defaultBoxDefinition.width,
  height = defaultBoxDefinition.height,
  depth = defaultBoxDefinition.depth,
) {
  const definition = typeof input === 'number' ? { ...defaultBoxDefinition, width: input, height, depth } : input;
  const { half, bevelRadius: radius, bevelSegments: segments } = resolveBoxDefinition(definition);
  if (radius > 0) return beveledBox(half, radius, segments);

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

function beveledBox(half: number[], radius: number, n: number) {
  const inner = half.map(h => h - radius);
  // A face needs two nonzero tangent spans. Each surviving axis carries four strips.
  const planes = faces.filter(face => inner.every((span, axis) => span > 0 || face.normal[axis] !== 0));
  const strips = 4 * inner.filter(span => span > 0).length;
  const mesh = new GeometryBuilder(
    planes.length * 4 + strips * 2 * (n + 1) + 8 * (n + 1) * (n + 2) / 2,
    planes.length * 6 + strips * 6 * n + 8 * 3 * n * n,
  );
  const sine = Array.from({ length: n + 1 }, (_, i) => Math.sin(i * Math.PI / (2 * n)));
  const sign = [0, 0, 0];
  const steps = [0, 0, 0];
  const normal = [0, 0, 0];
  const position = [0, 0, 0];
  const uv = [0, 0];

  // Integer weights sum to n. The same weights on either side of a join give
  // identical positions and radial normals, including the ends of each arc.
  function vertex(projection: typeof faces[number], chamferNormal: number[]) {
    const length = Math.hypot(sine[steps[0]], sine[steps[1]], sine[steps[2]]);
    let u = 0, v = 0;
    for (let axis = 0; axis < 3; axis++) {
      normal[axis] = sign[axis] * sine[steps[axis]] / length;
      position[axis] = sign[axis] * inner[axis] + radius * normal[axis];
      // Project the linear chamfer onto one adjacent face. Linear steps keep
      // texture intervals uniform even where a rounded edge turns away.
      const local = sign[axis] * (steps[axis] === n ? 1 : (inner[axis] + radius * (steps[axis] / n)) / half[axis]);
      u += projection.right[axis] * local;
      v += projection.up[axis] * local;
    }
    uv[0] = (1 + u) / 2;
    uv[1] = (1 - v) / 2;
    return mesh.addVertex(position[0], position[1], position[2], n === 1 ? chamferNormal : normal, uv);
  }

  const quad = [0, 0, 0, 0];
  for (const face of planes) {
    for (const [i, [u, v]] of corners.entries()) {
      for (let axis = 0; axis < 3; axis++) {
        sign[axis] = face.normal[axis] + (2 * u - 1) * face.right[axis] + (1 - 2 * v) * face.up[axis];
        steps[axis] = Math.abs(face.normal[axis]) * n;
      }
      quad[i] = vertex(face, face.normal);
    }
    mesh.addFace(quad);
  }

  const signs = [-1, 1];
  // Sweep from axis a to b along each edge parallel to c.
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3;
    if (inner[c] === 0) continue;
    for (const sa of signs) for (const sb of signs) {
      sign[a] = sa;
      sign[b] = sb;
      sign[c] = 0;
      const flat = sign.slice();
      const projection = faces.find(face => face.normal[a] === sa)!;
      steps[c] = 0;
      for (let i = 0; i <= n; i++) {
        steps[a] = n - i;
        steps[b] = i;
        sign[c] = -sa * sb;
        const start = vertex(projection, flat);
        sign[c] = sa * sb;
        const end = vertex(projection, flat);
        if (i > 0) mesh.addFace([start - 2, start, end, end - 2]);
      }
    }
  }

  // Rows run from +X toward +Y, shrinking by one vertex per step toward +Z.
  // Reflect each octant and reverse winding on odd reflections.
  for (const x of signs) for (const y of signs) for (const z of signs) {
    sign[0] = x;
    sign[1] = y;
    sign[2] = z;
    const projection = faces.find(face => face.normal[0] === x)!;
    const reverse = x * y * z < 0;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n - j; i++) {
        steps[0] = n - i - j;
        steps[1] = i;
        steps[2] = j;
        const current = vertex(projection, sign);
        if (!j) continue;
        const above = current - (n - j + 2);
        mesh.addFace(reverse ? [above, current, above + 1] : [above, above + 1, current]);
        if (i > 0) mesh.addFace(reverse ? [above, current - 1, current] : [above, current, current - 1]);
      }
    }
  }
  return mesh.finish();
}
