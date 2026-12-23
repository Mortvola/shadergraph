/* global document */
import { check } from '../inspector/input.mjs';

// Sample the same frames as the timed runs in a short, separate session.
export function captureLighting(renderer, modes, columns) {
  const sheet = document.createElement('canvas');
  sheet.width = columns * 480;
  sheet.height = 360 * modes.length / columns;
  const ctx = sheet.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const frames = {};
  return {
    add(mode, canvas, hash) {
      const index = modes.indexOf(mode);
      if (index < 0) return;
      ctx.drawImage(canvas, index % columns * 480, Math.floor(index / columns) * 360, 480, 360);
      frames[mode] = { hash, size: [canvas.width, canvas.height] };
    },
    finish() {
      check(Object.keys(frames).length === modes.length, 'Missing lighting preview');
      const layers = [...renderer.directionalShadows.layers, ...renderer.pointShadows.flatMap(p => p.layers),
        renderer.spotShadows.layer];
      check(layers.every(l => l.texture.format === 'depth32float' && !l.fixed), 'Unexpected shadow layout');
      return { frames, modes, columns, image: sheet.toDataURL('image/webp', 0.94),
        lightBytes: renderer.frameBindGroup.buffer[5].size,
        depthBytes: layers.reduce((sum, l) => sum + 4 * l.texture.width * l.texture.height, 0) };
    },
  };
}
