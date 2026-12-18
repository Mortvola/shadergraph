import { defaultRadialSegments } from './revolve';
import { maxVerticalSegments, resolveSphereDefinition, roundedSurface } from './sphere';

export interface CapsuleDefinition {
  radius: number;
  height: number;
  radialSegments: number;
  hemisphereSegments: number;
}

export const defaultCapsuleDefinition: Readonly<CapsuleDefinition> = Object.freeze({
  radius: 0.5, height: 2, radialSegments: defaultRadialSegments, hemisphereSegments: 8,
});

export function validateHemisphereSegments(value: unknown) {
  const max = maxVerticalSegments / 2;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError('Expected 1 to ' + max + ' segments per hemisphere');
  }
  return value;
}

export function resolveCapsuleDefinition(input: Readonly<CapsuleDefinition>) {
  const { radius, radialSegments, hemisphereSegments } = input;
  const verticalSegments = 2 * validateHemisphereSegments(hemisphereSegments);
  resolveSphereDefinition({ radius, radialSegments, verticalSegments });
  const half = Math.fround(input.height / 2);
  if (!Number.isFinite(half) || half <= 0) throw new RangeError('Expected a positive finite height');
  const height = Math.max(input.height, 2 * radius);
  const wall = height - 2 * radius;
  if (wall > 0) {
    // The wall needs a distinct UV span. Translating the poles away from
    // the origin also increases the float32 spacing at the first ring.
    if (wall < height * 2 ** -21) {
      throw new RangeError('Straight wall is too short. Use the diameter or increase height.');
    }
    if (radius / hemisphereSegments ** 2 < Math.max(height * 2 ** -23, 2 ** -148)) {
      throw new RangeError('Capsule ends lose precision. Reduce height or hemisphere segments.');
    }
  }
  return { ...input, height };
}

export function capsule(input: Readonly<CapsuleDefinition> = defaultCapsuleDefinition) {
  const { radius, height, radialSegments, hemisphereSegments } = resolveCapsuleDefinition(input);
  return roundedSurface(radius, radialSegments, 2 * hemisphereSegments, height / 2);
}
