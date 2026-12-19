import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRadiance, validateRadiance, RadianceError, radianceLimits } from '../../src/Environment/Radiance.ts';
import { compassPanorama, format, markers, panorama } from './fixtures/radiance.mjs';

const flat = [128, 64, 32, 131, 255, 1, 42, 0];
const repeat = (row, n) => Array(n).fill(row).flat();
function invalid(bytes, reason) {
  for (const read of [validateRadiance, decodeRadiance]) {
    assert.throws(() => read(bytes), { name: RadianceError.name, message: reason });
  }
}

test('flat RGBE preserves HDR, exponent-zero black, source bytes and view boundaries', () => {
  const source = panorama(2, flat, {
    magic: '#?RGBE', newline: '\r\n',
    fields: '# test\r\nEXPOSURE=2\r\nPRIMARIES= .64 .33 .3 .6 .15 .06 .3127 .329\r\n' + format,
  });
  const padded = new Uint8Array(source.length + 6);
  padded.set(source, 3);
  const bytes = padded.subarray(3, padded.length - 3);
  assert.deepEqual(validateRadiance(bytes), { importerVersion: 1, width: 2, height: 1 });
  const { pixels, ...metadata } = decodeRadiance(bytes);
  assert.deepEqual(metadata, validateRadiance(source));
  assert.equal(pixels.byteLength, 16);
  assert.deepEqual([...pixels], [4.015625, 2.015625, 1.015625, 1, 0, 0, 0, 1]);
  assert.deepEqual(bytes, source);
});

test('ImageMagick unspecified primaries use the same linear defaults as an absent declaration', () => {
  const fields = 'GAMMA=1\nPRIMARIES=0 0 0 0 0 0 0 0\n' + format;
  assert.deepEqual(decodeRadiance(panorama(2, flat, { fields })), decodeRadiance(panorama(2, flat)));
});

test('compressed panorama preserves poles, cardinal directions and both sides of the HDR seam', () => {
  const bytes = compassPanorama();
  const { pixels, width, height } = decodeRadiance(bytes);
  assert.equal(width, 16);
  assert.equal(height, 8);
  for (const [x, y, label] of [[8, 0, 'top'], [8, 7, 'bottom'], [0, 4, 'positiveZ'], [15, 4, 'positiveZ'],
    [4, 4, 'negativeX'], [8, 4, 'negativeZ'], [12, 4, 'positiveX']]) {
    const [r, g, b, e] = markers[label];
    const index = (y * width + x) * 4;
    const expected = [r, g, b].map(c => (c + 0.5) * 2 ** (e - 136));
    assert.deepEqual([...pixels.slice(index, index + 4)], [...expected, 1], label);
  }
});

test('modern literal and repeat packets interleave channels, including a 128-byte literal', () => {
  const row = [2, 2, 0, 128, 128, ...Array.from({ length: 128 }, (_, i) => i),
    255, 32, 1, 64, 129, 0, 255, 128, 255, 129, 129, 130];
  const { pixels } = decodeRadiance(panorama(128, repeat(row, 64)));
  assert.deepEqual([...pixels.slice(0, 4)], [0.5 / 128, 32.5 / 128, 0.5 / 128, 1]);
  assert.deepEqual([...pixels.slice(-4)], [127.5 / 64, 64.5 / 64, 128.5 / 64, 1]);
});

test('legacy repeats support a zero low byte and never reference a previous scanline', () => {
  const row = [128, 32, 32, 129, 1, 1, 1, 0, 1, 1, 1, 1, 0, 0, 0, 0];
  const { pixels } = decodeRadiance(panorama(258, repeat(row, 129)));
  assert.equal(pixels[256 * 4], 128.5 / 128);
  assert.equal(pixels[257 * 4], 0);
  invalid(panorama(4, [...flat, ...flat, 1, 1, 1, 4]), /legacy/);
  invalid(panorama(2, [128, 32, 32, 129, 1, 1, 1, 2]), /legacy/);
});

test('header, format, primaries, orientation and allocation limits', () => {
  invalid(panorama(2, flat, { magic: '#?PNG' }), /Radiance/);
  invalid(panorama(2, flat, { fields: '# no format' }), /Missing/);
  for (const fields of ['FORMAT=32-bit_rle_xyze', format + '\n' + format]) {
    invalid(panorama(2, flat, { fields }), /format/);
  }
  invalid(panorama(2, flat, { fields: format + '\nPRIMARIES=.64 .33 .3 .6 .15 .06 .3 .3' }), /primaries/);
  for (const resolution of ['+Y 1 +X 2', '-Y 1 -X 2', '+X 2 -Y 1', '-Y 1 +X 2 extra']) {
    invalid(panorama(2, flat, { resolution }), /orientation/);
  }
  for (const resolution of ['-Y 0 +X 0', '-Y 1 +X 4', '-Y 1025 +X 2050', '-Y 1 +X ' + '9'.repeat(400)]) {
    invalid(panorama(2, flat, { resolution }), /2:1/);
  }
  invalid(panorama(2, flat, { fields: 'x'.repeat(radianceLimits.headerBytes) }), /oversized/);
  invalid(new Uint8Array(radianceLimits.fileBytes + 1), /16 MiB/);
  invalid(panorama(2, flat, { fields: '#\0\n' + format }), /ASCII/);
});

test('invalid scanlines, incomplete files, trailing bytes and radiance outside half range', () => {
  const bytes = compassPanorama();
  for (let i = 0; i < bytes.length; i++) invalid(bytes.subarray(0, i), /./);
  invalid(panorama(8, [2, 2, 0, 7]), /width/);
  for (const code of [0, 9, 137]) invalid(panorama(8, [2, 2, 0, 8, code, 1]), /length/);
  invalid(panorama(8, [2, 2, 0, 8, 8, 1]), /Truncated/);
  invalid(panorama(2, [...flat, 0]), /Unexpected/);
  for (const e of [1, 145, 255]) invalid(panorama(2, [128, 128, 128, e, 0, 0, 0, 0]), /range/);
  const { pixels } = decodeRadiance(panorama(2, [255, 0, 0, 144, 128, 128, 128, 104]));
  assert.equal(pixels[0], 65408);
  assert.equal(pixels[4], 2 ** -24);
});

test('maximum dimensions use 16 MiB of decoded pixels', () => {
  const row = [128, 64, 32, 132, 1, 1, 1, 255, 1, 1, 1, 7];
  const bytes = panorama(2048, repeat(row, 1024));
  const { pixels } = decodeRadiance(bytes);
  assert.equal(pixels.byteLength, 16 * 1024 * 1024);
  assert.equal(pixels.at(-4), 128.5 / 16);
});
