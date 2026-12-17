import { defaultRadialSegments, revolve, validateRadialSegments, validateRingRadius } from './revolve';

export interface CylinderDefinition {
  radius: number;
  height: number;
  radialSegments: number;
  capTop: boolean;
  capBottom: boolean;
}

export const defaultCylinderDefinition: Readonly<CylinderDefinition> = Object.freeze({
  radius: 0.5, height: 1, radialSegments: defaultRadialSegments, capTop: true, capBottom: true,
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
  return input;
}

export function cylinder(input: Readonly<CylinderDefinition> = defaultCylinderDefinition) {
  const { radius, height } = resolveCylinderDefinition(input);
  return revolve([{ radius, y: 0 }, { radius, y: height }], input);
}
