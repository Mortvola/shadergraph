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

The [diffuse shader](../src/Renderer/shaders/functions/diffuseEnvironment.ts) scales extreme intensities by a power of two before multiplication. This avoids a reciprocal that can underflow at maximum float32 intensity. The [deferred shader](../src/Renderer/shaders/deferredCombine.ts) adds indirect light once after the direct-light loops and before the existing Display P3 conversion.

Run `npm run test:environments` for [GPU pixel comparisons](../tests/rendering/diffuse-lighting.mjs) and [playback resource checks](../tests/performance/scene-environments.mjs). The pixel fixture supplies controlled G-buffer values to the production pass with a directional HDR gradient and no direct lights. It checks the pre-bloom Display P3 result against the CPU reference, including signed yaw, zero and maximum intensity, metallic, both AO layouts and clear coat. The playback fixture counts pipeline and bind group creation on unchanged and edited frames. Both unassigned Music Room projects matched the original image hashes, batch counts and uploads in both camera orders.

### R2.3.3 — Correctness checks

Run `npm run test:hdr` for the CPU references, decoder and resource manager. Run `npm run test:environments` for WebGPU readbacks and recovery, and `node tests/rendering/run.mjs` for material and shader regressions. The following checks passed in headless Chrome with WebGPU.

- **Filtering.** The [cube tests](../tests/rendering/environment-cube.mjs) integrate actual source texels to isolate filtering from panorama conversion. They check every output texel for constant black, white and colored HDR. For directional radiance the analytic mean of 1 + D is 1 + 2N/3. Axes, edges and corners match within 0.01. A bright seam patch on an odd face size agrees with the full integral within 5% of peak plus 0.001. The suite includes tiny and maximum resolutions, cancellation, sharing, reduced resolution in both acquisition orders and retirement.
- **Linear response.** The [linear readback test](../tests/rendering/diffuse-linear.mjs) bypasses the final Display P3 conversion in the test bundle only. The [one-pixel fixture](../tests/rendering/diffuse-pass.mjs) supplies known G-buffer values to the deferred pass. Linear RGB must agree with the CPU reference within the larger of 0.001 and 0.2% per channel. A white dielectric under unit radiance gives 0.96 at normal incidence and 3.84 at intensity four. Pure metal gives zero. Tests include fractional metallic, both occlusion layouts, partial and full coat, and grazing angles.
- **Orientation.** Distinct cube face colors verify signed quarter turns, a full revolution and cancellation between camera and environment rotation. Translated perspective and orthographic cameras sample the same world direction. The off-axis test separately checks the view vector used for Fresnel.
- **Direct lighting and compatibility.** Two directional lights use separate color channels. A controlled depth map shadows only the first. Indirect light adds once in both cases. Half occlusion halves only the indirect term and zero intensity preserves the direct result. Legacy shading, checkerboard previews and cascade diagnostics retain their previous output. The [material lab](../tests/rendering/standard-pbr-maps.mjs) disables direct lighting and compares rendered Standard PBR and custom graph spheres under a directional cube. Flat normal maps preserve the image, tilted maps change shading and the legacy lit and unlit swatch centers stay unchanged.
- **Recovery.** The [runtime test](../tests/rendering/scene-environment.mjs) checks rendered output across asset swaps, failure, retry, revision change and device replacement. It exposed stale bind group layouts and disabled shadow bindings from the old device. The renderer now clears these caches on device invalidation. The test recreates the deferred pass on the replacement device and checks that the rebuilt environment produces the original pixel. Full editor recovery with every viewport and material open is outside this test.

### R2.3.4 — Visual and performance review

Repeat the [R2.2 measurements](rendering-r2.2.md#r224--regression-and-performance) on the same hardware. Require identical disabled captures, draws and uploads for both original rooms. Use an independent copy for enabled comparisons. Record first compilation, preparation, GPU lighting cost, host submission, callback intervals, queue drain, peak and retained bytes. Compare against the [R2.0 review thresholds](rendering-r2.0.md#proposed-performance-checks-for-r28).

Count zero asset lookups, downloads, filtering dispatches, new bindings and environment uploads on unchanged frames. Intensity and rotation edits share at most one uniform write per changed frame. They never regenerate a cube or alter scene history. Report asset swaps separately.
