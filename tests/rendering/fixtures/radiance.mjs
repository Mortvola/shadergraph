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
