import { defaultRadialSegments, validateRadialSegments, validateRingRadius } from './revolve';

export type LathePoint = Readonly<{ radius: number; height: number; sharp: boolean }>;
export type LatheProfile = readonly LathePoint[];
export interface LatheDefinition {
  profile: LatheProfile;
  radialSegments: number;
  capBottom: boolean;
  capTop: boolean;
}

export const maxProfilePoints = 256;

export const defaultLatheDefinition: Readonly<LatheDefinition> = Object.freeze({
  profile: Object.freeze([
    Object.freeze({ radius: 0.5, height: 0, sharp: false }),
    Object.freeze({ radius: 0.5, height: 1, sharp: false }),
  ]),
  radialSegments: defaultRadialSegments, capBottom: true, capTop: true,
});

// Sparse profile edits cannot assume the inherited caps or radial resolution.
// Check intrinsic constraints first and the full combination after merging.
export function validateProfile(profile: LatheProfile, radialSegments = 3, capBottom = false, capTop = false) {
  if (!Array.isArray(profile) || profile.length < 2 || profile.length > maxProfilePoints) {
    throw new RangeError('Expected 2 to 256 profile points.');
  }
  const last = profile.length - 1;
  for (let i = 0; i <= last; i++) {
    const point = profile[i];
    if (!Object.hasOwn(profile, i) || !point || typeof point !== 'object' || Array.isArray(point)
      || Object.keys(point).length !== 3 || !Object.hasOwn(point, 'radius') || !Object.hasOwn(point, 'height')
      || !Object.hasOwn(point, 'sharp') || !Number.isFinite(point.height) || typeof point.sharp !== 'boolean') {
      throw new RangeError('Point ' + (i + 1) + ' requires radius, height and sharp.');
    }
  }
  const bottom = profile[0].height;
  const span = profile[last].height - bottom;
  if (!Number.isFinite(span) || span <= 0) throw new RangeError('The last point must be above the first.');
  let direction = 0;
  let previousY = -Infinity;
  const distances = [0];
  for (const [i, point] of profile.entries()) {
    const { radius, height } = point;
    const row = 'Point ' + (i + 1);
    try {
      validateRingRadius(radius, radialSegments);
    } catch {
      throw new RangeError(row + ' needs a representable nonnegative radius.');
    }
    if (radius === 0 && i && i !== last) throw new RangeError(row + ' must stay off the axis.');
    const y = Math.fround((height - bottom) - span / 2);
    if (!Number.isFinite(y)) throw new RangeError(row + ' exceeds float32 height precision.');
    if (i) {
      const previous = profile[i - 1];
      const dy = height - previous.height;
      const dr = radius - previous.radius;
      if (dy < 0 || (dy > 0 && y <= previousY)) {
        throw new RangeError(row + ' must be level with or distinctly above its predecessor.');
      }
      if (!radius && !previous.radius) throw new RangeError(row + ' needs a positive radius on this segment.');
      if (dr && Math.fround(radius) === Math.fround(previous.radius)) {
        throw new RangeError(row + ' needs equal radii or a larger radius change.');
      }
      if (dy === 0) {
        if (!dr || direction * dr < 0) throw new RangeError(row + ' repeats or retraces a horizontal step.');
        if ((i === 1 && capBottom && dr < 0) || (i === last && capTop && dr > 0)) {
          throw new RangeError(row + ' overlaps a cap. Open that end or move the step.');
        }
        direction = Math.sign(dr);
      } else direction = 0;
      distances.push(distances[i - 1] + Math.hypot(dy, dr));
    }
    previousY = y;
  }
  let v = 1;
  for (let i = 1; i <= last; i++) {
    const next = Math.fround(1 - distances[i] / distances[last]);
    if (next >= v) throw new RangeError('Point ' + (i + 1) + ' needs more separation for texture coordinates.');
    v = next;
  }
}

export function freezeProfile(profile: LatheProfile): LatheProfile {
  return Object.freeze(profile.map(({ radius, height, sharp }) => Object.freeze({ radius, height, sharp })));
}

export function resolveLatheDefinition(input: Readonly<LatheDefinition>): LatheDefinition {
  const { profile, radialSegments, capBottom, capTop } = input;
  validateRadialSegments(radialSegments);
  if (typeof capBottom !== 'boolean' || typeof capTop !== 'boolean') throw new RangeError('Expected boolean caps.');
  validateProfile(profile, radialSegments, capBottom, capTop);
  const last = profile.length - 1;
  return {
    profile: freezeProfile(profile), radialSegments,
    capBottom: capBottom && profile[0].radius > 0,
    capTop: capTop && profile[last].radius > 0,
  };
}

// Encode only effective inputs, in a fixed order. Keep authored heights intact
// for the generator, which performs the same centering before float32 storage.
export function latheIdentity({ profile, radialSegments, capBottom, capTop }: Readonly<LatheDefinition>) {
  const last = profile.length - 1;
  const bottom = profile[0].height;
  const half = (profile[last].height - bottom) / 2;
  return JSON.stringify([radialSegments, capBottom, capTop, profile.map(({ radius, height, sharp }, i) =>
    [radius, (height - bottom) - half, i > 0 && i < last && sharp])]);
}
