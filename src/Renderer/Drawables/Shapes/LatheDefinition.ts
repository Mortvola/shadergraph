import { defaultRadialSegments, measureProfile, type ProfilePoint } from './revolve';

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

// Endpoint sharpness is authored but has no effect until a point becomes interior.
export function toRevolutionProfile(profile: LatheProfile): ProfilePoint[] {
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
  return profile.map(({ radius, height, sharp }, i) => ({
    radius, y: height, sharp: i > 0 && i < last && sharp,
  }));
}

// Sparse profile edits cannot assume the inherited caps or radial resolution.
export function validateProfile(profile: LatheProfile, radialSegments = 3, capBottom = false, capTop = false) {
  measureProfile(toRevolutionProfile(profile), radialSegments, capBottom, capTop);
}

export function freezeProfile(profile: LatheProfile): LatheProfile {
  return Object.freeze(profile.map(({ radius, height, sharp }) => Object.freeze({ radius, height, sharp })));
}

export function resolveLatheDefinition(input: Readonly<LatheDefinition>): LatheDefinition {
  const { profile, radialSegments, capBottom, capTop } = input;
  measureProfile(toRevolutionProfile(profile), radialSegments, capBottom, capTop);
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
