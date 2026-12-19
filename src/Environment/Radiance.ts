// Importer v1. Keep this module independent of the DOM, renderer and project store.
export const radianceLimits = {
  width: 2048, height: 1024, headerBytes: 16 * 1024, fileBytes: 16 * 1024 * 1024,
} as const;

export interface RadianceMetadata {
  importerVersion: 1;
  width: number;
  height: number;
}

export class RadianceError extends Error {
  override name = 'RadianceError';
}

function requireValid(condition: boolean, reason: string): asserts condition {
  if (!condition) throw new RadianceError(reason);
}

const srgb = [0.64, 0.33, 0.30, 0.60, 0.15, 0.06, 0.3127, 0.3290];

function header(bytes: Uint8Array) {
  requireValid(bytes.length <= radianceLimits.fileBytes, 'HDR file exceeds 16 MiB.');
  const limit = Math.min(bytes.length, radianceLimits.headerBytes);
  let offset = 0;
  function line() {
    const start = offset;
    while (offset < limit && bytes[offset] !== 10) {
      const c = bytes[offset++];
      requireValid(c === 9 || (c >= 32 && c <= 126) || (c === 13 && bytes[offset] === 10),
        'Expected an ASCII Radiance header.');
    }
    requireValid(offset < limit, 'Missing or oversized Radiance header.');
    const text = String.fromCharCode(...bytes.subarray(start, offset));
    offset++;
    return text.trimEnd();
  }

  const magic = line();
  requireValid(magic === '#?RADIANCE' || magic === '#?RGBE', 'Expected a Radiance RGBE file.');
  let format = false;
  let primaries = false;
  for (let text = line().trim(); text; text = line().trim()) {
    if (text.startsWith('FORMAT=')) {
      requireValid(!format && text === 'FORMAT=32-bit_rle_rgbe', 'Expected one 32-bit_rle_rgbe format declaration.');
      format = true;
    } else if (text.startsWith('PRIMARIES=')) {
      const values = text.slice(10).trim().split(/\s+/).map(Number);
      // ImageMagick emits eight zeroes for an unspecified color space.
      const unspecified = values.every(v => v === 0);
      const matches = srgb.every((v, i) => Math.abs(values[i] - v) <= 0.0001);
      requireValid(!primaries && values.length === 8 && (unspecified || matches),
        'Only linear sRGB primaries are supported.');
      primaries = true;
    }
  }
  requireValid(format, 'Missing Radiance format.');
  const resolution = /^-Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(line().trim());
  requireValid(!!resolution, 'Expected top-to-bottom, left-to-right HDR orientation (-Y height +X width).');
  const height = Number(resolution[1]);
  const width = Number(resolution[2]);
  requireValid(height > 0 && height <= radianceLimits.height && width <= radianceLimits.width && width === height * 2,
    'Expected a 2:1 panorama up to 2048 × 1024.');
  return { offset, width, height };
}

// Read one row into interleaved RGBE scratch storage. Each channel in modern
// RLE has its own packet stream, and packets may never cross a channel boundary.
function scanline(bytes: Uint8Array, offset: number, row: Uint8Array) {
  const width = row.length / 4;
  const truncated = 'Truncated RGBE scanline.';
  requireValid(offset + 4 <= bytes.length, truncated);
  if (width >= 8 && bytes[offset] === 2 && bytes[offset + 1] === 2 && bytes[offset + 2] < 128) {
    requireValid(bytes[offset + 2] * 256 + bytes[offset + 3] === width, 'RGBE scanline width mismatch.');
    offset += 4;
    for (let channel = 0; channel < 4; channel++) {
      let x = 0;
      while (x < width) {
        requireValid(offset < bytes.length, truncated);
        const code = bytes[offset++];
        const repeat = code > 128;
        const count = repeat ? code - 128 : code;
        requireValid(count > 0 && x + count <= width, 'Invalid RGBE packet length.');
        requireValid(offset + (repeat ? 1 : count) <= bytes.length, truncated);
        for (let i = 0; i < count; i++) {
          row[4 * x++ + channel] = bytes[offset + (repeat ? 0 : i)];
        }
        offset += repeat ? 1 : count;
      }
    }
  } else {
    // Flat pixels and legacy repetitions of the preceding pixel. Consecutive
    // repeat markers encode a little-endian count, including zero low bytes.
    let stride = 1;
    for (let p = 0; p < row.length; offset += 4) {
      requireValid(offset + 4 <= bytes.length, truncated);
      if (bytes[offset] === 1 && bytes[offset + 1] === 1 && bytes[offset + 2] === 1) {
        const count = bytes[offset + 3] * stride;
        requireValid(p > 0 && stride <= width && p + count * 4 <= row.length, 'Invalid legacy RGBE repeat.');
        for (let i = 0; i < count * 4; i++, p++) row[p] = row[p - 4];
        stride *= 256;
      } else {
        for (let i = 0; i < 4; i++) row[p++] = bytes[offset + i];
        stride = 1;
      }
    }
  }
  return offset;
}

function read(bytes: Uint8Array, decode: boolean) {
  const { width, height, offset } = header(bytes);
  const pixels = decode ? new Float16Array(width * height * 4) : undefined;
  const row = new Uint8Array(width * 4);
  let cursor = offset;
  for (let y = 0; y < height; y++) {
    cursor = scanline(bytes, cursor, row);
    const base = y * row.length;
    for (let p = 0; p < row.length; p += 4) {
      const exponent = row[p + 3];
      // Radiance reconstructs the center of the quantization bin. E=0 is black.
      const scale = exponent === 0 ? 0 : 2 ** (exponent - 136);
      for (let c = 0; c < 3; c++) {
        const value = (row[p + c] + 0.5) * scale;
        requireValid(value <= 65504 && (value === 0 || value > 2 ** -25), 'RGBE value outside RGBA16F range.');
        if (pixels) pixels[base + p + c] = value;
      }
      if (pixels) pixels[base + p + 3] = 1;
    }
  }
  requireValid(cursor === bytes.length, 'Unexpected data after HDR panorama.');
  const metadata: RadianceMetadata = { importerVersion: 1, width, height };
  return { metadata, pixels };
}

/** Validate the complete payload using one scanline of working storage. */
export function validateRadiance(bytes: Uint8Array): RadianceMetadata {
  return read(bytes, false).metadata;
}

/** Linear sRGB, row-major RGBA16F with opaque alpha. Source bytes remain unchanged. */
export function decodeRadiance(bytes: Uint8Array) {
  const { metadata, pixels } = read(bytes, true);
  return { ...metadata, pixels: pixels! };
}
