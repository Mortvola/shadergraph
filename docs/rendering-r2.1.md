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

## R2.1.1 — Server storage and API

The sibling `game-server` repository adds migration `1732487084682_environments`. Apply it with `node ace migration:run` in the server repository when deploying the API. The migration creates project-owned environments and a nullable, indexed `scenes.environment_id` foreign key. Existing scenes begin unassigned. Scene assignment, intensity, yaw and background controls remain in R2.2. The scene assignment endpoint must enforce project ownership when added.

### Editor integration contract

| Request | Result |
| --- | --- |
| `POST /api/environments?parentId=<folderId>` | Send a multipart field named `file` with a .hdr filename. Returns a folder item of type `environment`. Its `id` identifies the entry. Use `itemId` for the asset endpoints below. |
| `GET /api/environments/:id` | Returns `id`, `projectId`, `name`, `width`, `height`, `importerVersion` and `revision`. The storage filename stays private. |
| `GET /api/environments/:id/file` | Streams the original bytes as application/octet-stream. A missing record or source returns 404. |
| `PATCH /api/environments/:id` | Accepts only a nonempty name of up to 255 characters. Updates the folder listing and returns metadata. |
| `DELETE /api/environments/:id` | Deletes an unused environment and its folder entry. A referencing scene blocks deletion with 409. |

Use the existing folder API for listing, same-project moves, rename and deletion by entry ID. Creating an environment through the generic folder item endpoint is prohibited. Upload requires a folder belonging to a project. The server derives project ownership from its ancestors. Invalid HDR content, malformed parent IDs and unsupported metadata edits return 422. The multipart parser may reject oversized requests before the importer runs.

The upload handler checks the file size before reading the temporary file. It validates the complete RGBE stream independently of the client. To keep both repositories buildable independently, the server carries a byte-identical copy of the editor's Radiance module at `app/services/Radiance.ts`. Synchronize it from `src/Environment/Radiance.ts` when changing the contract. The integration suite checks equality. The server uses only the validation path.

Each import receives a unique storage path under `uploads/environments` and content revision 1. Renaming or moving preserves that revision. Source replacement is outside this milestone. The asset and folder records commit together. Failed transactions remove the uploaded file or queue a retry. Successful deletion queues cleanup in the same transaction as the record removal. Rolling back this migration drops scene assignments and environment records and queues the files for cleanup.

### Verification

Run `npm run test:environments` from the editor with the sibling server and PostgreSQL tools available. The [integration tests](../tests/scene-history/environments.test.mjs) use disposable PostgreSQL and an isolated upload directory. They cover validator parity, rejected imports, failed folder association, metadata, original bytes, project boundaries, rename, scene references, deletion through both endpoints, cleanup and existing texture and model uploads. Run `npm run test:scene-history` for the wider regression suite.

On December 18, 2026 all four integration tests and 187 scene-history tests passed. A separate disposable database check rolled back the migration with a populated environment, verified folder removal and the cleanup queue, then reapplied the migration.

## R2.1.2 — Editor integration

Open a project with the R2.1.1 server migration installed. Select the destination folder, then choose **Project → + → Import environment...**. Select a Radiance `.hdr` panorama matching the R2.1.0 contract. The editor checks the extension and size before reading the file, validates the full image locally and uploads the original file. Invalid images show an import error. The server repeats validation before storage.

