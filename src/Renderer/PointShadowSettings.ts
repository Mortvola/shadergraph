export const pointShadowResolution = 512;
export const pointShadowMapBindings = [8, 9, 10, 11] as const;
export type PointShadowSlotCount = 2 | 4;
export const defaultPointShadowSlotCount: PointShadowSlotCount = 2;
export const pointShadowNear = 0.1;
export const minPointShadowDistance = 0.2;
export const defaultPointShadowDistance = 60;

export function isPointShadowDistance(value: unknown): value is number {
  return typeof value === 'number' && value >= minPointShadowDistance && Number.isFinite(Math.fround(value));
}
