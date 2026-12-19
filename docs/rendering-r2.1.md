# R2.1 — Environment assets

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment architecture](rendering-r2.0.md)

## R2.1.0 — Radiance import contract

The [TypeScript decoder](../src/Environment/Radiance.ts) accepts a byte view of one Radiance HDR panorama. It has no editor, DOM or GPU dependencies. The editor import command and the server endpoint arrive in subsequent milestones.

- `validateRadiance(bytes)` reads the entire payload and returns importer version 1, width and height. It uses one interleaved RGBE scratch row of at most 8 KiB. Use this operation before persisting an upload. Server validation must run independently of client checks.
- `decodeRadiance(bytes)` runs the same checks and also returns `pixels`, a row-major native `Float16Array` of linear sRGB RGBA with alpha one. The first pixel is top left. Each row uses width × 8 bytes. Maximum decoded output is 16 MiB. Keep the original file for storage and reimport. Neither call modifies the input.
- Both operations throw `RadianceError` on invalid input. Check file size before buffering a file in the later upload and import paths. Limit the encoded file to 16 MiB and the ASCII header including resolution to 16 KiB. Validate dimensions before allocating pixel storage.

### Supported files

Accept `#?RADIANCE` or `#?RGBE`, one `FORMAT=32-bit_rle_rgbe` declaration, a blank line and `-Y height +X width`. Accept LF and CRLF. Require positive dimensions with width exactly twice height, up to 2048 × 1024. Treat the image as equirectangular. Do not flip rows or apply a transfer function. Reject XYZE, other orientations, concatenated images and trailing bytes.

The working space is linear sRGB. Accept matching explicit chromaticities within 0.0001 per coordinate. Assume sRGB for missing primaries and ImageMagick's eight-zero placeholder. Reject other declared primaries until color conversion is available. Preserve stored radiance without applying EXPOSURE, GAMMA or COLORCORR header metadata. The original bytes retain those fields.

Follow [Radiance scanline and color reconstruction](https://raw.githubusercontent.com/LBNL-ETA/Radiance/master/src/common/color.c). Support interleaved flat pixels, legacy repeats within a row and four-channel scanline RLE for widths of at least eight. Reject missing data, incorrect scanline widths, zero-length modern packets and overruns. Exponent zero means black. Otherwise reconstruct each channel as `(mantissa + 0.5) × 2^(exponent − 136)`. The bounded byte fields yield finite numbers. Reject values above 65504 and positive values that would round to half-float zero. Retain representable subnormal values and highlights above one.

### Verification

Run `npm run test:hdr` with Node 24. The same suite runs first in `npm run test:rendering`. The [tests](../tests/rendering/radiance.test.mjs) cover exact numeric output, cropped byte views, size limits, packet boundaries, every truncated prefix of the compass image and a full-resolution decode. An independent ImageMagick 64 × 32 white-to-black gradient decoded to 1.00390625 at the top and zero at the bottom.

Reuse the [generated compass panorama](../tests/rendering/fixtures/radiance.mjs) for R2.1.4. The red top is +Y and green bottom is −Y. Across the equator the labels run from the bright gold +Z seam through blue −X, cyan −Z and magenta +X back to gold +Z. Compare both sides of the seam and sample the center of each cube face before display conversion.
