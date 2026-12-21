import { decodeOutlineDefinition, defaultOutlineDefinition } from './OutlineDefinition.ts';
import type { OutlineDefinition } from './OutlineDefinition.ts';
import { defaultSurfaceUV, surfaceUV, surfaceMapping, type SurfaceUV } from './ExtrusionDefinition.ts';
import { planExtrusion, planPerimeter, type ExtrusionDefinition } from './ExtrusionDefinition.ts';

export type SectionPoint = Readonly<{ level: number; inset: number; sharp: boolean }>;
export type SweepSection = readonly SectionPoint[];
export type SweepDefinition = OutlineDefinition & SurfaceUV & Readonly<{
  height: number;
  section: SweepSection;
  capBottom: boolean;
  capTop: boolean;
  trimRepeats: number;
}>;

export const maxSectionPoints = 256;

export function decodeSection(input: unknown): SweepSection {
  if (!Array.isArray(input) || input.length < 2 || input.length > maxSectionPoints) {
    throw new RangeError('Expected 2 to 256 section points.');
  }
  const result: SectionPoint[] = [];
  for (let i = 0; i < input.length; i++) {
    const p = input[i];
    if (!Object.hasOwn(input, i) || !p || typeof p !== 'object' || Array.isArray(p)
      || Object.keys(p).length !== 3 || !['level', 'inset', 'sharp'].every(key => Object.hasOwn(p, key))
      || !Number.isFinite(p.level) || !Number.isFinite(p.inset) || p.inset < 0 || typeof p.sharp !== 'boolean') {
      throw new RangeError('Section point ' + (i + 1) + ' needs a level, nonnegative inset and sharp flag.');
    }
    if ((!i && p.level !== 0) || (i && p.level <= result[i - 1].level)
      || (i === input.length - 1 && p.level !== 1)) {
      throw new RangeError('Section levels must increase from 0 to 1. Check point ' + (i + 1) + '.');
    }
    result.push(Object.freeze({ level: p.level, inset: p.inset, sharp: p.sharp }));
  }
  return Object.freeze(result);
}

export function validateTrimRepeats(input: unknown) {
  if (typeof input !== 'number' || !Number.isInteger(input) || input < 0 || input > 4096) {
    throw new RangeError('Expected 0 to 4096 whole trim repeats.');
  }
  return input;
}

export const defaultSweepDefinition: SweepDefinition = Object.freeze({
  ...defaultOutlineDefinition, ...defaultSurfaceUV, height: 0.1, capBottom: true, capTop: true, trimRepeats: 0,
  section: decodeSection([
    { level: 0, inset: 0.012, sharp: false },
    { level: 0.15, inset: 0, sharp: false },
    { level: 0.3, inset: 0.008, sharp: true },
    { level: 0.65, inset: 0.008, sharp: true },
    { level: 0.85, inset: 0, sharp: false },
    { level: 1, inset: 0.006, sharp: false },
  ]),
});

export function sweepFromExtrusion(input: ExtrusionDefinition): SweepDefinition {
  const { rows } = planExtrusion(input);
  const { width, depth, height, tolerance, outline, capBottom, capTop } = input;
  const section = decodeSection(rows.map(row => ({
    level: row.y / Math.fround(height), inset: row.inset, sharp: false,
  })));
  return { ...surfaceUV(input), width, depth, height, tolerance, outline, capBottom, capTop, section, trimRepeats: 0 };
}

export function planSweep(input: SweepDefinition) {
  const { width, depth, tolerance, outline, height, capTop, capBottom } = input;
  const base = decodeOutlineDefinition({ width, depth, tolerance, outline });
  const section = decodeSection(input.section);
  const trimRepeats = validateTrimRepeats(input.trimRepeats);
  if (!Number.isFinite(height) || !Number.isFinite(Math.fround(height)) || Math.fround(height) <= 0) {
    throw new RangeError('Expected a positive sweep height.');
  }
  if (typeof capBottom !== 'boolean' || typeof capTop !== 'boolean') throw new RangeError('Expected boolean caps.');
  const definition = Object.freeze({
    ...base, ...surfaceUV(input, capBottom || capTop), height, section, capBottom, capTop, trimRepeats,
  });
  const path = planPerimeter(base, Math.max(...section.map(p => p.inset)));
  const { points, perimeter } = path;
  const u = (distance: number) => trimRepeats ? distance / perimeter * trimRepeats : distance;
  const smooth = points.map((p, i) => {
    if (Math.fround(u(p.distance)) >= Math.fround(u(points[i + 1]?.distance ?? perimeter))) {
      throw new RangeError('Trim UVs collapse at float32 precision. Simplify the outline.');
    }
    if (p.t !== 0) return true;
    // A tangent-continuous authored join (including the UV seam) shares
    // the bisector normal. Keep genuine corners hard.
    const knots = base.outline;
    const knot = knots[p.edge];
    const prev = knots[(p.edge + knots.length - 1) % knots.length];
    const next = knots[(p.edge + 1) % knots.length];
    const a = knot.incoming ?? { x: prev.x - knot.x, z: prev.z - knot.z };
    const b = knot.outgoing ?? { x: next.x - knot.x, z: next.z - knot.z };
    return a.x * b.x + a.z * b.z < 0
      && Math.abs(a.x * b.z - a.z * b.x) <= 1e-8 * Math.hypot(a.x, a.z) * Math.hypot(b.x, b.z);
  });

  let distance = 0;
  const spans = section.slice(1).map((b, i) => {
    const a = section[i];
    const dy = Math.fround(b.level * height) - Math.fround(a.level * height);
    const du = b.inset - a.inset;
    const length = Math.hypot(dy, du);
    const v = distance;
    distance += length;
    if (!(dy > 0) || !Number.isFinite(Math.fround(distance)) || Math.fround(v) >= Math.fround(distance)) {
      throw new RangeError('Section point ' + (i + 2) + ' collapses at float32 precision. Increase spacing.');
    }
    return { horizontal: dy / length, vertical: du / length, v };
  });
  const rows = section.flatMap(({ level, inset, sharp }, i) => {
    const before = spans[i - 1];
    const after = spans[i];
    const point = { inset, y: Math.fround(level * height), v: after?.v ?? distance };
    if (before && after && sharp) {
      return [{ ...point, horizontal: before.horizontal, vertical: before.vertical, split: false },
        { ...point, horizontal: after.horizontal, vertical: after.vertical, split: true }];
    }
    const horizontal = (before?.horizontal ?? 0) + (after?.horizontal ?? 0);
    const vertical = (before?.vertical ?? 0) + (after?.vertical ?? 0);
    const length = Math.hypot(horizontal, vertical);
    return [{ ...point, horizontal: horizontal / length, vertical: vertical / length, split: false }];
  });

  const bottom = section[0].inset;
  const top = section[section.length - 1].inset;
  const bottomFaces = capBottom ? path.capTriangles(bottom) : [];
  const topFaces = capTop ? (capBottom && bottom === top ? bottomFaces : path.capTriangles(top)) : [];
  const mapping = surfaceMapping(definition, points, u(perimeter), Math.fround(distance));
  return { ...path, ...mapping, definition, rows, smooth, u, bottomFaces, topFaces };
}

export function resolveSweepDefinition(input: SweepDefinition) {
  return planSweep(input).definition;
}
