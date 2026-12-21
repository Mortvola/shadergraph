// A single implicitly closed XZ loop. The first knot anchors the side UV seam.
// Coordinates and handle offsets are fractions of the width and depth, with
// the reference rectangle centered on (0, 0). Keep the authored precision.
export type OutlinePoint = Readonly<{ x: number; z: number }>;
export type OutlineKnot = OutlinePoint & Readonly<{
  incoming?: OutlinePoint;
  outgoing?: OutlinePoint;
}>;
export type Outline = readonly OutlineKnot[];

export type OutlineDefinition = Readonly<{
  outline: Outline;
  width: number;
  depth: number;
  tolerance: number; // Maximum chord error in local metres.
}>;

export const outlineLimits = Object.freeze({
  minKnots: 3,
  maxKnots: 256,
  maxSubdivisionDepth: 12,
  maxSegments: 4096,
});

function record(value: unknown, fields: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !fields.includes(key))) {
    throw new RangeError('Invalid ' + label);
  }
  return value as Record<string, unknown>;
}

function coordinate(value: Record<string, unknown>, key: string, label: string) {
  const n = value[key];
  if (!Object.hasOwn(value, key) || typeof n !== 'number' || !Number.isFinite(n)) {
    throw new RangeError(label + ' requires a finite ' + key);
  }
  return n === 0 ? 0 : n;
}

function handle(input: unknown, label: string): OutlinePoint {
  const value = record(input, ['x', 'z'], label);
  return Object.freeze({ x: coordinate(value, 'x', label), z: coordinate(value, 'z', label) });
}

// Decode the atomic authored field independently of inherited dimensions.
// Topology and flattening require a complete definition.
export function decodeOutline(input: unknown): Outline {
  const { minKnots, maxKnots } = outlineLimits;
  if (!Array.isArray(input) || input.length < minKnots || input.length > maxKnots) {
    throw new RangeError(`Expected ${minKnots} to ${maxKnots} outline knots`);
  }
  const knots: OutlineKnot[] = [];
  for (let i = 0; i < input.length; i++) {
    const label = 'Outline knot ' + (i + 1);
    if (!Object.hasOwn(input, i)) throw new RangeError('Missing ' + label);
    const value = record(input[i], ['x', 'z', 'incoming', 'outgoing'], label);
    knots.push(Object.freeze({
      x: coordinate(value, 'x', label), z: coordinate(value, 'z', label),
      ...(Object.hasOwn(value, 'incoming') && { incoming: handle(value.incoming, label + ' incoming') }),
      ...(Object.hasOwn(value, 'outgoing') && { outgoing: handle(value.outgoing, label + ' outgoing') }),
    }));
  }
  for (const [i, start] of knots.entries()) {
    const end = knots[(i + 1) % knots.length];
    if (!!start.outgoing !== !!end.incoming) {
      throw new RangeError('Outline edge ' + (i + 1) + ' requires both handles or neither');
    }
  }
  return Object.freeze(knots);
}

function positiveMetres(value: Record<string, unknown>, key: string) {
  const n = coordinate(value, key, 'Outline');
  if (!(Math.fround(n) > 0) || !Number.isFinite(Math.fround(n))) {
    throw new RangeError('Outline ' + key + ' must be positive and representable in float32');
  }
  return n;
}

export function decodeOutlineDefinition(input: unknown): OutlineDefinition {
  const value = record(input, ['outline', 'width', 'depth', 'tolerance'], 'outline definition');
  if (!Object.hasOwn(value, 'outline')) throw new RangeError('Missing outline');
  return Object.freeze({
    width: positiveMetres(value, 'width'),
    depth: positiveMetres(value, 'depth'),
    tolerance: positiveMetres(value, 'tolerance'),
    outline: decodeOutline(value.outline),
  });
}

export const defaultOutlineDefinition = decodeOutlineDefinition({
  width: 1, depth: 1, tolerance: 0.00025,
  outline: [{ x: -0.5, z: -0.5 }, { x: 0.5, z: -0.5 }, { x: 0.5, z: 0.5 }, { x: -0.5, z: 0.5 }],
});

// Return line endpoints or cubic Bézier controls in traversal order, in metres.
export type OutlineEdge = readonly [OutlinePoint, OutlinePoint]
  | readonly [OutlinePoint, OutlinePoint, OutlinePoint, OutlinePoint];

export function outlineEdge({ outline, width, depth }: OutlineDefinition, index: number): OutlineEdge {
  if (!Number.isInteger(index) || index < 0 || index >= outline.length) {
    throw new RangeError('Invalid outline edge index');
  }
  function local(anchor: OutlinePoint, offset?: OutlinePoint): OutlinePoint {
    const x = (anchor.x + (offset?.x ?? 0)) * width;
    const z = (anchor.z + (offset?.z ?? 0)) * depth;
    if (!Number.isFinite(Math.fround(x)) || !Number.isFinite(Math.fround(z))) {
      throw new RangeError('Outline edge ' + (index + 1) + ' exceeds float32 range');
    }
    return { x, z };
  }
  const a = outline[index];
  const b = outline[(index + 1) % outline.length];
  if (a.outgoing && b.incoming) return [local(a), local(a, a.outgoing), local(b, b.incoming), local(b)];
  return [local(a), local(b)];
}
