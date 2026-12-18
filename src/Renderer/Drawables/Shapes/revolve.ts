import { GeometryBuilder, maxGeometryIndices } from '../Geometry';

export const defaultRadialSegments = 32;
export const maxRadialSegments = 512;

export function validateRadialSegments(n: unknown) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 3 || n > maxRadialSegments) {
    throw new RangeError('Expected 3 to ' + maxRadialSegments + ' radial segments');
  }
  return n;
}

export function validateRingRadius(radius: number, n: number) {
  // Leave at least two float32 steps across the smallest angular interval.
  if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(Math.fround(radius))
    || (radius > 0 && radius / n < 2 * 2 ** -149)) {
    throw new RangeError('Invalid radius at float32 precision');
  }
}

type Normal = readonly [radial: number, vertical: number];

export interface ProfilePoint {
  readonly radius: number;
  readonly y: number;
  /** Optional analytic direction, e.g. [0, 1] at a sphere's north pole. */
  readonly normal?: Normal;
  /** Keep separate incoming and outgoing normals at a corner. */
  readonly sharp?: boolean;
}

export interface RevolutionOptions {
  readonly radialSegments?: number;
  readonly capBottom?: boolean;
  readonly capTop?: boolean;
}

export function validateRotationalShape(input: Required<RevolutionOptions> & { height: number }) {
  const { height, radialSegments, capTop, capBottom } = input;
  validateRadialSegments(radialSegments);
  const half = Math.fround(height / 2);
  if (!Number.isFinite(height) || !Number.isFinite(half) || half <= 0) {
    throw new RangeError('Expected a positive finite height');
  }
  if (typeof capTop !== 'boolean' || typeof capBottom !== 'boolean') {
    throw new RangeError('Expected boolean cap settings');
  }
}

function unit(radial: number, vertical: number): Normal {
  const length = Math.hypot(radial, vertical);
  if (!Number.isFinite(radial) || !Number.isFinite(vertical) || !length || radial < 0) {
    throw new RangeError('Invalid profile normal');
  }
  return [radial / length, vertical / length];
}

// The profile runs bottom to top. Center the height before rounding, so a
// translated profile has the same local origin as the corresponding primitive.
function prepare(profile: readonly ProfilePoint[], n: number) {
  const last = profile.length - 1;
  validateRadialSegments(n);
  // Only the two end bands can drop from two triangles to one per wedge.
  if (last < 1 || (last - 1) * 6 * n > maxGeometryIndices) throw new RangeError('Invalid profile length');
  const bottom = profile[0].y;
  const half = (profile[last].y - bottom) / 2;
  const localY = (y: number) => (y - bottom) - half;
  const bands: Normal[] = [];
  const distances = [0];
  let previousY = -Infinity;
  let vertices = 0;
  let indices = 0;
  for (let i = 0; i <= last; i++) {
    const { radius, y, sharp, normal } = profile[i];
    const storedY = Math.fround(localY(y));
    if (!Number.isFinite(y) || !Number.isFinite(storedY) || storedY <= previousY) {
      throw new RangeError('Profile heights must increase at float32 precision');
    }
    previousY = storedY;
    validateRingRadius(radius, n);
    if (!radius && i > 0 && i < last) throw new RangeError('Only profile endpoints may touch the axis');
    if (sharp && (i === 0 || i === last || normal)) throw new RangeError('Invalid sharp profile join');
    vertices += !radius ? n : (sharp ? 2 : 1) * (n + 1);
    if (!i) continue;
    const previous = profile[i - 1];
    if (!radius && !previous.radius) throw new RangeError('A band must have a positive radius');
    const dy = y - previous.y, dr = radius - previous.radius;
    if (dr && Math.fround(radius) === Math.fround(previous.radius)) {
      throw new RangeError('Profile taper is too small for float32 precision');
    }
    bands.push(unit(dy, -dr));
    distances.push(distances[i - 1] + Math.hypot(dy, dr));
    indices += (radius && previous.radius ? 6 : 3) * n;
  }

  const rings = profile.map(({ radius, y, normal, sharp }, i) => {
    const below = bands[i - 1] ?? bands[0];
    const above = bands[i] ?? below;
    const smooth = normal ? unit(...normal) : unit(below[0] + above[0], below[1] + above[1]);
    if (normal && [below, above].some(side => side[0] * smooth[0] + side[1] * smooth[1] <= 0)) {
      throw new RangeError('Profile normal must face outward');
    }
    const v = Math.fround(1 - distances[i] / distances[last]);
    if (i && v >= Math.fround(1 - distances[i - 1] / distances[last])) {
      throw new RangeError('Profile interval loses its UV span at float32 precision');
    }
    return { radius, y: localY(y), v, sharp, incoming: sharp ? below : smooth, outgoing: sharp ? above : smooth };
  });
  return { rings, vertices, indices };
}

