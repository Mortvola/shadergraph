import { defaultRadialSegments, revolve, validateRingRadius, validateRotationalShape } from './revolve';

export interface ConeDefinition {
  topRadius: number;
  bottomRadius: number;
  height: number;
  radialSegments: number;
  capTop: boolean;
  capBottom: boolean;
}

export const defaultConeDefinition: Readonly<ConeDefinition> = Object.freeze({
  topRadius: 0, bottomRadius: 0.5, height: 1, radialSegments: defaultRadialSegments, capTop: true, capBottom: true,
});

export function resolveConeDefinition(input: Readonly<ConeDefinition>) {
  validateRotationalShape(input);
  const { topRadius, bottomRadius, radialSegments } = input;
  validateRingRadius(topRadius, radialSegments);
  validateRingRadius(bottomRadius, radialSegments);
  if (!topRadius && !bottomRadius) throw new RangeError('At least one radius must be positive.');
  if (topRadius !== bottomRadius && Math.fround(topRadius) === Math.fround(bottomRadius)) {
    throw new RangeError('Taper is too small for float32 precision. Use equal radii or a larger difference.');
  }
  // A tip has no disk. Only the effective geometry and cache ignore its cap.
  return { ...input, capTop: topRadius > 0 && input.capTop, capBottom: bottomRadius > 0 && input.capBottom };
}

export function cone(input: Readonly<ConeDefinition> = defaultConeDefinition) {
  const definition = resolveConeDefinition(input);
  return revolve([
    { radius: definition.bottomRadius, y: 0 },
    { radius: definition.topRadius, y: definition.height },
  ], definition);
}
