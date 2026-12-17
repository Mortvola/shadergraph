import { degToRad } from './Math';
import type { LensSnapshot } from './RenderView';

export const wheelIdleMs = 250;

// World units per CSS pixel at the orbit distance, or a fixed working depth for a piloted shot.
export function panScale(lens: LensSnapshot, height: number, depth = 5) {
  const halfHeight = lens.projection === 'Orthographic'
    ? lens.orthographicSize : Math.abs(depth) * Math.tan(degToRad(lens.fieldOfView) / 2);
  return height > 0 ? 2 * halfHeight / height : 0;
}

export type ViewportSize = {
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
};

export function aspectRatio(width: number, height: number): number | undefined {
  const ratio = width / height;
  // The projection and its reciprocal must both fit in float32.
  if (width > 0 && height > 0 && Number.isFinite(Math.fround(ratio)) && Number.isFinite(Math.fround(1 / ratio))) {
    return ratio;
  }
}

// Fit in CSS pixels, then scale both backing dimensions together, including at the GPU limit.
export function fitViewport(size: ViewportSize, scale: number, limit: number, aspect?: number) {
  const width = aspect ? Math.min(size.width, size.height * aspect) : size.width;
  const height = aspect ? Math.min(size.height, size.width / aspect) : size.height;
  const pixelsX = size.width ? width / size.width * size.pixelWidth : 0;
  const pixelsY = size.height ? height / size.height * size.pixelHeight : 0;
  const factor = Math.min(scale, limit / Math.max(1, pixelsX, pixelsY));
  return {
    left: (size.width - width) / 2, top: (size.height - height) / 2, width, height,
    renderWidth: Math.max(1, Math.round(pixelsX * factor)),
    renderHeight: Math.max(1, Math.round(pixelsY * factor)),
  };
}

// The canvas bounds are the displayed image, excluding any surrounding bars.
export function viewportPoint(bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, x: number, y: number) {
  const u = (x - bounds.left) / bounds.width;
  const v = (y - bounds.top) / bounds.height;
  if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return { x: 2 * u - 1, y: 1 - 2 * v };
}
