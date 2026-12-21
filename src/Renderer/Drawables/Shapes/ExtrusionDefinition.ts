import { decodeOutlineDefinition, defaultOutlineDefinition } from './OutlineDefinition.ts';
import type { OutlineDefinition, OutlinePoint } from './OutlineDefinition.ts';
import { checkIntersections, sampleOutline } from './sampleOutline.ts';

export type ExtrusionDefinition = OutlineDefinition & Readonly<{
  height: number;
  capTop: boolean;
  capBottom: boolean;
  bevelRadius: number;
  bevelSegments: number;
}>;

export const defaultExtrusionDefinition: ExtrusionDefinition = Object.freeze({
  ...defaultOutlineDefinition, height: 1, capTop: true, capBottom: true, bevelRadius: 0, bevelSegments: 3,
});

function turn(a: OutlinePoint, b: OutlinePoint, c: OutlinePoint) {
  return (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
}

// Clip convex ears in XZ. Keep collinear boundary vertices so every side edge
// has exactly one matching cap edge. An ear may not skip a vertex on its chord.
function triangulate(points: readonly OutlinePoint[], sign: number) {
  const order = points.map((_, i) => i);
  if (sign < 0) order.reverse();
  const triangles: number[][] = [];
  let area = 0;
  for (let i = 2; i < order.length; i++) area += sign * turn(points[0], points[i - 1], points[i]);
  let covered = 0;
  while (order.length >= 3) {
    const n = order.length;
    let clipped = false;
    for (let i = 0; i < n; i++) {
      const a = order[(i + n - 1) % n];
      const b = order[i];
      const c = order[(i + 1) % n];
      const p = points[a];
      const q = points[b];
      const r = points[c];
      const size = turn(p, q, r);
      if (size <= 0) continue;
      if (order.some(k => k !== a && k !== b && k !== c && turn(p, q, points[k]) >= 0
        && turn(q, r, points[k]) >= 0 && turn(r, p, points[k]) >= 0)) continue;
      triangles.push([a, b, c]);
      covered += size;
      order.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) throw new RangeError('Cannot triangulate the cap. Reduce the bevel or simplify the outline.');
  }
  if (!(area > 0) || Math.abs(covered - area) > area * 1e-8) {
    throw new RangeError('Invalid cap area. Reduce the bevel or simplify the outline.');
  }
  return triangles;
}

export function planExtrusion(input: ExtrusionDefinition) {
  const { width, depth, outline, tolerance, height, capBottom, capTop, bevelRadius, bevelSegments } = input;
  const base = decodeOutlineDefinition({ width, depth, outline, tolerance });
  if (typeof height !== 'number' || !Number.isFinite(Math.fround(height)) || Math.fround(height) <= 0) {
    throw new RangeError('Expected positive height.');
  }
  if (typeof capBottom !== 'boolean' || typeof capTop !== 'boolean') throw new RangeError('Expected boolean caps.');
  if (!Number.isFinite(bevelRadius) || bevelRadius < 0) throw new RangeError('Expected a nonnegative bevel radius.');
  if (!Number.isInteger(bevelSegments) || bevelSegments < 1 || bevelSegments > 64) {
    throw new RangeError('Expected 1 to 64 bevel segments.');
  }
  const ends = Number(capBottom) + Number(capTop);
  const radius = ends ? bevelRadius : 0;
  const steps = radius ? bevelSegments : 0;
  const definition = Object.freeze({
    ...base, height, capBottom, capTop, bevelRadius: radius, bevelSegments: steps || 1,
  });
  // Quarter-circle section, from bottom to top. V measures distance along
  // the section. Keep a positive straight wall between enabled rims.
  const bottom = capBottom ? radius : 0;
  const top = height - (capTop ? radius : 0);
  if (Math.fround(bottom) >= Math.fround(top)) throw new RangeError('Reduce the bevel radius or increase height.');
  const rows: { inset: number; y: number; v: number; horizontal: number; vertical: number }[] = [];
  const arc = radius * Math.PI / 2;
  for (const direction of [-1, 1]) {
    const enabled = direction < 0 ? capBottom : capTop;
    const last = enabled ? steps : 0;
    for (let j = 0; j <= last; j++) {
      const k = direction < 0 ? last - j : j;
      const angle = k ? k * Math.PI / (2 * steps) : 0;
      const vertical = direction * Math.sin(angle);
      const horizontal = k && k === steps ? 0 : Math.cos(angle);
      const inset = radius * (1 - horizontal);
      const y = Math.fround(k && k === steps ? (direction < 0 ? 0 : height)
        : (direction < 0 ? bottom : top) + radius * vertical);
      const v = Math.fround((capBottom ? arc : 0) + (direction < 0 ? 0 : top - bottom) + direction * radius * angle);
      const previous = rows.at(-1);
      if (!Number.isFinite(v) || (previous && (previous.y >= y || previous.v >= v))) {
        throw new RangeError('Section exceeds float32 precision. Reduce bevel segments or adjust dimensions.');
      }
      rows.push({ inset, y, v, horizontal, vertical });
    }
  }

  const path = planPerimeter(base, radius);
  const triangles = ends ? path.capTriangles(radius) : [];
  return { ...path, definition, rows, triangles, ends };
}

export function resolveExtrusionDefinition(input: ExtrusionDefinition) {
  return planExtrusion(input).definition;
}

// The largest inward offset bounds every section ring. All vertices move
// linearly along the same miter and the outline remains the outer envelope.
export function planPerimeter(base: OutlineDefinition, radius: number) {
  const { points, signedArea, perimeter } = sampleOutline(base);
  const sign = Math.sign(signedArea);
  const count = points.length;
  const normals = points.map((p, i) => {
    const q = points[(i + 1) % count];
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const scale = sign / Math.hypot(dx, dz);
    const end = Math.fround(points[i + 1]?.distance ?? perimeter);
    if (!Number.isFinite(end) || Math.fround(p.distance) >= end) {
      throw new RangeError('Side UVs collapse at float32 precision. Simplify the outline.');
    }
    return { x: dz * scale, z: -dx * scale };
  });
  const miters = normals.map((a, i) => {
    const b = normals[(i + count - 1) % count];
    const divisor = ((a.x + b.x) ** 2 + (a.z + b.z) ** 2) / 2;
    if (!divisor || (radius && divisor < 1 / 8)) {
      throw new RangeError('Offset corner too sharp. Soften the corner or reduce the inset to zero.');
    }
    return { x: (a.x + b.x) / divisor, z: (a.z + b.z) / divisor };
  });

  function position(i: number, inset: number) {
    const p = points[i];
    const m = miters[i];
    return inset ? { x: Math.fround(p.x - inset * m.x), z: Math.fround(p.z - inset * m.z) } : p;
  }
  const cap = points.map((p, i) => ({ ...position(i, radius), edge: p.edge }));
  if (radius) {
    try {
      checkIntersections(cap);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw new RangeError('Reduce the bevel radius or section inset. ' + error.message);
    }
    // Each projected offset quad must tile the annulus without folding.
    // A consistently oriented triangulated interior then fills the simple
    // outer loop exactly once, ruling out collisions across narrow necks.
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      if (!(sign * turn(points[i], points[j], cap[i]) > 0 && sign * turn(points[j], cap[j], cap[i]) > 0)) {
        throw new RangeError('Bevel or section collapses at edge ' + (points[i].edge + 1) + '. Reduce the offset.');
      }
    }
  }
  function capTriangles(inset: number) {
    return triangulate(inset === radius ? cap : points.map((_, i) => position(i, inset)), sign);
  }
  return { points, position, normals, miters, sign, perimeter, capTriangles };
}