// Revolve around local Y. Side U wraps from -Z through -X, +Z and +X.
// Side V follows distance down the profile. Caps have independent planar UVs.
export function revolve(profile: readonly ProfilePoint[], options: RevolutionOptions = {}) {
  const { radialSegments: n = defaultRadialSegments, capBottom = true, capTop = true } = options;
  const { rings, vertices, indices } = prepare(profile, n);
  type Ring = typeof rings[number];
  const bottom = rings[0], top = rings[rings.length - 1];
  const lower = capBottom && bottom.radius > 0, upper = capTop && top.radius > 0;
  const caps = Number(lower) + Number(upper);
  const mesh = new GeometryBuilder(vertices + caps * (n + 1), indices + caps * 3 * n);
  const circle = Array.from({ length: n }, (_, i) => {
    const angle = i * 2 * Math.PI / n;
    // Preserve exact axis contacts for cardinal samples.
    const x = i === 0 || i * 2 === n ? 0 : -Math.sin(angle);
    const z = i * 4 === n || i * 4 === 3 * n ? 0 : -Math.cos(angle);
    return { x, z };
  });
  circle.push(circle[0]);
  const normal = [0, 0, 0], uv = [0, 0];
  const triangle = [0, 0, 0], quad = [0, 0, 0, 0];

  function side(ring: Ring, [radial, vertical]: Normal) {
    const pole = ring.radius === 0;
    let first = 0;
    normal[1] = vertical;
    uv[1] = ring.v;
    for (let i = 0; i < (pole ? n : n + 1); i++) {
      let { x, z } = circle[i];
      // One tip vertex per wedge keeps U local, even at a smooth pole.
      if (pole && radial) {
        x += circle[i + 1].x;
        z += circle[i + 1].z;
        const length = Math.hypot(x, z);
        x /= length;
        z /= length;
      }
      normal[0] = x * radial;
      normal[2] = z * radial;
      uv[0] = (i + (pole ? 0.5 : 0)) / n;
      const index = mesh.addVertex(pole ? 0 : ring.radius * x, ring.y, pole ? 0 : ring.radius * z, normal, uv);
      if (!i) first = index;
    }
    return first;
  }

  let start = side(bottom, bottom.outgoing);
  for (let j = 1; j < rings.length; j++) {
    const ring = rings[j];
    const end = side(ring, ring.incoming);
    for (let i = 0; i < n; i++) {
      const a = start + i, b = end + i;
      if (!rings[j - 1].radius || !ring.radius) {
        triangle[0] = a;
        triangle[1] = ring.radius ? b + 1 : a + 1;
        triangle[2] = b;
        mesh.addFace(triangle);
      } else {
        quad[0] = a;
        quad[1] = a + 1;
        quad[2] = b + 1;
        quad[3] = b;
        mesh.addFace(quad);
      }
    }
    start = ring.sharp ? side(ring, ring.outgoing) : end;
  }

  function cap(ring: Ring, sign: number) {
    const axis = [0, sign, 0];
    const center = mesh.addVertex(0, ring.y, 0, axis, [0.5, 0.5]);
    for (let i = 0; i < n; i++) {
      const { x, z } = circle[i];
      uv[0] = (1 + x) / 2;
      uv[1] = (1 + sign * z) / 2;
      mesh.addVertex(ring.radius * x, ring.y, ring.radius * z, axis, uv);
    }
    triangle[0] = center;
    for (let i = 0; i < n; i++) {
      triangle[1] = center + 1 + i;
      triangle[2] = center + 1 + (i + n + sign) % n;
      mesh.addFace(triangle);
    }
  }
  if (lower) cap(bottom, -1);
  if (upper) cap(top, 1);
  return mesh.finish();
}
