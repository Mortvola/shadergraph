import { decodeOutlineDefinition, outlineEdge, outlineLimits } from './OutlineDefinition.ts';
import type { OutlinePoint } from './OutlineDefinition.ts';

export type OutlineSample = OutlinePoint & Readonly<{
  edge: number; // Authored edge starting at or containing this sample.
  t: number; // Parameter on that edge, in [0, 1).
  distance: number; // Metres along the sampled loop from knot zero.
}>;

export type SampledOutline = Readonly<{
  points: readonly OutlineSample[];
  bounds: Readonly<{ min: OutlinePoint; max: OutlinePoint }>;
  perimeter: number;
  signedArea: number; // Positive for counterclockwise traversal in the XZ plane.
}>;

type Cubic = readonly [OutlinePoint, OutlinePoint, OutlinePoint, OutlinePoint];

function interpolate(a: OutlinePoint, b: OutlinePoint, t: number): OutlinePoint {
  return { x: (1 - t) * a.x + t * b.x, z: (1 - t) * a.z + t * b.z };
}

export function splitOutlineCubic([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const ab = interpolate(a, b, t);
  const bc = interpolate(b, c, t);
  const cd = interpolate(c, d, t);
  const left = interpolate(ab, bc, t);
  const right = interpolate(bc, cd, t);
  const middle = interpolate(left, right, t);
  return [[a, ab, left, middle], [middle, right, cd, d]];
}

// Split at coordinate extrema even when the whole curve fits the tolerance.
// The derivative divided by three is a quadratic in Bernstein form.
function extrema(curve: Cubic) {
  const roots = new Set<number>();
  function add(t: number) {
    if (t > 0 && t < 1) roots.add(t);
  }
  for (const axis of ['x', 'z'] as const) {
    const p = curve[1][axis] - curve[0][axis];
    const q = curve[2][axis] - curve[1][axis];
    const r = curve[3][axis] - curve[2][axis];
    const a = p - 2 * q + r;
    const b = q - p;
    if (p === 0 || r === 0) {
      // Factor out an endpoint root exactly, including zero-length handles.
      if (a !== 0) add(p === 0 ? -2 * b / a : p / a);
    } else if (a === 0) {
      if (b !== 0) add(-p / (2 * b));
    } else {
      const discriminant = q * q - p * r;
      if (discriminant <= 0) continue;
      // Use the product of the roots for the cancellation-prone solution.
      const numerator = -b - Math.sign(b || 1) * Math.sqrt(discriminant);
      add(numerator / a);
      add(p / numerator);
    }
  }
  // A derivative root can lie a few ulps from a knot or another root.
  // Do not force a zero-length chord for the same representable extremum.
  // The remaining curve still has to pass the chord error test.
  let previous = rounded(curve[0]);
  const end = rounded(curve[3]);
  return [...roots].sort((a, b) => a - b).filter(t => {
    const point = rounded(splitOutlineCubic(curve, t)[0][3]);
    if ((point.x === previous.x && point.z === previous.z) || (point.x === end.x && point.z === end.z)) {
      return false;
    }
    previous = point;
    return true;
  });
}

function rounded(p: OutlinePoint): OutlinePoint {
  const x = Math.fround(p.x);
  const z = Math.fround(p.z);
  return { x: x === 0 ? 0 : x, z: z === 0 ? 0 : z };
}

// A finite chord's tolerance region is convex. If it contains all four
// controls, it contains the entire cubic, including at float32 precision.
function fits(curve: Cubic, tolerance: number) {
  const a = rounded(curve[0]);
  const b = rounded(curve[3]);
  const x = b.x - a.x;
  const z = b.z - a.z;
  const length2 = x * x + z * z;
  return curve.every(p => {
    const projection = (p.x - a.x) * x + (p.z - a.z) * z;
    const t = length2 ? Math.max(0, Math.min(1, projection / length2)) : 0;
    return Math.hypot(p.x - a.x - t * x, p.z - a.z - t * z) <= tolerance;
  });
}

function cross(a: OutlinePoint, b: OutlinePoint, c: OutlinePoint) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

export function checkIntersections(points: readonly (OutlinePoint & { edge: number })[]) {
  const count = points.length;
  const segments = points.map((a, i) => {
    const b = points[(i + 1) % count];
    const c = points[(i + 2) % count];
    // Neighbors share one endpoint, but may not reverse over the same line.
    if (cross(a, b, c) === 0 && (a.x - b.x) * (c.x - b.x) + (a.z - b.z) * (c.z - b.z) > 0) {
      throw new RangeError(`Outline edges ${a.edge + 1} and ${b.edge + 1} overlap`);
    }
    return { a, b, i, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
      minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) };
  });
  // Sort a separate list to preserve authored order and the seam.
  segments.sort((a, b) => a.minX - b.minX);
  for (const [index, s] of segments.entries()) {
    for (let j = index + 1; j < count; j++) {
      const other = segments[j];
      if (other.minX > s.maxX) break;
      if (other.minZ > s.maxZ || other.maxZ < s.minZ) continue;
      const gap = Math.abs(s.i - other.i);
      if (gap === 1 || gap === count - 1) continue;
      const { a, b } = s;
      const { a: c, b: d } = other;
      if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) {
        throw new RangeError(`Outline edges ${a.edge + 1} and ${c.edge + 1} intersect or touch`);
      }
    }
  }
}

