import { TextEncoder } from 'node:util';

export const format = 'FORMAT=32-bit_rle_rgbe';

export function panorama(width, payload, {
  magic = '#?RADIANCE', fields = format, resolution = `-Y ${width / 2} +X ${width}`, newline = '\n',
} = {}) {
  const text = [magic, fields, '', resolution, ''].join(newline);
  const header = new TextEncoder().encode(text);
  const bytes = new Uint8Array(header.length + payload.length);
  bytes.set(header);
  bytes.set(payload, header.length);
  return bytes;
}

// Distinct pole and compass markers for later cube face tests. The bright
// stripe wraps across U=0 so a clamp instead of a wrap is visible.
export const markers = {
  top: [192, 32, 32, 129],
  bottom: [32, 192, 32, 129],
  positiveZ: [192, 160, 32, 132],
  negativeX: [32, 32, 192, 129],
  negativeZ: [32, 192, 192, 129],
  positiveX: [192, 32, 192, 129],
};

export function compassPanorama() {
  const payload = [];
  const { top, bottom, positiveZ, negativeX, negativeZ, positiveX } = markers;
  for (let y = 0; y < 8; y++) {
    const row = y === 0 ? top : y === 7 ? bottom : null;
    payload.push(2, 2, 0, 16);
    for (let c = 0; c < 4; c++) {
      if (row) payload.push(144, row[c]);
      else payload.push(130, positiveZ[c], 132, negativeX[c], 132, negativeZ[c], 132, positiveX[c], 130, positiveZ[c]);
    }
  }
  return panorama(16, payload);
}

// RGB encodes world direction. Off-axis samples expose face rotations and reflections.
export function directionPanorama() {
  const payload = [];
  for (let y = 0; y < 64; y++) {
    const latitude = Math.PI * (0.5 - (y + 0.5) / 64);
    const row = Array.from({ length: 128 }, (_, x) => {
      const longitude = 2 * Math.PI * ((x + 0.5) / 128 - 0.5);
      return [Math.sin(longitude) * Math.cos(latitude), Math.sin(latitude),
        -Math.cos(longitude) * Math.cos(latitude)];
    });
    payload.push(2, 2, 0, 128);
    for (let c = 0; c < 3; c++) payload.push(128, ...row.map(v => Math.round(128 + 100 * v[c])));
    payload.push(255, 130, 129, 130);
  }
  return panorama(128, payload);
}

// Opposite ends have different colors. At +Z the filter must mix both columns.
export function seamPanorama() {
  const row = [2, 2, 0, 8, 132, 192, 132, 32, 136, 64, 132, 32, 132, 192, 136, 131];
  return panorama(8, Array(4).fill(row).flat());
}

export function constantPanorama(width) {
  const repeats = width - 1;
  const row = [192, 64, 32, 132, 1, 1, 1, repeats % 256, 1, 1, 1, Math.floor(repeats / 256)];
  return panorama(width, Array(width / 2).fill(row).flat());
}