The imported item has a globe icon and becomes the current selection. The Inspector shows the name, format, dimensions, projection, color space, content revision and importer version. Metadata loads on selection. Repeated requests share the pending read. If loading fails, use **Retry**. The [project item](../src/Project/Types/EnvironmentProjectItem.ts) caches metadata independently of the editable folder name. Metadata requests remain separate from the [preview](#r215--environment-asset-preview), which acquires the cubemap when open.

Press Enter on a focused item to rename it, drag it to another folder in the same project, or choose **Delete** from its context menu. Reopen the project to verify the folder and name. A reference conflict leaves the item in place. Preview starts in R2.1.5 and scene assignment in R2.2.

Run `npm run test:environments` with Chrome available. The [browser test](../tests/inspector/environment.jsx) uses the Project and Inspector panels with a disposable server and database. It covers a truncated file, valid import, automatic selection, read-only metadata, rename, drag and drop, reopen, a simulated metadata failure, retry and deletion. It checks that invalid inputs cause no upload and that only an active preview requests the HDR file.

## R2.1.3 — GPU resource management

The [environment manager](../src/Environment/EnvironmentManager.ts) owns active jobs and GPU allocations. The [source loader](../src/Environment/EnvironmentSource.ts) connects the existing HTTP client and RGBE decoder to an injected preparation function. R2.1.4 will supply the upload and conversion stage. R2.1.3 leaves the Project panel, Inspector and render loop unchanged.

### Consumer lifecycle

- Create one shared manager for the preparation stage with `createEnvironmentManager(prepare)`. Acquire a lease per consumer with the asset ID, content revision, filter version and cube face resolution. Copy those fields from the selected source and processing settings. Names, intensity and rotation do not affect sharing.
- Read `lease.state` immediately and again on change notifications. The states are waiting for a device, loading, ready, error and released. A ready lease exposes the prepared resource. Clear dependent bindings when the lease leaves ready. A new subscriber to an existing entry can use its current state immediately. A shared failure remains visible until an owner calls `retry()` or the device changes.
- Release the previous lease on selection change, project close or preview disposal after submitting any commands that use its resources. Release is idempotent. The final release removes the entry immediately, aborts the HTTP request and invalidates the job. Late completions cannot publish into a newer entry. Dispose the shared manager only when retiring the entire preparation stage.
- [GPU notifications](../src/Renderer/Gpu.ts) cover initial acquisition, loss and replacement. Existing owners wait through device loss and reload from source when a new device becomes available. The renderer remains responsible for obtaining a device. No per-frame polling or automatic retry loop is required.

### Preparation contract

Only one active preparation runs per device. The source loader checks cancellation before decoding and before dispatching preparation. Synchronous scanline decoding runs to completion once started. Treat the decoded pixels as temporary and avoid capturing them in the returned resource. Check `build.signal` after asynchronous work and before submitting GPU commands.

Use `build.allocate(bytes, lifetime, create)` for each destroyable GPU allocation. Supply the full logical byte count including mip levels, array layers and padding. Mark scratch resources temporary and shared results resident. Submit preparation work before returning. The [memory tracker](../src/Environment/EnvironmentMemory.ts) retires scratch at completion, resident allocations at last release and both on failure. Destruction follows queue settlement, including rejected completion on device loss.

The [R2.0 limits](rendering-r2.0.md#ownership-and-proposed-memory-limits) apply across managers on a device. The 24 MiB resident check covers live resources. The 64 MiB peak check includes scratch and pending destruction. Over-budget requests fail before the allocation callback runs. Existing owners keep their resources. Retry after release or lower the requested resolution. The usage snapshot reports current resident, total allocated and high-water bytes. Counts exclude browser and driver overhead.

### Verification

- `npm run test:hdr` runs the decoder and [controlled lifecycle tests](../tests/rendering/environment-manager.test.mjs). These cover request identity, independent owners, serialization, cancellation, stale success and failure, retries, partial cleanup, queue rejection, allocation limits and device changes.
- `npm run test:environments` adds a [WebGPU check](../tests/rendering/environment-source.mjs) in isolated Chrome. It uses the disposable server's compass file, a real GPU buffer and a device replacement. Two owners must share the download and prepared buffer. The remaining owner must acquire a fresh resource after replacement. The test also simulates an interrupted request and a missing source.
- `node tests/rendering/run.mjs` exercises existing geometry, shader and Standard PBR behavior.

## R2.1.4 — Cubemap conversion

[EnvironmentCube](../src/Environment/EnvironmentCube.ts) supplies the first production preparation stage. Use `environmentCubes.acquire(metadata, changed)` for each consumer. A ready lease exposes a cube texture view and the face resolution. Release the lease after submitting the last commands that use the view. The R2.1.5 preview uses this lease while it is open.

The default face size is one quarter of the panorama width rounded up. An explicit resolution from 1 to 512 can override it. The shared manager keys the result by asset ID, revision, resolution and filter version 1. Compilation is shared per device, with a fresh attempt after failure. Device replacement rebuilds live leases.

The importer supplies linear RGBA16F pixels in top-to-bottom order. A temporary 2D texture receives those bytes directly. A single compute dispatch writes all six layers of the resident RGBA16F texture in WebGPU order (+X, −X, +Y, −Y, +Z, −Z). Each invocation maps a face texel center to a world direction. The panorama center faces −Z. Longitude increases toward +X and wraps at +Z. Latitude clamps at the poles. At an exact pole the shader uses the central meridian. Filtering is bilinear in linear light. The result contains only mip level zero. R2.4 adds roughness filtering.

| Source | Face | Temporary | Resident | Conversion peak |
| --- | --- | ---: | ---: | ---: |
| 1024 × 512 | 256 × 256 | 4 MiB | 3 MiB | 7 MiB |
| 2048 × 1024 | 512 × 512 | 16 MiB | 12 MiB | 28 MiB |

These logical GPU sizes cover one environment with no other allocations in flight. The manager retires the temporary upload after queue completion. No conversion is scheduled on unchanged frames.

### Verification

Run `npm run test:environments` with Chrome and the sibling server. The [cubemap test](../tests/rendering/environment-cube.mjs) uploads five generated HDR files to the disposable project and reads the converted results through a cube sampler. Direction-encoded RGB checks 98 world directions across faces, edges and corners. An asymmetric wrap fixture checks interpolation across the +Z seam. The compass covers poles and cardinal directions at an odd face size. Constant 1K and 2K panoramas check highlights above one, face resolution and allocation accounting.

The test checks one upload per shared pair of leases, one pipeline compilation across sizes, a 28 MiB peak, retirement after release and successful sampling on a replacement GPU device. Run `npm run test:hdr` for decoder and manager tests.

## R2.1.5 — Environment asset preview

Select an environment in the Project panel. The [Inspector preview](../src/Inspector/EnvironmentPreview.tsx) opens above the metadata. It works without a scene or camera.

| Control | Behavior |
| --- | --- |
| Panorama | Show the entire 2:1 environment. Drag horizontally or scroll to rotate around the horizon. |
| Perspective | Look around with a 90° horizontal field of view. Drag or use two-finger scrolling for yaw and pitch. |
| Exposure | Adjust brightness from −10 to +10 EV in tenths of a stop. |
| Reset | Restore the forward direction and 0 EV while keeping the current projection. |
| Expand | Open a larger preview. Close it with the X button or Escape. Orientation, exposure and the active lease survive the size change. |
| Preview disclosure | Collapse to release the lease and stop pending work. Reopening starts from the default view. |

The [WebGPU renderer](../src/Environment/PreviewRenderer.ts) samples the same linear cubemap used for environment work. It scales radiance by two raised to the selected EV, applies per-channel Reinhard tone mapping and encodes the result for an sRGB canvas. This display transform is local to the preview. Navigation, mode and exposure changes leave the asset, scene, history and database untouched.

The preview coalesces changes into an animation frame on demand. A resize redraws at the display pixel ratio up to 2048 pixels wide. An unchanged preview submits no frames. Switching selections or closing the preview cancels pending draws, releases the uniform buffer and canvas context, and returns the cubemap lease. Loading and error messages appear within the preview. Retry leaves the metadata available.

Run `npm run test:environments` for the [Inspector browser checks](../tests/inspector/environment.jsx). They read rendered pixels, compare modes and exposure, exercise drag, wheel, reset, expansion and retry, and check for idle submissions, duplicate downloads, unexpected writes and retained resources.

## R2.1.6 — Regression and performance

Run `npm run test:hdr` and `npm run test:environments`. The integration suite uses the sibling server, temporary PostgreSQL storage, an isolated upload directory and Chrome with WebGPU. Generated fixtures cover the supported resolutions without network access. To include a real file and write a report, download [Poly Haven’s Lebombo 2K HDR](https://polyhaven.com/a/lebombo) and run the following command.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/environments.json npm run test:environments
```

### Regression coverage

- The [storage tests](../tests/scene-history/environments.test.mjs) verify import, rename, folder moves, reopening, deletion and reference protection. They also copy the stored bytes into a second project. Both entries have their own asset IDs and files. Renaming the copy leaves the original unchanged and deleting the original preserves the copy. A future project duplication command will also need to remap scene references.
- [Source tests](../tests/rendering/environment-source.mjs) cover cancellation, a missing file, a corrupt header, an interrupted response body and successful shared retry. [Conversion tests](../tests/rendering/environment-cube.mjs) force an upload failure after both textures are allocated, verify retirement, then retry. Replacement devices rebuild live leases.
- The [browser benchmark](../tests/performance/environments.jsx) opens each project, loads metadata and alternates the selected Inspector entry across projects for six rounds. It checks source identity, exact preparation counts, per-selection memory, idle behavior, interaction draws and destruction. Only the test bundle instruments decoding and WebGPU calls. Timing observations have no pass threshold.

The WebGPU rendering suite passed its shader and Standard PBR checks. The read-only Music Room comparison matched projects 14 and 17 across 1,244 objects, 132 materials, 101 textures and three shaders.

### Preview resource lifetime

An initial resize notification caused a second draw at the same size. The preview now skips an unchanged view at the same pixel dimensions. Across 18 selections, 20 wheel events and 20 exposure edits, draws fell from 76 to 58. Twenty idle animation frames produced zero submissions. Each selection downloaded, decoded, uploaded and converted once. There were no extra preparations during interaction.

All 36 textures and 18 preview uniform buffers were destroyed. The largest upload used 16 MiB of decoded pixels and 16 MiB of temporary GPU texture storage. The 12 MiB resident cube brought the logical GPU peak to 28 MiB. Both resident and allocated bytes returned to zero on unmount. The ledger excludes the 16-byte preview uniform, canvas storage and driver overhead.

### Load and interaction costs

[Recorded results](../tests/performance/rendering-r2.1.6.json) on Apple M1, Metal 3, headless Chrome 159, local API and a 355 × 178 preview. The first column of timings describes each source's first selection. Only the first 1K selection includes cold pipeline setup. Other columns are medians over five returns to each source, in milliseconds.

| Source | First preview | Download | Decode | Upload call | Conversion through queue drain | Repeat preview |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Generated 1K | 85.2 | 2.8 | 9.6 | 0.1 | 1.8 | 18.4 |
| Generated 2K | 68.1 | 2.6 | 38.2 | 1.1 | 6.2 | 52.4 |
| Lebombo 2K | 102.1 | 18.9 | 47.6 | 1.1 | 5.9 | 85.3 |

Download includes reading the body into memory. Upload measures the host call to `writeTexture`. Conversion includes encoding, pending upload work and waiting for the queue after compute submission. Preview measures selection through the first completed draw with metadata already loaded. These elapsed times include browser scheduling. Use GPU timestamps for isolated shader costs.

Wheel-to-completion latency was 17.6 ms median and 18.6 ms p95. Exposure changes took 17.7 ms median and 18.4 ms p95. The largest remaining load cost is synchronous decoding. Lebombo reached 58.2 ms p95 on repeat selections. Investigate moving decode and validation to a worker with transferable buffers before raising the resolution limit or introducing frequent environment changes. Keep cancellation and the single-job memory limit intact.