export function sampleOutline(input: unknown): SampledOutline {
  const definition = decodeOutlineDefinition(input);
  const { outline, tolerance } = definition;
  const { maxSubdivisionDepth, maxSegments } = outlineLimits;
  const points: OutlineSample[] = [];
  let perimeter = 0;
  const min = { x: Infinity, z: Infinity };
  const max = { x: -Infinity, z: -Infinity };

  function emit(start: OutlinePoint, end: OutlinePoint, edge: number, t: number) {
    if (points.length >= maxSegments) {
      throw new RangeError(`Outline edge ${edge + 1} exceeds the ${maxSegments} segment limit`);
    }
    const a = rounded(start);
    const b = rounded(end);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (!length) throw new RangeError(`Outline edge ${edge + 1} collapses at float32 precision`);
    if (perimeter + length === perimeter) {
      throw new RangeError(`Outline edge ${edge + 1} is too short to advance the perimeter`);
    }
    if (Math.hypot(a.x - start.x, a.z - start.z) > tolerance
      || Math.hypot(b.x - end.x, b.z - end.z) > tolerance) {
      throw new RangeError(`Outline edge ${edge + 1} exceeds the tolerance at float32 precision`);
    }
    min.x = Math.min(min.x, a.x);
    min.z = Math.min(min.z, a.z);
    max.x = Math.max(max.x, a.x);
    max.z = Math.max(max.z, a.z);
    points.push(Object.freeze({ ...a, edge, t, distance: perimeter }));
    perimeter += length;
  }

  function flatten(curve: Cubic, edge: number, from: number, to: number, depth: number, roots: number[]) {
    const inside = roots.length ? roots.filter(t => t > from && t < to) : roots;
    if (!inside.length && fits(curve, tolerance)) return emit(curve[0], curve[3], edge, from);
    if (depth >= maxSubdivisionDepth) {
      throw new RangeError(`Outline edge ${edge + 1} exceeds subdivision depth ${maxSubdivisionDepth}`);
    }
    const middle = inside.length ? inside[Math.floor(inside.length / 2)] : (from + to) / 2;
    const [left, right] = splitOutlineCubic(curve, inside.length ? (middle - from) / (to - from) : 0.5);
    flatten(left, edge, from, middle, depth + 1, inside);
    flatten(right, edge, middle, to, depth + 1, inside);
  }

  for (let i = 0; i < outline.length; i++) {
    const edge = outlineEdge(definition, i);
    if (edge.length === 2) {
      emit(edge[0], edge[1], i, 0);
      continue;
    }
    flatten(edge, i, 0, 1, 0, extrema(edge));
  }

  let twiceArea = 0;
  for (let i = 2; i < points.length; i++) twiceArea += cross(points[0], points[i - 1], points[i]);
  if (!twiceArea && points.every(p => cross(points[0], points[1], p) === 0)) {
    throw new RangeError('Outline has zero area');
  }
  checkIntersections(points);
  if (!twiceArea) throw new RangeError('Outline has zero area');
  const bounds = Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) });
  return Object.freeze({ points: Object.freeze(points), bounds, perimeter, signedArea: twiceArea / 2 });
}
