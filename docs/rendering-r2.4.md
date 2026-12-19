# R2.4 — Specular image-based lighting

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment contract](rendering-r2.0.md) · [Diffuse baseline](rendering-r2.3.md#r234--visual-and-performance-review)

## R2.4.0 — Design and acceptance criteria

R2.4 adds global HDR reflections to opaque Standard PBR and graph PBR surfaces in Scene and Output. The existing scene environment controls both diffuse and specular lighting. No new authoring controls, saved fields, material bindings, G-buffer attachments or database changes are needed. Local room reflections belong to R2.6. The panorama background remains an R2.5 feature.

R2.4.0 supplies the [double-precision CPU reference](../tests/rendering/specular-reference.mjs) and [executable checks](../tests/rendering/specular-reference.test.mjs). Run `npm run test:hdr`. R2.4.1 implements preparation. R2.4.3 applies reflections during deferred lighting. The reference integrates all cube texels for filtered levels and uses the [R1 angular quadrature](../tests/rendering/coat-energy.mjs) for the BRDF. It is intentionally independent of GPU sample ordering.

### R2.4.1 — Filtered radiance

Extend [EnvironmentCube](../src/Environment/EnvironmentCube.ts) to store one linear RGBA16F cube with a full mip chain. Level zero remains the converted panorama. Preserve a level-zero-only view for diffuse preparation, asset previews and future backgrounds. Expose a second cube view spanning all levels for reflections. The combined filter version is 3. Publish the complete set atomically through the existing lease.

For effective face width S, level i has width max(1, floor(S / 2ⁱ)). The last index M is floor(log₂ S). A one-texel face has only level zero. For each i > 0 set perceptual roughness r = i/M. Use the same GGX slope α = max(r², 0.0025) as [direct lighting](../src/Renderer/shaders/functions/pbr.ts). Level zero deliberately stays sharp even though the BRDF uses the slope floor.

For unit output direction R approximate the lobe with N = V = R. Sample GGX half vectors H with density D(H) × N·H. Reflect −V around H to get incoming direction L. Reject N·L ≤ 0. Accumulate source radiance weighted by N·L and divide by the sum of accepted weights. The CPU integral in light space uses the following equivalent kernel, dropping constant factors.

```text
u = R·L > 0
w = u / ((1 − u) + α² (1 + u))²
P(R,r) = ∫ radiance(L) w dΩ / ∫ w dΩ
```

Use deterministic Hammersley points with the radial coordinate at interval centers. Use float32 sums, alpha one and linear cube samples across edges. Read only level zero while writing each disjoint 2D array mip view. Never filter from an already GGX-filtered level. If small bright sources alias, evaluate a temporary downsampled source pyramid within the scratch allowance. Keep yaw, intensity, material parameters and display encoding out of preparation.

#### Allocation and ownership

Count each RGBA16F level as 48 × width² bytes. Include the 32² diffuse cube, shared table and any scratch in the [device ledger](../src/Environment/EnvironmentMemory.ts). Reserve table space once per device before accepting competing cube requests so a preview cannot consume it. Allocate the table lazily on first lighting use.

| Allocation | Bytes |
| --- | ---: |
| 512² full chain including level zero | 16,777,200 |
| 512² chain and diffuse | 16,826,352 |
| 256² chain and diffuse | 4,243,440 |
| One 256² RG16F table | 262,144 |
| Full set, reduced set and table | 21,331,936 |
| Retiring and replacement full sets, table, 2K upload and diffuse bins | 50,888,672 |

Keep the 24 MiB resident and 64 MiB peak limits. The replacement case leaves 16,220,192 bytes for additional work while the old set retires. Two live full sets exceed the resident limit. Share identical pending and ready requests, preserve the current automatic 256 fallback and diagnostic, and fail explicit oversized requests without evicting owners. Account for queued reservations, failure, cancellation, stale completions and device loss. Retire GPU resources after submitted work completes. After final release only a created table may remain resident. Invalidate it with the device.

#### R2.4.1 implementation and measurements

[SpecularCube](../src/Environment/SpecularCube.ts) dispatches once per filtered mip in one compute pass following diffuse convolution. The 64 lanes of each 8 × 8 tile share tangent-space reflection directions in workgroup memory. The shader derives roughness from the source and output widths. The one-texel case needs no dispatch. Both cube views share one texture. Preview and diffuse lighting still use level zero.

[GPU readbacks](../tests/rendering/environment-cube.mjs) compare exact texel centers across six faces with the CPU integral. The gradient uses 32² faces. The bright patch crosses the panorama seam and uses 65² faces. The table gives maximum absolute channel error for the gradient and maximum error relative to the reference peak at each level for the patch.

| Samples per output texel | Gradient | Bright patch |
| --- | ---: | ---: |
| 64 | 0.00604 | 22.98% |
| 128 | 0.00585 | 12.94% |
| 256 | 0.00389 | 3.25% |
| 512 | 0.00277 | 1.29% |
| 1,024 | 0.00213 | 3.90% |
| Selected by roughness | 0.00604 | 1.77% |

Use 64 samples through roughness 1/3, 128 through 1/2 and 512 above 1/2. This concentrates work on the small levels where the patch error was highest. The [selected results](../tests/performance/rendering-r2.4.1-quality.json) list errors from level one through the last level. The finite sequence can miss a very small light. Check for sparkle on moving reflections in R2.4.3 before deciding whether to add a temporary source pyramid. The tests also check constant radiance across all texels, fractional mip interpolation, level zero, fallback, retry, cancellation and device replacement.

The 256 KiB table allowance is deducted once from the device budget even before a device is ready. R2.4.2 uses that allowance on first scene lighting use. Rapid swaps exposed a case where a new build could exceed 64 MiB while a previous upload and cube awaited retirement. Preparation now waits for queue completion only if current allocations plus the requested resident set and scratch would exceed that limit. The [manager tests](../tests/rendering/environment-manager.test.mjs) cover cancellation during this wait.

On Apple M1 with Chrome 159 and Metal 3, the [preview benchmark](../tests/performance/rendering-r2.4.1-gpu.json) measured 15.532 ms median GPU time for the specular pass on five repeat Lebombo 2K loads. First preview took 100.9 ms median including download and decoding. Tracked allocations peaked at 33,800,176 bytes for one 2K preparation. All 54 textures and 36 buffers were destroyed. The [scene benchmark](../tests/performance/rendering-r2.4.1-runtime.json) counted 96 specular dispatches across eight 2K and three 1K uploads. Unassigned, static, intensity, rotation and combined playback recorded zero filtering dispatches and no intervals above 25 ms in 900 frames. Playback still uses diffuse lighting alone.

Run `npm run test:hdr` and `npm run test:environments` for generated fixtures. To reproduce the reports with [Lebombo 2K](rendering-r2.1.md), supply the local HDR path.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/gpu.json \
  HDR_QUALITY_REPORT=/tmp/quality.json SCENE_HDR_REPORT=/tmp/runtime.json npm run test:environments
```

### R2.4.2 — Shared BRDF table

Generate a single 256 × 256 RG16F texture with a fullscreen render pass, once per device. Share pending creation and retry after failure. Evaluate texel centers at v = (x + 0.5)/256 and r = (y + 0.5)/256. Sample with clamped linear coordinates (v,r), level zero. The first row uses the slope floor. The first column avoids division by zero. Use 1,024 deterministic GGX samples per texel.

Use V = (√(1−v²), 0, v), N = +Z and the same half-vector distribution as the prefilter. For each reflected L above the horizon with V·H > 0, use the R1 height-correlated Smith masking term G. Rejected samples contribute zero. Divide by the total sample count, including rejections.

```text
q = (1 − saturate(V·H))⁵
w = G(v, N·L, α) × (V·H) / (v × N·H)
A = mean((1 − q) w)
B = mean(q w)
S(F₀,v,r) = saturate(F₀ × A + B)
```

The CPU reference recovers A and B from independent integrals at F₀ = 1 and 0. Check raw values before saturation. For v = r = 1, A + B = 1 − ln(2). This is single-scattering GGX. Rough surfaces can lose energy. Preserve that behavior and measure it separately from energy gain.

#### R2.4.2 implementation and measurements

[BrdfTable](../src/Environment/BrdfTable.ts) shares a single pending or ready result per device. [SceneEnvironmentRuntime](../src/Environment/SceneEnvironmentRuntime.ts) requests it when a scene first has a ready cube. Asset previews and unassigned scenes leave it unallocated. The binding publishes the table view, cube and uniform together. A released lease or changed cube state discards late results. A failed build clears the cache so Retry can reuse the cube. Device invalidation retires the table after submitted work completes. The renderer starts sampling the table in R2.4.3.

The fullscreen triangle integrates a 32 × 32 grid. Sample the azimuth over half a turn by symmetry. For the radial coordinate s at each interval midpoint use t = (1 − s²)π/2 and tan(θH) = α tan(t). The GGX cumulative probability is sin²(t). Its derivative in s gives a weight proportional to s sin(2t). This puts more points near the tail of the distribution. Normalize by the total quadrature weight, including rejected directions. The shader evaluates the raw Schlick coefficients in float32 before the RG16F write.

The [readback test](../tests/rendering/brdf-table.mjs) checks all 65,536 texels for nonnegative coefficients and bounded energy. It compares 143 centers and five clamped or interpolated coordinates with the CPU reference. The [recorded run](../tests/performance/rendering-r2.4.2-brdf.json) used Chrome 159 on Apple M1, Metal 3. Errors are maximum absolute coefficient differences. Timings cover encoding through queue completion, with five repeats after one warmup.

| Samples per texel | Median ms | Ordinary error | Grazing error | Interpolation error |
| ---: | ---: | ---: | ---: | ---: |
| 256 | 2.0 | 0.00401 | 0.00521 | 0.00146 |
| 1,024 | 4.2 | 0.00120 | 0.00241 | 0.00066 |
| 4,096 | 17.1 | 0.00060 | 0.00157 | 0.00051 |

The selected 1,024 samples leave margin below both error limits. First use including pipeline creation took 15.7 ms. Maximum A + B was 0.999985. Invalidation returned tracked bytes to zero. The [device ledger](../src/Environment/EnvironmentMemory.ts) counts the 262,144 bytes once while resident and includes pending retirement in peak usage.

The [scene run](../tests/performance/rendering-r2.4.2-runtime.json) created one table across 11 uploads and four project reopens. Playback and live edits created none. Closing all scenes retained only the device table. The runtime test also injects a table allocation failure, retries without downloading the cube again and checks for a fresh table after device replacement.

Run `npm run test:hdr` and `npm run test:environments`. To record the comparison and 180-frame playback trials with the same fixture, use the following command.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr BRDF_REPORT=/tmp/brdf.json SCENE_HDR_REPORT=/tmp/runtime.json npm run test:environments
```

### R2.4.3 — Deferred lighting

Extend the environment bind group with the full cube and table. Use a linear sampler with linear mip interpolation and explicit fractional LOD r × M. Derive M from the actual texture. Keep original perceptual roughness from the ordinary packed W or decoded coated base Y and coat Y. The slope floor loses information near zero, so avoid reconstructing roughness from α².

Use the [R2.3 view vector and inverse yaw](rendering-r2.3.md#r232--deferred-lighting). For v = saturate(N·V) > 0 compute R = 2vN − V in view space. Transform N and R by the inverse view as directions, normalize and apply inverse yaw to both. Sample diffuse at N and specular at R. Apply the following componentwise in linear sRGB after decal blending.

```text
F₀ = mix(0.04, base, metallic)
Fv = F₀ + (1 − F₀) (1 − v)⁵
S  = S(F₀,v,r)
D  = Eπ(N) × base × (1 − metallic) × AO × (1 − max(Fv,S))
U  = D + P(R,r) × S
Sc = S(0.04,v,coatRoughness)
T  = min((32/35) × (1 − coatFresnel(v)), 1 − Sc)
indirect = intensity × mix(U, T × U + P(R,coatRoughness) × Sc, coverage)
output = displayP3(directDiffuse + directSpecular + indirect)
```

The energy limits preserve the R2.3 diffuse and transmission weights wherever the integrated reflection fits. Under unit radiance, diffuse can use at most 1 − S and the covered substrate at most 1 − Sc. This bounds each layer even at grazing angles. Do not clamp radiance. Skip both coat samples for zero coverage. Full AO suppresses only diffuse. Remove the diffuse-only early return from the combined path. Pure metals still reflect. Nonpositive v or zero intensity yields zero indirect light.

Keep the existing direct-only fallback during loading, absence, failure and replacement. Keep direct lights, shadows, legacy shaders, isolated previews, checkerboards and cascade diagnostics unchanged. Preserve the 16-byte settings uniform. No per-frame asset resolution, filtering, pipeline creation or new bindings on static playback.

#### Implementation and initial measurements

[CombinePass](../src/Renderer/RenderPasses/CombinePass.ts) binds both cube views and the BRDF table with one sampler and the existing uniform. The [environment shader](../src/Renderer/shaders/functions/environmentLighting.ts) samples the base reflection on PBR pixels and skips the coat lookup at zero coverage. No scene migration or material edits are required. Select an HDR in the Scene Inspector and rotate it to see reflections move. Set intensity to zero to check direct lighting alone.

The [linear test](../tests/rendering/diffuse-linear.mjs) isolates diffuse lighting with a zero BRDF table, then uses the real table with black diffuse and color-coded specular levels. It checks off-axis and orthographic reflections, yaw, low roughness, interpolation, separate coat roughness, full AO, direct lights and the sum. The packed fractional mip test allows 0.006 absolute error for coated pixels because hardware interpolation can quantize the blend. The [Output check](../tests/rendering/diffuse-lighting.mjs) compares the real directional gradient cube with a CPU integral through display conversion.

[Controlled GPU measurements](../tests/performance/rendering-r2.4.3-runtime.json) used a uniform 1400 × 1050 G-buffer with two direct lights on Apple M1, Chrome 159, Metal 3. The table shows median combine time over 32 alternating samples after four warmups. These differences include both diffuse and specular environment lighting.

| Surface | Direct only | With environment | Difference |
| --- | ---: | ---: | ---: |
| Plain PBR | 0.721 ms | 0.852 ms | +0.131 ms |
| Full clear coat | 0.918 ms | 1.180 ms | +0.262 ms |

The alternating benchmark deliberately switches bindings and pipelines after playback. The report's aggregate counts include those switches. Static playback and live numeric edits created zero bindings or pipelines and performed no filtering.

The [Music Room run](../tests/performance/rendering-r2.4.3-room.json) used the existing Diffuse Environment Study through a read-only proxy. Inputs match R2.3.4. Direct-only captures matched the PBR baseline and both orders reproduced all captures with 244 draws and 734 warm writes. Worst enabled GPU frame p95 was 15.991 ms, host submission p95 was 2.0 ms and no callback exceeded 25 ms. One first enabled draw took 1,003.8 ms through queue completion. The opposite order took 86.8 ms. A short repeat with fresh browser sessions took 27.4 and 111.2 ms and reproduced the same images. The cause of the outlier remains unconfirmed. See the [R2.4.5 follow-up](#first-use).

| Camera | Diffuse | Combined | Initial observation |
| --- | --- | --- | --- |
| Reference Photo | [Before](rendering-comparisons/diffuse-room-1.webp) | [After](rendering-comparisons/specular-room-1.webp) | Broader light on the tabletop and brighter piano edges. |
| Reference Photo 2 | [Before](rendering-comparisons/diffuse-room-2.webp) | [After](rendering-comparisons/specular-room-2.webp) | The piano lid picks up cool highlights from the panorama. |
| Reference Photo 3 | [Before](rendering-comparisons/diffuse-room-3.webp) | [After](rendering-comparisons/specular-room-3.webp) | More sheen on the table. The leather still lacks the folds in IMG_6763. |

The R2.4.4 review below checks moving highlights. The global HDR contains no local room geometry. Revisit room-specific reflections in R2.6.

Run `npm run test:hdr`, `npm run test:environments` and `node tests/rendering/run.mjs`. Set SCENE_HDR_REPORT and HDR_FILE as above for the timed cases. With the local editor API running, use `node tests/performance/run-diffuse-room.mjs 18 257 /tmp/combined` to reproduce the paired captures.

### R2.4.4 — Acceptance tests

- Compare level zero with R2.3. Check constant black, white and HDR across every face and level within one half-float step. Exercise odd sizes, 1, 256 and 512. Compare directional gradients against the CPU integral within 0.02 absolute per channel on resolved lobes. Check a bright seam patch on faces, edges and corners within 5% of reference peak plus 0.001. Inspect highlights for sparkle and discontinuities across fractional LOD.
- Read back raw A and B at centers including the first and last columns. Target absolute error ≤ 0.005 per coefficient, ≤ 0.015 for v < 0.05. Check bilinear samples separately against interpolated CPU values. Require finite coefficients and A + B ≤ 1.005.
- Measure pre-display linear RGB for black and white environments, colored HDR, chrome, white dielectric, intermediate metals and independent coat roughness at zero, partial and full coverage. Sweep normal to grazing views. Require no negative or nonfinite output, unit furnace ≤ 1.005 per channel and agreement with the composed reference within 0.02 for unit inputs. Verify AO, zero intensity, yaw, camera translation, orthographic views, normal maps, decals and multiple shadowed lights.
- Verify all R2.3 disabled captures and direct-light results. Update diffuse-only readbacks to isolate the diffuse term and separately test the sum. Exercise shared preview and scene ownership in both orders, swaps, retry, cancellation, budget reduction and device replacement. Check table creation, retirement and unchanged uniforms independently of cube uploads.

#### Acceptance coverage

The [linear GPU tests](../tests/rendering/specular-acceptance.mjs) send controlled G-buffer values through the production combine shader before display conversion. The white furnace covers six viewing angles down to N·V ≈ 0.00195, three metallic values, three base roughnesses and seven coat combinations. The CPU reference uses the material values after 10-bit base and 8-bit coat quantization. Extra cases cover black, colored HDR and translucent decals over a colored base. Red directional and blue spot shadows switch independently while a green fill remains unshadowed. Each of the 12 combinations checks that the environment adds once. The shadow fixture uses 0.5 coat roughness to keep the indirect contribution measurable in a half-float target.

The [filtered cube tests](../tests/rendering/environment-cube.mjs) sweep 1,025 reflection directions across a bright panorama seam and two cube edges at 13 integer and half-integer mip levels. They check neighboring changes and isolated peaks relative to the brightest red sample at each level. A second sweep interpolates through the complete mip chain at 1,025 positions and compares against the two adjacent integer levels. The limits are 5% for adjacent changes, 1% for spikes and 2% for interpolation error. These limits apply to this fixture and sampling interval.

[Scene lifecycle checks](../tests/rendering/scene-environment.mjs) now acquire the replacement HDR for preview before switching the live scene. Both acquisition orders must share a cube and download. Switching replaces the scene's uniform buffer, retains the device table and continues rendering after the preview releases its lease.

#### Acceptance results

The [recorded run](../tests/performance/rendering-r2.4.4.json) passed on Apple M1, Chrome 159, Metal 3. It includes a selection of the numeric results and capture hashes. The following maxima were measured before display conversion.

| Check | Observed | Limit |
| --- | ---: | ---: |
| White furnace, 378 material and view combinations | 0.999512 | 1.005 |
| Absolute channel error for unit inputs | 0.002953 | 0.02 |
| Absolute channel error for HDR with peak 8 | 0.006996 | 0.16 |
| BRDF coefficient error, ordinary / grazing | 0.00120 / 0.00241 | 0.005 / 0.015 |
| Gradient error / bright patch error relative to peak | 0.00604 / 1.77% | 0.02 / 5% + 0.001 absolute |
| Highlight step / isolated spike / fractional mip error | 1.07% / 0% / 0.86% | 5% / 1% / 2% |

All 399 linear comparisons produced finite, nonnegative channels. Black illumination returned zero. The 900 playback frames recorded no uploads, filtering, pipeline or binding creation. Live settings edits wrote one uniform per changed frame. The device retained only the 256 KiB BRDF table after closing the scenes.

The read-only room checks reproduced the R2.3.4 input and image hashes for both original projects, all three cameras and both orders. The study matched R2.4.3 with lighting enabled and the PBR baseline with lighting disabled. In an isolated browser, moving cameras 1 and 3 along local position X from −0.04 to +0.04 relative to the saved pose in 0.01 increments produced nine distinct frames each. Both center frames matched their saved views. The tabletop highlight and piano finish changed smoothly across the sampled positions. Fine trim still shows edge aliasing. This short sweep cannot rule out sparkle at other angles or under smaller light sources.

Run `npm run test:hdr` and `node tests/rendering/run.mjs`. To repeat the numeric checks and read-only comparisons, substitute the local fixture path and project and scene IDs.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr HDR_QUALITY_REPORT=/tmp/quality.json BRDF_REPORT=/tmp/brdf.json \
  SCENE_HDR_REPORT=/tmp/runtime.json LIGHTING_REPORT=/tmp/lighting.json npm run test:environments
node tests/performance/run-room-review.mjs --frames 3 --verify 14 252 17 255
node tests/performance/run-diffuse-room.mjs --frames 6 --samples 3 18 257 /tmp/room
```

### R2.4.5 — Visual and performance review

**December 18, 2026.** [Open the local comparison](rendering-comparisons/environment-room.html) in a browser. Choose a camera and drag the divider to compare the same pixels across lighting modes. All three include the original direct lights. The image links below also work in a Markdown viewer.

| Warm reference | Direct | Add diffuse | Add diffuse and specular | Assessment |
| --- | --- | --- | --- | --- |
| IMG_6756 | [Piano](rendering-comparisons/surfaces-room-1.webp) | [Piano](rendering-comparisons/diffuse-room-1.webp) | [Piano](rendering-comparisons/specular-room-1.webp) | The broad sheen separates the tabletop from the apron. The piano lip catches light, but the varnish reads cooler than the warm brown in the photograph. The carpet remains dark. |
| IMG_6757 | [Map](rendering-comparisons/surfaces-room-2.webp) | [Map](rendering-comparisons/diffuse-room-2.webp) | [Map](rendering-comparisons/specular-room-2.webp) | The drawer pulls pick up small reflections. They still lack the bright brass glints in the photo. Blue highlights along the keyboard surround are particularly visible here. |
| IMG_6763 | [Sofa](rendering-comparisons/surfaces-room-3.webp) | [Sofa](rendering-comparisons/diffuse-room-3.webp) | [Sofa](rendering-comparisons/specular-room-3.webp) | The table has a soft highlight near the papers. The reflection lacks the direction and bright edge visible from this corner. The sofa remains too even across both cushions. |

IMG_6762 shows a concentrated bright core inside the broad tabletop reflection and narrow broken streaks along the leather folds. A global panorama cannot place the room's blinds in the reflection. Revisit the table and piano with local reflections in R2.6. The leather also needs folds and spatial variation in normals and roughness. Inspect the curvature and roughness of the small brass fittings before changing global intensity. Keep IMG_6761 as a daylight reference only.

Repeating the [R2.3.4 spot checks](rendering-r2.3.md#r234--visual-and-performance-review) on view 1, the 21 × 21 pixel mean at (361,344) after resizing to 640 × 480 went from (80,49,26) through (100,61,32) to (106,70,50) against the photo's (103,66,36). The combined result adds too much blue here. The carpet at (153,364) went from (79,69,55) through (99,84,65) to (100,85,67) against (116,100,78). Keep intensity 0.12 and yaw 45°. Raising both lighting contributions to brighten the carpet risks washing out the wood. These are local sRGB comparisons with different exposures and imperfect alignment.

#### Protocol

The [room runner](../tests/performance/run-diffuse-room.mjs) uses the independent Music Room — Diffuse Environment Study (project 18, scene 257, Lebombo 2K, Default background) through a GET-only proxy. The renderer detaches the binding in memory for direct lighting. For diffuse it substitutes the [R2.3.4 function](../tests/performance/diffuse-baseline.mjs) with the current call signature. Combined uses the shipping shader. All modes keep the prepared textures resident. Only the lighting evaluation changes, so this isolates draw cost from preparation. The study opens with combined lighting in the editor. The copy audit matched 1,244 objects, 132 materials and 101 textures against the PBR room. Both original projects (Geometry 14/252 and PBR 17/255) passed baseline verification in both orders. No project was edited.

[Room measurements](../tests/performance/rendering-r2.4.5-room.json) used Chrome 159 on an 8 GiB Apple M1, Metal 3, at 1400 × 1050. A ran direct, diffuse, combined in camera order 1→2→3. B used a fresh browser, reversed the modes and visited 3→2→1. Both reproduced all nine archived WebPs byte for byte with identical study input digests. Each warm frame used 244 draws and 734 buffer writes (191,604 bytes including 185,440 instance bytes). Room environment residency was 17,088,496 bytes, peak allocation reached 34,062,320 bytes and closing left only the shared table.

Each cell lists cameras **1 / 2 / 3** in milliseconds regardless of execution order. Each view has 21 independent GPU samples and 180 playback intervals after 30 warmups. GPU timestamps and playback run separately to avoid readback interference.

| Run | Lighting | GPU frame p95 | Deferred lighting median | Host p95 | Final drain |
| --- | --- | --- | --- | --- | --- |
| A | Direct | 16.843 / 15.663 / 15.794 | 10.945 / 11.796 / 10.945 | 1.9 / 2.0 / 4.1 | 8.7 / 11.7 / 8.8 |
| A | Diffuse | 15.335 / 16.515 / 15.532 | 10.355 / 11.469 / 11.076 | 1.9 / 2.1 / 1.7 | 8.1 / 8.5 / 8.4 |
| A | Combined | 15.335 / 15.729 / 15.598 | 10.945 / 10.813 / 8.520 | 1.9 / 2.2 / 2.2 | 9.8 / 10.0 / 9.2 |
| B | Direct | 16.318 / 15.925 / 15.008 | 11.796 / 10.158 / 10.027 | 1.8 / 1.9 / 1.9 | 9.8 / 8.3 / 9.3 |
| B | Diffuse | 16.253 / 14.615 / 16.908 | 11.731 / 9.634 / 12.321 | 2.0 / 1.8 / 2.0 | 7.8 / 8.6 / 7.4 |
| B | Combined | 15.139 / 15.598 / 15.466 | 11.534 / 10.682 / 11.534 | 2.1 / 1.9 / 2.0 | 8.7 / 8.5 / 8.6 |

Worst combined GPU p95 was 15.729 ms, leaving 0.94 ms against the [16.67 ms target](rendering-r2.0.md#proposed-performance-checks-for-r28). Direct view 1 and diffuse view 3 each crossed it once. The largest paired increase in median lighting time was 1.507 ms from direct to combined and 1.048 ms from diffuse to combined. Both fit the 2 ms allowance. The sign changes with camera and order, so use the controlled fullscreen test below for individual material costs. Callback p95 peaked at 16.8 ms. One of 3,240 intervals exceeded 25 ms (A, direct view 3). Headless Chrome reported display link warnings. Callback intervals alone cannot establish visible smoothness.

#### First use

The one-second delay **recurred**. In A, the first combined draw spent 7.9 ms through host submission including 3.9 ms in synchronous pipeline creation, then waited 1,009.9 ms for queue completion. In B the first combined draw took 77.6 ms total including 17.6 ms through submission. The diffuse shader took 939.2 and 1,050.8 ms on first use. Both runs already had an environment binding and loaded meshes before timing. Capture and WebP encoding ran afterward. Each mode created its coated pipeline once per browser. Later camera changes created none.

A [production-only repeat](../tests/performance/rendering-r2.4.5-repeat.json) used the same inputs, direct and combined modes, fresh browsers and 360 playback frames per view. First combined draws took 95.0 and 79.5 ms including 11.8 ms through submission in each. All six images matched again. Combined queue drains ranged from 7.0 to 9.8 ms compared with 8.5 to 10.0 ms over 180 frames. No evidence of accumulating backlog appeared. Worst host and callback p95 were 2.4 and 16.8 ms. None of 4,320 intervals exceeded 25 ms.

Combined GPU frame p95 reached **16.908 ms** in reverse view 1 (16.450 ms forward). Deferred lighting alone reached 15.991 ms p95 in that view. One of twelve combined samples of frame p95 crossed the target across the two runs. The largest paired median lighting increase in the repeat was 1.901 ms. Budget headroom is too small to assume a sustained 60 Hz. Recheck this camera with the background enabled in R2.5.

**Open performance issue.** The long delay occurred after submission on first use of both environment shaders. Deferred pipeline compilation is plausible. The queue fence includes all outstanding work and the browser profiles do not control driver caches, so these measurements cannot isolate compilation. Before adding more pipeline variants, compare asynchronous pipeline preparation with lazy creation in a visible editor session. Measure time to first usable direct and combined frames separately and keep direct lighting available during preparation.

#### Preparation and steady playback

- The [preview run](../tests/performance/rendering-r2.4.5-gpu.json) recorded five repeat 2K loads. Median download, decode and upload took 18.5, 50.7 and 1.3 ms. GPU conversion, reduction, diffuse convolution and specular filtering took 0.524, 0.983, 2.818 and 14.156 ms. The conversion queue drained in 27.7 ms including GPU work. Median time to first preview was 100 ms. Across 18 loads the preview peaked at 33,800,176 bytes and released all tracked resources. No idle draws.
- The [shared BRDF table](../tests/performance/rendering-r2.4.5-brdf.json) took 26.1 ms on first use. Repeated generation at 256, 1,024 and 4,096 samples took 1.5, 4.0 and 14.8 ms median. Keep 1,024 samples. The [399 lighting comparisons](../tests/performance/rendering-r2.4.5-lighting.json) returned a maximum energy of 0.99951 and maximum HDR error below 0.007.
- [Scene runtime](../tests/performance/rendering-r2.4.5-runtime.json) initial assignment took 145 ms, swaps back to 2K took 115.4 ms median and reopens took 128.4 ms median. The fixture including separate lighting measurements recorded 11 uploads, 11 uniform buffers created and destroyed, 22 filter runs, 96 specular mip dispatches, one table, 56 groups and three pipelines. Tracked peak was 34,062,320 bytes. Only the device's 262,144-byte table remained.
- Across five 180-frame playback tests at 800 × 450, unassigned and static frames generated zero environment writes. Intensity, yaw and both together each produced exactly 180 writes. All five had zero environment lookups, requests, uploads, filters, table builds, pipeline builds or group creation during measurement. Worst callback and host p95 were 16.8 and 0.3 ms. No interval exceeded 25 ms and drains were 1.1–1.3 ms.
- In the separate 1400 × 1050 fullscreen lighting test (32 samples each), plain direct and combined median GPU times were 0.721 and 0.983 ms (+0.262 ms). Coated medians were 1.049 and 1.311 ms (+0.262 ms). Corresponding p95 values were 1.835 and 1.442 ms plain, 1.704 and 2.163 ms coated. The spread exceeds the median difference. These deltas include both environment terms.

#### Reproduction

With the local editor API running and the original study IDs, run the following commands. The room check requires the recorded inputs and WebP encoder output. The photographs and HDR stay outside the repository.

```sh
node tests/performance/room-copy.mjs --diffuse 17 18
node tests/performance/run-room-review.mjs --frames 3 --verify 14 252 17 255
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/gpu.json BRDF_REPORT=/tmp/brdf.json \
  SCENE_HDR_REPORT=/tmp/runtime.json LIGHTING_REPORT=/tmp/lighting.json npm run test:environments
node tests/performance/run-diffuse-room.mjs --compare 18 257 /tmp/room-review
node tests/performance/run-diffuse-room.mjs --frames 360 18 257 /tmp/room-repeat
```
