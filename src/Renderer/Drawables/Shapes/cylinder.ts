import { validateBevelSegments } from './BoxDefinition';
import {
  defaultRadialSegments, revolve, validateRadialSegments, validateRingRadius, type ProfilePoint,
} from './revolve';

export interface CylinderDefinition {
  radius: number;
  height: number;
  radialSegments: number;
  capTop: boolean;
  capBottom: boolean;
  bevelRadius: number;
  bevelSegments: number;
}

export const defaultCylinderDefinition: Readonly<CylinderDefinition> = Object.freeze({
  radius: 0.5, height: 1, radialSegments: defaultRadialSegments, capTop: true, capBottom: true,
  bevelRadius: 0, bevelSegments: 3,
});

// Validate edits and cache lookups without generating a surface.
export function resolveCylinderDefinition(input: Readonly<CylinderDefinition>) {
  const { radius, height, radialSegments, capTop, capBottom } = input;
  validateRadialSegments(radialSegments);
  if (!(radius > 0)) throw new RangeError('Expected a positive cylinder radius');
  validateRingRadius(radius, radialSegments);
  const half = Math.fround(height / 2);
  if (!Number.isFinite(height) || !Number.isFinite(half) || half <= 0) {
    throw new RangeError('Expected a positive finite cylinder height');
  }
  if (typeof capTop !== 'boolean' || typeof capBottom !== 'boolean') {
    throw new RangeError('Expected boolean cylinder caps');
  }
  const { bevelRadius: requested, bevelSegments } = input;
  validateBevelSegments(bevelSegments);
  if (!Number.isFinite(requested) || requested < 0) throw new RangeError('Expected a nonnegative bevel radius');

  const ends = Number(capTop) + Number(capBottom);
  const bevelRadius = ends ? Math.min(requested, radius, height / ends) : 0;
  if (bevelRadius) {
    // The smallest change on a quarter arc is b * (1 - cos(pi / 2n)),
    // bounded below by b / n². Keep two float32 steps even at the tangent.
    const step = Math.max(radius * 2 ** -23, height / 2 * 2 ** -23, 2 ** -149);
    if (bevelRadius / (bevelSegments ** 2) < 2 * step) {
      throw new RangeError('Bevel exceeds float32 precision. Increase the radius or use fewer segments.');
    }
    validateRingRadius(radius - bevelRadius, radialSegments);
    const wall = height - ends * bevelRadius;
    if (wall > 0 && wall < height * 2 ** -21) {
      throw new RangeError('Straight wall is too short for float32 precision. Reduce the bevel or use the maximum.');
    }
  }
  return { ...input, bevelRadius, bevelSegments: bevelRadius ? bevelSegments : 1 };
}

export function cylinder(input: Readonly<CylinderDefinition> = defaultCylinderDefinition) {
  const definition = resolveCylinderDefinition(input);
  const { radius, height, capBottom, capTop, bevelRadius: b, bevelSegments: n } = definition;
  if (!b) return revolve([{ radius, y: 0 }, { radius, y: height }], definition);

  const profile: ProfilePoint[] = [];
  const low = capBottom ? b : 0;
  const high = capTop ? height - b : height;
  const inner = radius - b;
  // Reuse angular samples for both ends. Emit exact contacts at the cap,
  // wall and axis, including a single shared equator when the wall disappears.
  const sine = Array.from({ length: n + 1 }, (_, i) => Math.sin(i * Math.PI / (2 * n)));
  function rim(i: number, top: boolean) {
    const radial = sine[i];
    const axial = sine[n - i];
    profile.push({
      radius: inner + b * radial,
      y: i === 0 ? (top ? height : 0) : (top ? high + b * axial : low - b * axial),
      normal: n === 1 ? undefined : [radial, top ? axial : -axial],
    });
  }
  if (capBottom) for (let i = 0; i < n; i++) rim(i, false);
  // One segment is a straight chamfer with a hard edge wherever it
  // meets another band. Open ends remain at the full outer radius.
  profile.push({ radius, y: low, sharp: n === 1 && capBottom && low < height,
    normal: n > 1 ? [1, 0] : undefined });
  if (high > low) {
    profile.push({ radius, y: high, sharp: n === 1 && capTop && high < height,
      normal: n > 1 ? [1, 0] : undefined });
  }
  if (capTop) for (let i = n - 1; i >= 0; i--) rim(i, true);
  return revolve(profile, definition);
}
