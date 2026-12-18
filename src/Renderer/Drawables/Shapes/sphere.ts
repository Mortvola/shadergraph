import {
  defaultRadialSegments, revolve, validateRadialSegments, validateRingRadius, type ProfilePoint,
} from './revolve';

export interface SphereDefinition {
  radius: number;
  radialSegments: number;
  verticalSegments: number;
}

export const defaultSphereDefinition: Readonly<SphereDefinition> = Object.freeze({
  radius: 0.5, radialSegments: defaultRadialSegments, verticalSegments: 16,
});

export const maxVerticalSegments = 256;

export function validateVerticalSegments(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 2 || value > maxVerticalSegments) {
    throw new RangeError('Expected 2 to ' + maxVerticalSegments + ' vertical segments');
  }
  return value;
}

export function resolveSphereDefinition(input: Readonly<SphereDefinition>) {
  const { radius, radialSegments, verticalSegments } = input;
  validateRadialSegments(radialSegments);
  validateVerticalSegments(verticalSegments);
  if (!(radius > 0)) throw new RangeError('Expected a positive sphere radius');
  validateRingRadius(radius, radialSegments);
  // Near a pole the first ring radius is at least 2r/v and the first
  // height interval at least 2r/v². Guard both before allocating a profile.
  if (radius / verticalSegments / Math.max(radialSegments, verticalSegments) < 2 ** -149) {
    throw new RangeError('Sphere is too small for float32 precision. Increase the radius or reduce detail.');
  }
  return input;
}

export function sphere(input: Readonly<SphereDefinition> = defaultSphereDefinition) {
  const { radius, radialSegments, verticalSegments: n } = resolveSphereDefinition(input);
  return roundedSurface(radius, radialSegments, n, radius);
}

// A capsule separates the two hemispheres with a single straight band.
// At the diameter both ends share one equator, exactly as on a sphere.
export function roundedSurface(radius: number, radialSegments: number, n: number, halfHeight: number) {
  const offset = halfHeight - radius;
  const last = offset ? n + 1 : n;
  const profile = new Array<ProfilePoint>(last + 1);
  profile[0] = { radius: 0, y: -halfHeight, normal: [0, -1] };
  profile[last] = { radius: 0, y: halfHeight, normal: [0, 1] };
  // Mirror samples so the two rings straddling the equator at odd detail
  // have exactly equal radii, with no spurious sub-float32 taper.
  for (let i = 1; i * 2 < n; i++) {
    const angle = i * Math.PI / n;
    const radial = Math.sin(angle), vertical = Math.cos(angle);
    const r = radius * radial, y = offset + radius * vertical;
    profile[i] = { radius: r, y: -y, normal: [radial, -vertical] };
    profile[last - i] = { radius: r, y, normal: [radial, vertical] };
  }
  if (n % 2 === 0) {
    profile[n / 2] = { radius, y: offset ? -offset : 0, normal: [1, 0] };
    if (offset) profile[n / 2 + 1] = { radius, y: offset, normal: [1, 0] };
  }
  return revolve(profile, { radialSegments });
}
