# R2.3 — Diffuse image-based lighting

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [R2.0 architecture](rendering-r2.0.md) · [R2.2 playback baseline](rendering-r2.2.md#r224--regression-and-performance)

## R2.3.0 — Design and acceptance criteria

This milestone defines the contract and supplies a [CPU reference](../tests/rendering/diffuse-reference.mjs) for later GPU comparisons. R2.3 targets opaque PBR pixels in Scene and Output. Specular reflections follow in R2.4 and the visible background in R2.5.

### R2.3.1 — Diffuse cube preparation

Store linear sRGB irradiance divided by π in a 32 × 32 × 6 RGBA16F cube with one level and alpha one. For a unit normal N and radiance L from direction D, integrate over the sphere.

```text
Eπ(N) = ∫ L(D) max(N·D, 0) dΩ / π
```

Use a deterministic two-pass compute filter on the existing radiance cube. This avoids missing a small bright texel between sparse samples. Reuse [the conversion face directions](../src/Environment/EnvironmentCube.ts) and sample texel centers. Keep yaw, intensity and material properties out of preparation.

1. For a face of width S use B = min(S, 32) bins per axis. Bin i covers integer texels from floor(i S/B) up to, excluding, floor((i+1) S/B). Read each source texel once through a 2D array view. Accumulate RGB times solid angle, total solid angle and direction times solid angle in float32. Normalize the accumulated direction. Store two vec4f values per bin, at most 192 KiB of temporary storage.
2. For each output direction N, multiply each bin's integrated RGB and solid angle by max(N·D, 0) using the bin direction D. Divide the RGB sum by the weighted solid angle sum. This discrete normalization preserves uniform radiance across faces. Clamp only for half-float roundoff at the representable endpoints [0, 65504]. The maximum is 6,144 bins per output texel. Measure this cost separately from conversion and playback.

For texel corners in face coordinates [−1, 1], the exact solid angle is the rectangle difference of A(x,y) = atan2(xy, √(1+x²+y²)). The CPU reference uses this directly. For GPU accumulation use the midpoint weight 4 / (S² (1+x²+y²)^(3/2)) at the texel center to avoid cancellation in float32 for small texels. Check odd and small faces against the exact integral. The GPU uses exact corner differences below 32 texels per face edge and midpoint weights otherwise.

### Ownership and simultaneous consumers

Extend the existing [device manager](../src/Environment/EnvironmentManager.ts) and [allocation ledger](../src/Environment/EnvironmentMemory.ts). Publish the radiance and diffuse views together under one lease. The combined filter uses version 2. The key includes device, asset ID, revision, effective face resolution and filter version. Views of the same asset share the pending job and both textures, including a preview opened first. This trades one small diffuse build on preview-only use for a single lifetime and no second upload on assignment.

| Resident allocation | Bytes |
| --- | ---: |
| 512² radiance and 32² diffuse | 12,632,064 |
| 256² radiance and 32² diffuse | 3,194,880 |
| Both sets | 15,826,944 |
| Two full sets | 25,264,128 |

Two full sets exceed the 24 MiB resident limit by 96 KiB. Keep the 64 MiB peak limit including the transient panorama, bins and resources awaiting retirement. The scene's 16-byte uniform remains separate.

- Reuse an existing automatic selection for the same asset and revision first. For a new automatic request, reserve both textures together, accounting for queued jobs. Prefer ceil(panorama width / 4). If that size exceeds the resident budget, try a maximum of 256 per face and indicate reduced resolution in the preview or scene diagnostic. Keep the 32² diffuse output. Explicit resolution requests remain exact.
- If neither fits, return a retryable budget diagnostic. Preserve existing owners and never evict a live texture. The first owner may be a preview. Keep a reduced selection stable through playback until its last owner releases it. Reconsider quality on fresh acquisition. Do not serialize the selection.
- Release reservations on failure, cancellation and device loss. Retire allocations after the last submitted use. Reject stale completions, rebuild active leases on device replacement and return to direct lighting while unavailable. Recheck the budget when R2.4 adds specular mips.

#### R2.3.1 implementation and measurements

[EnvironmentCube](../src/Environment/EnvironmentCube.ts) submits conversion and both [diffuse passes](../src/Environment/DiffuseCube.ts) in one command buffer. On successful validation, the shared resource exposes the radiance view as `view` and the diffuse view as `diffuse`. The preview still samples radiance. Scene lighting consumes the diffuse view starting in R2.3.2.

[Manager tests](../tests/rendering/environment-manager.test.mjs) cover reservations before device creation, cancellation, failure, shared device limits and recovery. [WebGPU tests](../tests/rendering/environment-cube.mjs) compare the actual radiance texels integrated on the CPU against the filtered result. They cover constant black, white and HDR on every output texel, a directional gradient, tiny and odd faces, a seam-crossing patch, cancellation after submission, upload failure, retry and device replacement. With two distinct 2K assets, either acquisition order gives the first 512² faces and the second 256² faces. A second automatic owner shares the reduced pair until release. An explicit 512² request fails while over budget and succeeds on retry after release.

[Recorded preview results](../tests/performance/rendering-r2.3.1.json) used headless Chrome 159 on Apple M1, Metal 3. The test cycled six times through generated 1K and 2K panoramas and the 2K Lebombo HDR. It recorded 18 uploads for 18 selections and zero idle submissions. All 54 textures and 36 buffers were destroyed. Peak tracked memory was 28.234375 MiB for one 2K build, including 48 KiB of resident diffuse data and 192 KiB of temporary bins. Both allocated and resident bytes returned to zero.

| Lebombo 2K GPU pass | First selection (ms) | Five repeat selections, median (ms) |
| --- | ---: | ---: |
| Panorama conversion | 0.524 | 0.524 |
| Reduction | 1.769 | 1.114 |
| Convolution | 5.439 | 4.063 |

These are GPU timestamps for asset preparation. The benchmark reads them after the preview draw when the device supports timestamp queries. End-to-end repeat preview time was 85.5 ms median, including 50.8 ms median CPU decoding. Changing lighting intensity or rotation leaves both maps intact.

Run `npm run test:hdr` and `npm run test:environments` for generated fixtures. To repeat the preview measurements with the same real asset, use the [R2.1 Lebombo fixture](rendering-r2.1.md) and a local output path.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/r231-gpu.json npm run test:environments
```

### R2.3.2 — Deferred lighting

Assign an HDR environment in the Scene Inspector to illuminate opaque PBR surfaces in Scene and Output. To see the contribution clearly, start with a nonmetallic Standard PBR material, disable the direct lights and compare intensity zero with a low positive value. Rotate a panorama with directional variation to move the illumination. Pure metals receive no diffuse contribution. The background stays unchanged.

[CombinePass](../src/Renderer/RenderPasses/CombinePass.ts) creates its environment shader and pipeline variants on first use. Both ordinary and coated PBR share one bind group at index 2 with a linear sampler, diffuse view and the scene's existing settings uniform. Changing intensity or rotation updates the uniform in place. A replacement binding creates a new group. Missing, loading, failed and released assets use the direct-only pipeline. Legacy lit, unlit, isolated previews and shadow diagnostics retain their existing paths. No extra G-buffer attachment or per-material binding is needed.

Use the unpacked shading normal N in view space. Compute V as normalized negative view position for perspective and +Z for orthographic, as in shadePbr. Transform N by the inverse view matrix with w = 0 and normalize. Apply inverse world +Y yaw using the existing uniform cosine c and sine s. At +90° yaw, world −Z looks up +X. Use a level-zero cube sample.

```text
D        = (c Nx − s Nz, Ny, s Nx + c Nz)     using the world normal
v        = saturate(N·V)                       using view-space vectors
F        = surface.f0 + (1 − surface.f0) (1 − v)^5
T        = (32/35) (1 − coatFresnel(v))
weight   = mix(1, T, surface.coverage)
indirect = Eπ(D) × surface.diffuse × (1 − F) × weight × AO × intensity
output   = displayP3(directDiffuse + directSpecular + indirect)
```

Return zero indirect for v ≤ 0, zero intensity or full occlusion. Use the [existing surface](../src/Renderer/shaders/functions/pbr.ts) after decal blending. It already includes the nonmetal fraction in diffuse and metallic interpolation in F0. Apply neither factor twice. Eπ already contains the Lambert division. Use unfiltered albedo alpha for ordinary AO and decoded fields.base.z for coated AO. Direct light receives no AO multiplier.

View-angle Schlick Fresnel approximates the integrated base response. For clear coat, incoming transmission averaged over a uniform cosine-weighted hemisphere is ∫₀¹ 2u (1 − coatFresnel(u)) du = 32/35. Multiply by outgoing transmission on the covered fraction only. This is an approximation for directional environments. Coat roughness affects the future specular response. Apply intensity last with a finite float32 overflow guard for extreme settings. Retain HDR above one until the existing display conversion.

The [diffuse shader](../src/Renderer/shaders/functions/environmentLighting.ts) scales extreme intensities by a power of two before multiplication. This avoids a reciprocal that can underflow at maximum float32 intensity. The [deferred shader](../src/Renderer/shaders/deferredCombine.ts) adds indirect light once after the direct-light loops and before the existing Display P3 conversion.

Run `npm run test:environments` for [GPU pixel comparisons](../tests/rendering/diffuse-lighting.mjs) and [playback resource checks](../tests/performance/scene-environments.mjs). The pixel fixture supplies controlled G-buffer values to the production pass with a directional HDR gradient and no direct lights. It checks the pre-bloom Display P3 result against the CPU reference, including signed yaw, zero and maximum intensity, metallic, both AO layouts and clear coat. The playback fixture counts pipeline and bind group creation on unchanged and edited frames. Both unassigned Music Room projects matched the original image hashes, batch counts and uploads in both camera orders.

### R2.3.3 — Correctness checks

Run `npm run test:hdr` for the CPU references, decoder and resource manager. Run `npm run test:environments` for WebGPU readbacks and recovery, and `node tests/rendering/run.mjs` for material and shader regressions. The following checks passed in headless Chrome with WebGPU.

- **Filtering.** The [cube tests](../tests/rendering/environment-cube.mjs) integrate actual source texels to isolate filtering from panorama conversion. They check every output texel for constant black, white and colored HDR. For directional radiance the analytic mean of 1 + D is 1 + 2N/3. Axes, edges and corners match within 0.01. A bright seam patch on an odd face size agrees with the full integral within 5% of peak plus 0.001. The suite includes tiny and maximum resolutions, cancellation, sharing, reduced resolution in both acquisition orders and retirement.
- **Linear response.** The [linear readback test](../tests/rendering/diffuse-linear.mjs) bypasses the final Display P3 conversion in the test bundle only. The [one-pixel fixture](../tests/rendering/diffuse-pass.mjs) supplies known G-buffer values to the deferred pass. Linear RGB must agree with the CPU reference within the larger of 0.001 and 0.2% per channel. A white dielectric under unit radiance gives 0.96 at normal incidence and 3.84 at intensity four. Pure metal gives zero. Tests include fractional metallic, both occlusion layouts, partial and full coat, and grazing angles.
- **Orientation.** Distinct cube face colors verify signed quarter turns, a full revolution and cancellation between camera and environment rotation. Translated perspective and orthographic cameras sample the same world direction. The off-axis test separately checks the view vector used for Fresnel.
- **Direct lighting and compatibility.** Two directional lights use separate color channels. A controlled depth map shadows only the first. Indirect light adds once in both cases. Half occlusion halves only the indirect term and zero intensity preserves the direct result. Legacy shading, checkerboard previews and cascade diagnostics retain their previous output. The [material lab](../tests/rendering/standard-pbr-maps.mjs) disables direct lighting and compares rendered Standard PBR and custom graph spheres under a directional cube. Flat normal maps preserve the image, tilted maps change shading and the legacy lit and unlit swatch centers stay unchanged.
- **Recovery.** The [runtime test](../tests/rendering/scene-environment.mjs) checks rendered output across asset swaps, failure, retry, revision change and device replacement. It exposed stale bind group layouts and disabled shadow bindings from the old device. The renderer now clears these caches on device invalidation. The test recreates the deferred pass on the replacement device and checks that the rebuilt environment produces the original pixel. Full editor recovery with every viewport and material open is outside this test.

### R2.3.4 — Visual and performance review

Open **The Music Room — Diffuse Environment Study** (local project 18, scene 257) in Output. The saved camera is Reference Photo. The [copy audit](../tests/performance/room-copy.mjs) compares the hierarchy, components, materials, shaders and texture contents to the PBR Study after resolving independent IDs. The copy preserves all 1,244 objects, 2,425 components, 132 materials, 101 textures, three shaders, camera transforms and direct lights. Its only added asset is the [R2.1 Lebombo 2K HDR](rendering-r2.1.md). The original rooms remain unassigned.

#### Photo comparison

The saved settings are **0.12 intensity, 45° rotation, Default background**. All three cameras use the same lighting. Comparing 12 candidates showed why tuning the intensity matters here. At 1 the table became too bright and orange across rotations. At 3 the rug washed out. At lower intensities turning to −90° brightened the piano too much. The 45° setting kept the case dark while opening up the floor and furniture shadows.

| Reference | Direct only | Diffuse enabled | Observations |
| --- | --- | --- | --- |
| IMG_6756 | [View 1](rendering-comparisons/surfaces-room-1.webp) | [View 1](rendering-comparisons/diffuse-room-1.webp) | The tabletop and carpet are closer to the warm photo. The carpet is still dark. |
| IMG_6757 | [View 2](rendering-comparisons/surfaces-room-2.webp) | [View 2](rendering-comparisons/diffuse-room-2.webp) | More detail comes through in the inlay, drawer fronts and legs. Brass still lacks bright highlights. |
| IMG_6761 | [View 3](rendering-comparisons/surfaces-room-3.webp) | [View 3](rendering-comparisons/diffuse-room-3.webp) | The opposite corner was photographed at a different time. The cooler light from the blinds and the window reflection on the table are missing. |

As a spot check, resize view 1 and the photo to 640 × 480 and average 21 × 21 sRGB patches. At (361,344) the tabletop changed from (80,49,26) to (100,61,32) against (103,66,36) in the photo. At (153,364) the carpet changed from (79,69,55) to (99,84,65) against (116,100,78). Framing and camera exposure limit these comparisons. The photos and HDR remain external.

Global diffuse lighting leaves the shadows fairly even and legacy materials unchanged. Test rough wood, clear coat and brass in R2.4. The global panorama can supply highlights, but reproducing this room's window in the tabletop requires a local reflection source. Revisit that in R2.6 and assess the third photo separately under cooler daylight.

#### Measurements

Apple M1, 8 GiB, Metal 3, Chrome 159, 1400 × 1050. The [original room checks](../tests/performance/rendering-r2.3.4-room.json) reproduced the saved WebP hashes, 230 and 244 draws respectively, and baseline upload counts in both camera orders. [Original room playback](../tests/performance/rendering-r2.3.4-playback.json) recorded callback p95 of 16.7–16.8 ms and host p95 of 1.6–2.8 ms across 2,160 callbacks. None exceeded 25 ms.

The [paired study](../tests/performance/rendering-r2.3.4.json) disabled the renderer binding locally while keeping the prepared maps resident. One browser ran off then on in camera order 1–3. A fresh browser ran on then off in order 3–1. Both orders reproduced the same inputs and captures. Every disabled view matched the PBR Study. Each variant used 244 draws and 734 warm writes totaling 191,604 bytes, including 185,440 instance bytes.

Each cell gives GPU median / p95 in ms from 21 timestamps per view and mode. The lighting pass is included in the frame.

| Order and camera | Frame off | Frame on | Lighting off | Lighting on |
| --- | ---: | ---: | ---: | ---: |
| Forward 1 | 12.19 / 15.07 | 11.93 / 15.53 | 11.01 / 13.83 | 11.01 / 14.62 |
| Forward 2 | 11.86 / 15.47 | 13.24 / 15.93 | 10.49 / 13.83 | 11.80 / 13.83 |
| Forward 3 | 12.71 / 15.07 | 11.01 / 15.14 | 10.95 / 13.37 | 9.90 / 13.37 |
| Reverse 3 | 11.86 / 15.60 | 12.12 / 15.60 | 10.22 / 14.42 | 11.14 / 14.22 |
| Reverse 2 | 14.16 / 15.86 | 13.17 / 16.06 | 12.58 / 14.94 | 11.60 / 15.20 |
| Reverse 1 | 11.93 / 16.45 | 12.58 / 14.88 | 10.62 / 14.75 | 11.14 / 13.63 |

The largest paired increase in lighting median was 1.31 ms, within the [2 ms allowance](rendering-r2.0.md#proposed-performance-checks-for-r28). The sign changed between runs on camera 2. These short samples cannot establish a precise incremental cost. The worst enabled frame p95 left only **0.61 ms** at 60 Hz. Repeat this comparison early in R2.4 before adding further samples to the lighting pass.

- **Playback.** After 30 warmup frames per condition, 12 × 180 callbacks yielded interval p95 of 16.7–16.8 ms, host submission p95 of 2.0–2.3 ms and final queue drains of 8.4–11.5 ms. No interval exceeded 25 ms.
- **First use.** The environment was ready 1.79–2.01 s after starting room load, including scene and asset reads. Synchronous combine pipeline creation calls took 0–1.4 ms. WebGPU can defer compilation. The first enabled draw through queue completion took 71.8 ms from cold and 78.6 ms after direct lighting. Direct took 106.6 ms from cold and 62.9 ms after diffuse. Later cameras created no new combine pipelines. Budget separately for this first-frame hitch.
- **Preparation.** Five repeat [preview loads](../tests/performance/rendering-r2.3.4-gpu.json) of Lebombo had median download, decode and upload times of 17.5, 52.2 and 1.1 ms. GPU conversion, reduction and convolution took 0.524, 0.918 and 4.260 ms median. First preview took 85.3 ms median. The [scene fixture](../tests/performance/rendering-r2.3.4-runtime.json) took 111.7 ms on initial assignment, 87.7 ms median on three swaps back to 2K and 99.75 ms median on four reopens.
- **Live edits and lifetime.** At 800 × 450 the unassigned and static cases recorded zero lookups, requests, downloads, uploads, filter dispatches, binding or pipeline creations and environment writes. Intensity, rotation and combined edits each produced exactly one 16-byte settings write per changed frame with no additional preparation. The fixture recorded 22 filter dispatches for 11 uploads and released all 11 settings buffers. The study held 12,632,064 resident bytes. Tracked environment allocations peaked at 29,605,888 bytes including preparation and returned to zero after release in both orders.

#### Reproduction

Use the local editor API, substitute the corresponding project and scene IDs and set HDR_FILE to the R2.1 fixture. The room runners use a read-only proxy. The candidate option takes intensity and degrees and skips timing.

```sh
node tests/performance/room-copy.mjs --diffuse 17 18
npm run --silent bench:room -- --frames 3 --verify 14 252 17 255
npm run --silent bench:room -- --playback --frames 180 --verify 14 252 17 255
node tests/performance/run-diffuse-room.mjs 18 257 /tmp/diffuse
node tests/performance/run-diffuse-room.mjs 18 257 /tmp/candidates \
  --candidates '[[0.25,0],[1,0],[1,90],[1,180],[1,-90],[3,0],[0.12,0],[0.12,45],[0.12,90],[0.12,-90],[0.18,45],[0.18,90]]'
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/gpu.json SCENE_HDR_REPORT=/tmp/runtime.json npm run test:environments
```
