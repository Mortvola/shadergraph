// Full outer dimensions in local X, Y and Z, centered on the origin.
export interface BoxDefinition {
  width: number;
  height: number;
  depth: number;
  bevelRadius: number;
  bevelSegments: number;
}

export const maxBoxBevelSegments = 64;

export const defaultBoxDefinition: Readonly<BoxDefinition> = Object.freeze({
  width: 1,
  height: 1,
  depth: 1,
  bevelRadius: 0,
  bevelSegments: 3,
});

export function validateBevelSegments(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maxBoxBevelSegments) {
    throw new RangeError(`Expected 1 to ${maxBoxBevelSegments} bevel segments`);
  }
  return value;
}

function halfExtent(size: number) {
  const half = Math.fround(size / 2);
  if (!Number.isFinite(size) || !Number.isFinite(half) || half <= 0) {
    throw new RangeError('Expected positive finite box dimensions');
  }
  // Keep authored precision until emission so decimal dimensions collapse exactly.
  return size / 2;
}

// Resolve after inheritance. Keep the authored radius available for later resizes.
export function resolveBoxDefinition(definition: Readonly<BoxDefinition>) {
  const half = [halfExtent(definition.width), halfExtent(definition.height), halfExtent(definition.depth)];
  const { bevelRadius: radius, bevelSegments: segments } = definition;
  validateBevelSegments(segments);
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Expected a nonnegative bevel radius');
  const maxBevelRadius = Math.min(...half);
  const bevelRadius = Math.min(radius, maxBevelRadius);
  if (bevelRadius > 0) {
    for (const extent of half) {
      const inset = extent - bevelRadius;
      // An intentional zero removes a patch. A positive interval must survive
      // storage both in local coordinates and around the center of the UV square.
      const span = inset / extent;
      if (inset > 0 && (!Math.fround(inset) || Math.fround((1 - span) / 2) === Math.fround((1 + span) / 2))) {
        throw new RangeError('Flat region is too narrow for float32 precision. Reduce the radius or use the maximum.');
      }
      // Leave a safety margin for rounding curved positions. A linear step maps
      // to step / (2 * extent) in UVs. Include the float32 subnormal spacing.
      const minStep = 2 * Math.max(extent * 2 ** -23, 2 ** -149);
      if (bevelRadius / segments < minStep) {
        throw new RangeError('Bevel exceeds float32 precision. Increase the radius or use fewer segments.');
      }
    }
  }
  // Detail is irrelevant for flat boxes, including the legacy unit Cube.
  return { half, bevelRadius, maxBevelRadius, bevelSegments: bevelRadius ? segments : 1 };
}
