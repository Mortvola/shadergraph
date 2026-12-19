# R1.5 — Clear coat and layered finishes

December 18, 2026 · [Rendering plan](rendering-system.md) · [R1.4 measurements](rendering-r1.4.md)

## R1.5.0 decision

Keep the existing 32-byte deferred layout. For opaque PBR pixels with a visible coat, encode two additional scalars in the same three half-float channels that currently hold metallic, roughness and occlusion. A zero coat uses the R1.4 representation and lighting exactly. The [WebGPU test](../tests/rendering/coat-layout.mjs) and renderer now use the same [WGSL helpers](../src/Renderer/shaders/functions/coat.ts). Only the test fixture supplies nonzero coat inputs in R1.5.1.

The initial use cases are a smooth dielectric finish on piano lacquer and a varnish mask over walnut. Both need a second highlight that can vary independently of the base roughness. R1.5 covers direct lights. Reflections of other objects in the room depend on the later environment and reflection work.

## Material contract

| Inspector and PBR Display label | Stable property ID and port | Type | Default | Meaning |
| --- | --- | --- | ---: | --- |
| Clear Coat | `clearCoat` | float | 0 | Fraction covered by a colorless dielectric layer |
| Coat Roughness | `coatRoughness` | float | 0.1 | Perceptual roughness of the layer, from smooth to rough |

- Both inputs accept finite values from 0 to 1. Clamp in the Inspector and saturate shader inputs after evaluating expressions. Retain full authored and runtime precision until the final fragment write. Missing properties on older assets resolve to defaults without a save. Zero coverage preserves the authored roughness for the next edit.
- Append both ports after Normal. Preserve existing IDs, port order, wires and hidden defaults across model changes and undo. Both ports accept scalars, exposed properties and graph expressions. Standard PBR uses the same inputs and equations. Start with two numeric controls in Standard PBR. Use Linear Data samples for graph masks, with red for coverage and green for roughness when sharing an image. Dedicated Inspector texture slots can follow evidence from the reference materials.
- Use ordinary material uniforms for exposed values, including both Standard PBR fields on Mesh and Cube. Changing either scalar, including crossing zero, must reuse the pipeline and material bindings. Keep the runtime dirty-write path, track validation and per-placement override semantics. Runtime and animation changes never save the asset or touch history. Inspector gestures retain the existing commit behavior.
- A custom graph with an unconnected constant zero coat can omit the coat branch and unused roughness dependencies in a compiled runtime variant. Never infer that optimization from the current value of an editable uniform. No per-frame graph traversal, texture resolution or CPU material classification.
- Use the existing face-oriented shading normal, including any normal map, for both layers. Keep the base metallic, roughness and occlusion semantics. Defer independent coat normals, tint, absorption, configurable index of refraction, transparency and emission. A shared normal means grain relief also perturbs the varnish highlight. Check that limitation on the walnut reference.

## Lighting contract for R1.5.2

Use the existing GGX distribution, correlated Smith visibility, roughness floor and Schlick Fresnel for a specular-only dielectric layer. Fix the index of refraction at 1.5, giving normal-incidence reflectance 0.04. Evaluate the base with its existing material parameters. For each light, let `B` be the base response and `C` the coat specular response, both before incident lighting and display conversion. Use the following single-scattering approximation.

```text
F(x) = 0.04 + 0.96 (1 − clamp(x, 0, 1))⁵
T    = (1 − F(N·L)) (1 − F(N·V))
BRDF = (1 − coverage) B + coverage (T B + C)
```

The coat specular term includes its own Fresnel evaluated at V·H. The transmission term attenuates both base diffuse and specular on the covered fraction. Preserve the diffuse and specular outputs for the existing lighting accumulator. Apply incident color, N·L, attenuation, cone weight and shadow visibility once. Keep the existing horizon and coincident-light guards. Decals modify the base color before lighting. Occlusion remains available for indirect light. Convert the accumulated linear result to the display space once.

This is an approximation without refraction or multiple scattering. R1.5.2 must compare against an independent numerical reference, integrate reflected energy under uniform illumination for dielectric and metallic bases, and investigate excess energy before acceptance. Include near-grazing directions, opposite vectors, both roughness endpoints, partial coverage and a moving directional, point and spot light. Compare floating-point results before display clipping. Zero coverage must bypass coat arithmetic.

## Storage decision for R1.5.1

At 1400 × 1050 the existing targets use 47,040,000 logical color bytes. The measured device limit is 32 bytes per sample. Another RGBA8 target would exceed it. Reconstructing position from depth could free space but would change both projection paths and the consumers of position in decals and directional shadow fitting. An extra geometry pass would repeat work and need depth and visibility agreement. The selected layout adds some arithmetic and leaves those paths intact.

| Attachment | Unchanged channels | Coated pixel encoding |
| --- | --- | --- |
| RGBA16Float albedo | Linear base RGB | A carries occlusion and the middle coat digit |
| RGBA32Float position | View XYZ and full object ID W | Unchanged |
| RGBA16Float normal | Octahedral normal XY | Z carries metallic and the low digit. W carries base roughness, the high digit and the coat tag. |

First saturate and round each coat scalar to an unsigned byte. If the coverage byte is zero, use the original [fragment outputs](../src/Renderer/shaders/fragmentStage.ts) unchanged. Otherwise let `P = coverageByte + 256 × roughnessByte`. Store the following digits using integer operations.

| Channel | Digit | Half exponent field |
| --- | --- | --- |
| Normal Z | `P % 56` | `1 + (digit >> 1)` |
| Albedo A | `(P / 56) % 56` | `1 + (digit >> 1)` |
| Normal W | `P / 3136` | `17 + (digit >> 1)` |

Each half uses the low bit of its digit for the sign. The ten fraction bits hold the corresponding base scalar rounded to the nearest integer from 0 through 1023. The first two digits range from 0 to 55 and the last from 0 to 20. All exponent fields are between 1 and 28, so the encoded values are finite and never subnormal. The 56 × 56 × 21 combinations cover all 65,536 byte pairs. Use WGSL `unpack2x16float` to construct the exact output values and `pack2x16float` to recover the bits after loading. Reconstruct `P` from the digits and divide decoded scalars by their respective maxima.

### Consumer rules

1. In [deferred combine](../src/Renderer/shaders/deferredCombine.ts), classify `abs(normal.w) >= 4` as coated first. Otherwise W in [−2, −1] is ordinary PBR, W ±0 is legacy, and W 1 is the clear value. Both PBR forms must bypass the legacy zero-normal background test and participate in cascade visualization. Positive coated tags would be missed by the current negative-only check.
2. Read packed channels with unfiltered `textureLoad` at the same pixel. Albedo alpha on a coated pixel is encoded data. Never filter, blend, clamp or use it directly as opacity or occlusion. Preserve the existing RGB sampling path for legacy and plain PBR. Decode only coated pixels, once before the light loops. Keep the original position and ID reads for decals, range circles, picking and outlines. Preserve the lifetime of the normal target before bloom reuses it.
3. Decode back to the ordinary base material while lighting integration is pending. Use test-only inputs for nonzero coats until R1.5.3. Keep the writer and reader together when changing the encoding.
4. Quantization applies only to coated pixels. The maximum ideal absolute error is 0.5/1023 for each base scalar and 0.5/255 for each coat scalar. Relative precision near zero can fall, especially for metallic and occlusion. Very small coverage rounds away. Check slow fades and polished highlight motion for visible steps before accepting the lighting path.

## Prototype evidence and remaining checks

Run `npm run test:rendering`. The built-in WebGPU checks render a 256 × 512 target with the actual three formats and read it back through a compute shader. The upper half covers all 65,536 byte pairs, including 65,280 coated cases. The lower half independently uses the R1.4 surface packer on the same base inputs. The test checks front and back normal coordinates, RGB, view positions and IDs as well as the scalar round trip.

| December 18 WebGPU result | Measurement |
| --- | ---: |
| Active coat byte pairs recovered | 65,280 / 65,280 |
| Zero-coverage cases matching R1.4, ignoring inactive coat roughness | 256 / 256 |
| Maximum coated base scalar error | 0.00048877 |
| Maximum uncoated reference error | 0.00097647 |
| Additional logical color attachment storage | 0 bytes |

The original [CPU prototype](rendering-r1.0.md) used half-float rounding in JavaScript. On this GPU the existing uncoated attachment conversion reached nearly one half-float step in the roughness tag. The test therefore measures the actual uncoated reference separately and requires exact agreement at zero coverage. The coated limit stays below 0.0005. No production frame timing or visual improvement is claimed for this prototype.

## R1.5.1 — Deferred surface integration

The [fragment generator](../src/Renderer/shaders/fragmentStage.ts) emits the encoder only for opaque PBR shaders with the internal `coat` setting. These shaders supply `surfaceCoat`, a two-component vector of coverage and coat roughness. The [benchmark](../tests/performance/coat-storage.mjs) originally supplied a test uniform. It now uses Standard PBR directly. The normal comes from the existing geometric or normal-mapped path and receives the same face correction. Other shaders keep their ordinary surface writes. RGB and alpha preview channels disable the coat layout.

The renderer checks the submitted deferred pipelines before the geometry pass clears its batch list. This reads layout flags once per distinct pipeline, without walking material properties or inspecting uniform values. The ordinary lighting pipeline specializes `enableCoat` to false. The [combine pass](../src/Renderer/RenderPasses/CombinePass.ts) creates and caches a second lighting pipeline on first use of a coat-capable shader. Checkerboard and cascade debug pipelines accept either layout. Moving coverage through zero leaves the selected pipeline unchanged.

The [lighting reader](../src/Renderer/shaders/deferredCombine.ts) classifies both signs of the tag before checking for background or visualizing cascades. Coated pixels recover the base metallic and roughness before the existing light loops. The helper also reconstructs occlusion and both coat values. The compiler can eliminate unused results, including the extra alpha load, until lighting consumes them. These timings cover storage and base lighting only. R1.5.2 adds the second highlight.

### Integration checks

- The mixed test reads the live normal and albedo attachments before bloom reuses the normal texture. It checks both tag signs, zero and sub-threshold coverage, a legacy lit card, a lit billboard and the clear value. The exhaustive GPU test still checks all 65,536 byte pairs.
- When the base values are exactly representable in both layouts, the mixed and disabled frames must match pixel for pixel in perspective and orthographic views, with checkerboard preview and fitted directional shadows. Other base values can round differently on coated pixels. The plain and zero-coverage captures must match exactly even with arbitrary base roughness.
- The same fixture exercises picking, the selection outline, decal blending and directional, point and spot lighting. It compiles composited, RGB and alpha preview modules. The ordinary shader editor tests cover live preview, history and reopening.
- Recheck precision on another WebGPU backend when available. Profile the first compilation of the optional combine pipeline and gradual coat transitions on polished materials before widening use. The steady measurements exclude first-use compilation.

### Reproduction

Run the commands sequentially on the reference machine. The first command reads the original Music Room through the GET-only proxy. The others use isolated lab scenes. Omit `--verify` on systems with different capture hashes.

```sh
npm run bench:rendering -- --verify 14 252
npm run bench:rendering -- --maps --verify --frames 3
npm run bench:rendering -- --coat --verify
npm run test:rendering
```

### Storage cost

[Coat measurements](../tests/performance/rendering-r1.5.1-coat.json) on the Apple M1, Chrome 159, Metal 3, 1400 × 1050. Each pair is median / p95 in milliseconds over 41 frames. Geometry and lighting are individual GPU passes within the sampled frame. Queue completion is a separate continuous series. The fixture keeps the camera, four spheres and two legacy cards fixed.

| Writer and reader | Geometry | Deferred lighting | GPU frame | Queue completion |
| --- | ---: | ---: | ---: | ---: |
| Plain PBR | 1.507 / 2.556 | 2.687 / 4.325 | 9.372 / 11.010 | 4.6 / 6.2 |
| Coat uniform at zero | 1.180 / 2.621 | 2.425 / 4.063 | 9.896 / 13.304 | 4.1 / 5.9 |
| Nonzero coverage | 1.245 / 2.490 | 2.490 / 4.522 | 9.503 / 11.010 | 4.0 / 5.8 |

All three cases kept six mesh draws and 20 steady buffer writes totaling 7,124 bytes, with zero material writes after warmup. The three attachments still use 47,040,000 bytes at this resolution. Both active and zero coverage use one shared writer pipeline and one cached combine variant. In this run the nonzero case took 0.131 ms more GPU time at the median than plain PBR. The zero case had the highest frame p95 despite lower median geometry and lighting times. Treat small differences as inconclusive given the fixed order, short samples and variation between runs.

### Compatibility measurements

All nine baseline captures and ten map captures matched their references. Draw counts, batching, buffer writes and attachment sizes stayed unchanged. The following GPU frame times use the same hardware and 41-frame sampling method as the storage test. The control ran from a clean archive of commit `b335dbe0` after the integration run.

| Scene | [Saved R1.4](../tests/performance/rendering-r1.4.json) | [Same-session R1.5.0 control](../tests/performance/rendering-r1.5.1-control.json) | [R1.5.1](../tests/performance/rendering-r1.5.1.json) |
| --- | ---: | ---: | ---: |
| Lab | 8.782 / 10.945 | 9.503 / 11.469 | 9.306 / 11.534 |
| Custom PBR | 9.372 / 11.010 | 9.961 / 11.141 | 9.699 / 11.272 |
| Standard PBR | 8.520 / 11.338 | 9.044 / 9.241 | 9.568 / 11.731 |
| Music Room | 8.585 / 14.680 | 9.110 / 9.241 | 9.896 / 12.517 |

Values are median / p95 in milliseconds. With coat decoding disabled, Music Room and Standard PBR medians were 0.786 and 0.524 ms higher than the control. The other two medians were slightly lower. Music Room host time rose from 0.9 / 1.3 to 1.4 / 1.8 ms while queue completion fell from 9.5 / 10.3 to 8.2 / 10.2 ms. Earlier trials before specializing the combine pipeline ranged from 8.126 to 9.896 ms for the Music Room median. Repeat with alternating control and integration runs before attributing the difference to storage or claiming timing parity.

## R1.5.2 — Layered direct lighting

The [deferred reader](../src/Renderer/shaders/deferredCombine.ts) now passes coverage and coat roughness from the packed attachments to the [PBR lighting functions](../src/Renderer/shaders/functions/pbr.ts). Each pixel prepares both roughness terms once. Both layers share the normal, half vector, light color, attenuation and shadow test. The second GGX highlight is colorless even over a tinted metal. Only covered pixels evaluate the extra specular term and transmission. Uncoated pixels in a mixed draw skip both. The ordinary pipeline still specializes coat support away.

R1.5.2 used a test fixture for coat inputs. Repeat the commands under [Reproduction](#reproduction). For visual inspection, add `--capture /tmp/coat` to the coat benchmark and compare the plain, zero and coated images for each light direction.

### Numerical checks and energy limits

The [GPU probe](../tests/rendering/coat-lighting.mjs) compares separate linear diffuse and specular channels against a double-precision reference using the angle bisector and Smith masking functions. It exercises opposite and grazing vectors, metal and dielectric mixtures, roughness endpoints, shadow weights and all 256 stored coverage values.

The [hemisphere integral](../tests/rendering/coat-energy.mjs) measures reflected energy under unit illumination. It samples incoming directions for diffuse and GGX half vectors for specular to resolve narrow highlights. Each row reports the maximum full-coverage result across coat roughness 0, 0.35 and 1 for one base and view. Partial coverage interpolates linearly between the plain and coated results. The test covers six view angles and three base roughness values. A separate 768 × 768 integration confirmed the following 192 × 192 results to three decimals.

| Smooth white dielectric, N·V | Plain | Fully coated |
| ---: | ---: | ---: |
| 1.0 | 1.000 | 0.919 |
| 0.2 | 1.300 | 1.061 |
| 0.1 | 1.546 | 1.038 |

**Known limitation.** The base diffuse term uses Fresnel at V·H. Under uniform illumination, that leaves substantial diffuse energy at grazing views even as the smooth specular response approaches unity. This excess exists at zero coat. The two transmission factors reduce it on covered surfaces, but cannot eliminate it for every bright white base. The highest fully coated results sampled for 80% linear gray and white metal were 0.978 and 0.964 respectively. The test guards against introducing excess where the base stays within budget or increasing existing excess. A separate change to base diffuse energy allocation would affect existing PBR materials and requires new reference comparisons. Preserve the zero-coverage contract here and avoid masking excess by clipping intermediate lighting.

### Compatibility and timing

On the same M1 as R1.5.1, alternate a clean archive of `170227b5` (A) and this lighting implementation (B). Each cell gives the median / p95 GPU frame time in milliseconds for 41 samples. These scenes have no active coat. Both pairs matched all nine baseline captures and the saved resource counts. The Music Room median increased by 0.131 ms in each pair. Other scenes varied in both directions. These short runs on one backend cannot establish the cause.

| Scene | A1 | B1 | A2 | B2 |
| --- | ---: | ---: | ---: | ---: |
| Lab | 9.634 / 11.534 | 9.372 / 10.879 | 9.372 / 11.862 | 9.896 / 11.862 |
| Custom PBR | 10.093 / 11.731 | 9.699 / 11.665 | 9.437 / 11.141 | 9.765 / 11.993 |
| Standard PBR | 9.699 / 11.665 | 9.699 / 11.534 | 9.830 / 11.272 | 9.437 / 11.403 |
| Music Room | 9.503 / 13.828 | 9.634 / 13.631 | 9.568 / 13.631 | 9.699 / 14.025 |

The [coat benchmark](../tests/performance/rendering-r1.5.2-coat.json) passed 824 numerical cases and tracked the highlight across three positions for each light type. In both camera projections, coated regions showed attenuation and a second highlight while the uncoated half of the image stayed identical. The two zero-coat captures matched plain PBR exactly. All ten map captures matched R1.4.

| Material lab, median / p95 ms | Deferred lighting | GPU frame | Queue completion |
| --- | ---: | ---: | ---: |
| Plain PBR | 2.818 / 5.177 | 10.093 / 11.928 | 4.3 / 6.0 |
| Coat uniform at zero | 2.490 / 4.588 | 9.896 / 11.928 | 4.1 / 6.0 |
| Nonzero coverage | 2.425 / 5.243 | 9.961 / 11.534 | 4.3 / 6.1 |

All cases kept six draws, 7,124 bytes of steady buffer writes, zero repeated material uploads and 32 bytes per deferred sample. These results cover four spheres under a single light. The small median differences do not establish a speedup or predict full-screen, many-light cost. Recheck larger coated areas and first-use compilation in R1.5.5.

## R1.5.3 — Authoring and runtime

Select a Standard PBR material in the Inspector. Set Roughness to 0.7, Clear Coat to 1 and Coat Roughness to 0.15. Move a direct light across the surface to see the narrow highlight over the broader base response. Increase Coat Roughness to soften it. Returning Clear Coat to zero preserves the selected finish for the next edit. Existing materials open at zero coverage and 0.1 coat roughness without a database write.

In Shader Graph, select PBR on Display. Clear Coat and Coat Roughness follow Normal. For a shared mask, select Linear Data on Sample Texture and connect red to Clear Coat and green to Coat Roughness. Switching lighting models hides the ports while retaining wires and values. The composited preview shows lighting. RGB and alpha previews show the underlying graph output.

Standard PBR always binds both floats so a live edit, runtime write or animation can cross zero without changing the pipeline. Custom graphs with unconnected zero coverage omit the coat layout and any dependencies used exclusively by coat roughness at runtime. Editing keeps the inputs live. Coverage and finish are saturated when encoded. The Inspector clamps both to the unit interval.

- Mesh and Cube use the existing per-placement parameter handles `clearCoat` and `coatRoughness`. Runtime changes and animation poses leave the saved material alone. Standard PBR tracks use the existing float format, for example `material:Mesh:0:float:clearCoat`.
- The companion server validates these two IDs for Standard PBR in `app/services/AnimationClips.ts`. Deploy that change with the editor so saving a clip succeeds. The database schema is unchanged.
- Run `npm run test:scene-history` for database round trips and track validation. Run `node tests/rendering/run.mjs` for Inspector gestures, live previews, history, model changes, saved values, animation and texture masks. The linear mask test compares the rendered pixels against equivalent Standard PBR scalar values.

### Production controls and measurements

The [41-frame coat benchmark](../tests/performance/rendering-r1.5.3-coat.json) now uses the production Standard PBR fields. On the reference M1 the custom graph with literal zero coverage measured 9.568 ms median GPU time, Standard PBR at zero measured 10.093 ms and active Standard PBR measured 10.355 ms. These short fixed-order samples suggest rechecking disabled cost in R1.5.5. All three cases kept six draws and 7,124 bytes of steady writes with no repeated material uploads. All six coat captures matched R1.5.2. The nine baseline and ten map captures also matched their references.

## R1.5.4 — Finish Studio

Open **Finish Studio • Lacquer and Walnut** in the project picker, open the **Finish Studio** scene and select **Output**. The default camera is **Duet**. Use **Piano detail** or **Walnut detail** for close inspection. The reference captures use 4:3. The local project and scene IDs are 16 and 254. The lab owns its materials, graph and textures independently of both Music Room projects.

![Duet camera showing the lacquered upright and compass rose cabinet](rendering-comparisons/finishes-duet.webp)

### Editing the finishes

Select a material in the **Finishes** folder. To compare highlights, move **Traveling light** under **Lighting** from its saved position (0.44, 1.41, 2.1) toward (−1.6, 1.2, 1.8). Undo the move to restore the starting view.

| Material | What to try |
| --- | --- |
| Piano lacquer | Standard PBR with nonmetallic blue-black paint, roughness 0.39, Clear Coat 1 and Coat Roughness 0.14. Set Clear Coat to zero to isolate the broad base highlight. Restore it and increase Coat Roughness to soften the small highlight. |
| Walnut • Compass rose | The cabinet door uses the **Walnut • Layered finish** graph. Set Marquetry or Border to zero independently. Compare Varnish at 0 and 0.86 with the light near the upper edge. |
| Walnut • Plain veneer | The surrounding case uses the same graph with Marquetry and Border at zero, Varnish at 0.56 and CoatRoughness at 0.3. Editing this material leaves the door unchanged. |

| Piano detail | Walnut detail |
| --- | --- |
| ![Lacquer highlight above the keys](rendering-comparisons/finishes-piano.webp) | ![Walnut door, inlay and edge detail](rendering-comparisons/finishes-walnut.webp) |

The [walnut graph](../tests/rendering/finishes/materials.mjs) uses three [generated textures](../tests/rendering/finishes/maps.mjs) at 1024 × 1024. Each panel uses one UV square.

- **Veneer** reads bookmatched wood as sRGB. **Grain** blends from BaseTint to the sampled color. **BaseRoughness** controls the underlying finish.
- **DetailMask** reads linear data. Red blends InlayTint through **Marquetry**. Green blends BorderTint through **Border**. Blue adds **Scratches** to **CoatRoughness**, so wear is most apparent in a highlight. Turning **Varnish** off removes the wear response without changing the wood color.
- **Relief** reads a linear tangent-space normal map. **ReliefStrength** is 0.16 because the same normal affects the grain and the varnish. Strong relief breaks up the second highlight. Direct lights produce the highlights in this scene. Reflections of surrounding objects remain future work.

![Same Duet view with the point light moved left](rendering-comparisons/finishes-moving.webp)

### Verification

Run `npm run test:finishes` for a fresh in-memory scene. Use `npm run test:finishes -- --project 16 --capture /tmp/finish-review` with the local editor running to read the saved project through the GET-only proxy. Substitute the local project ID if needed. The test expects the original object names and material settings. With no project selected, `--export /tmp/finish-assets` writes the graph, materials and scene descriptors with fixture-local IDs plus the three PNG maps.

The [WebGPU check](../tests/rendering/finishes/visual.mjs) waits for a stable image after changing cameras, varies nine material controls one at a time and checks exact pixel restoration after each reset. It also checks shared pipeline reuse and moves the point light in memory. All four WebP captures matched byte for byte between the fresh fixture and the reopened project on the reference M1. The smallest observed response was 8,051 pixels for Scratches at 1440 × 1080.

## R1.5.5 — Regression and performance

### Reproduction

Run these tests sequentially on an idle machine. The two saved projects require the local editor server. The Music Room and Finish Studio checks use a GET-only proxy. The other tests use temporary browser profiles and in-memory scenes. Omit `--verify` on different hardware or browser versions to skip exact image comparisons.

```sh
npm run bench:rendering -- --verify 14 252
npm run bench:rendering -- --coat --verify
npm run bench:rendering -- --maps --verify
npm run test:finishes -- --verify
npm run test:finishes -- --project 16 --frames 41 --verify
```

- **First use.** The [probe](../tests/performance/coat-cost.mjs) starts before creating the material lab. It records asynchronous pipeline requests and the synchronous call that creates the optional deferred lighting pipeline. Requests can overlap. The synchronous call can leave work for submission. Use the first frame through queue completion to include that work. Cold scene load also includes mesh creation and material preparation. Renderer initialization and browser startup are excluded.
- **Cached use.** The lab exchanges four prebuilt materials between plain and coat-capable pipelines 20 times. Switch time includes drawing and waiting for the queue. A separate path alternates zero and full coverage on a single placement while changing coat roughness. The map benchmark rebuilds material bindings for five layouts with textures already resident.
- **Lifetime.** The harness watches retired buffers and bind groups through weak references, releases the fixture and collects garbage from a later browser task. This checks whether JavaScript still holds the objects. WebGPU does not expose the driver's reclamation time or physical allocation size. The manager intentionally keeps the current shared material defaults. Mesh and instance buffer destruction is checked separately.
- **Frame cost.** GPU timestamps are sampled separately from continuous CPU submissions. The sphere lab rotates which of the three modes runs first. Finish Studio reverses the order on each successive pair of samples. Only the selected material changes between its authored coverage and zero. Both variants keep the dynamic pipeline. No image readback runs inside the timed series.

### Measurements

[Recorded results](../tests/performance/rendering-r1.5.5.json) from December 18, 2026 on an Apple M1 with Chrome 159 and Metal 3. Values are GPU median / p95 in milliseconds over 41 frames per mode unless noted. The lab uses 1400 × 1050 and Finish Studio uses 1440 × 1080. Pass percentiles are independent and cannot be added to recover the frame percentile.

| View and material | Frame | Geometry | Deferred lighting |
| --- | ---: | ---: | ---: |
| Lab, literal zero in custom graph | 8.716 / 13.763 | 1.114 / 5.571 | 1.901 / 6.095 |
| Lab, Standard PBR at zero | 7.340 / 15.532 | 1.376 / 4.063 | 2.228 / 5.177 |
| Lab, Standard PBR with coat | 7.471 / 14.156 | 1.245 / 4.915 | 2.228 / 7.537 |
| Piano, zero | 5.439 / 10.551 | 0.852 / 6.029 | 2.556 / 3.539 |
| Piano, authored | 4.784 / 8.978 | 0.655 / 3.146 | 2.687 / 4.588 |
| Walnut, zero | 5.243 / 8.847 | 0.786 / 3.801 | 2.294 / 4.522 |
| Walnut, authored | 5.439 / 12.386 | 0.786 / 3.146 | 2.884 / 4.260 |

The clearest median lighting increase was 0.590 ms on the walnut close-up. Walnut frame p95 also rose by 3.539 ms even though lighting p95 fell. Frame variability exceeds several of the measured differences. The piano result does not establish a speedup. Retest the converted room under its own lights before drawing conclusions about its cost.

All three lab modes kept six draws, 47,040,000 logical deferred color bytes, 7,124 bytes of steady writes and no repeated material uploads. Plain and zero coverage matched under both light positions. All six coat captures matched R1.5.2 and all ten map captures matched R1.4.

### Startup, switching and lifetime

- The coat pipeline request took 0.1 ms on the host in the full run and fell below timer resolution in a second browser profile. The first complete lab frames took 64.3 and 65.6 ms respectively, including other first-use work. The entire lab load through that frame took 120.1 and 106.6 ms. These timings cannot isolate driver compilation.
- Twenty cached switches between prebuilt material sets took 6.35 / 9.90 ms through queue completion. The first placement override allocated one uniform buffer and one bind group. Each of 32 paired edits crossing zero uploaded once. Unchanged frames uploaded nothing for that material. Reset restored sharing. No new pipelines were observed.
- The first separate-map switch with a normal map took 25.4 ms. Across 25 cached layout changes the median / p95 was 8.9 / 13.0 ms. Four materials per change replaced 100 uniform buffers and 100 bind groups with no new pipelines or textures. Logical uniform allocations totaled 4,480 bytes, up from 3,200 in R1.4. Keep layout changes out of per-frame animation.
- No JavaScript references survived collection for the five watched coat bindings or the 105 watched map bindings. Both labs released all tracked geometry and instance buffers.

### R1.4 comparison

Two alternating pairs used clean archives of R1.4.6 (`22c84591`) and R1.5.4 (`f4441bbe`). R1.5.5 changes only tests and documentation. All four runs matched the [R1.4 reference](../tests/performance/rendering-r1.4.json) for nine images, the room input digest, cameras, placements, materials, batching, resource counts, steady writes and control samples.

| View | R1.4 A1 | R1.5 B1 | R1.4 A2 | R1.5 B2 |
| --- | ---: | ---: | ---: | ---: |
| Legacy lab | 8.782 / 12.583 | 7.799 / 13.369 | 7.274 / 14.025 | 7.340 / 11.928 |
| Custom PBR | 7.864 / 12.845 | 7.602 / 15.139 | 8.258 / 12.321 | 7.406 / 15.466 |
| Standard PBR | 7.406 / 13.173 | 7.274 / 13.500 | 6.947 / 11.403 | 8.061 / 13.107 |
| Music Room | 6.947 / 11.862 | 6.291 / 13.173 | 5.833 / 12.714 | 5.833 / 12.714 |

The custom PBR p95 rose in both initial pairs. To check for an order effect, I repeated just that fixture for 101 GPU samples per run in B3, A3, B4, A4 order. Both archives used the same timing helper with pass reporting enabled. Both light positions still matched R1.4.

| Custom PBR | Frame | Geometry | Deferred lighting |
| --- | ---: | ---: | ---: |
| R1.5 B3 | 7.012 / 14.156 | 1.376 / 5.439 | 2.097 / 6.160 |
| R1.4 A3 | 7.799 / 13.304 | 1.245 / 5.243 | 1.966 / 5.833 |
| R1.5 B4 | 6.750 / 11.469 | 0.655 / 4.653 | 1.049 / 5.308 |
| R1.4 A4 | 7.733 / 14.287 | 1.376 / 5.177 | 2.228 / 5.767 |

The p95 difference changed sign and neither pass showed a consistent increase. The original room had equal or lower median GPU times and host medians of 1.4–1.5 ms on R1.5. These runs establish visual compatibility on this adapter. They leave small timing differences unresolved. Recheck on another backend and keep the original room intact for R1.6.

### Fades and highlights

Fresh and reopened Finish Studio matched all four reference WebPs, including the moving light. The [fade check](../tests/rendering/finishes/transitions.mjs) compared raw display pixels at zero, 0.001, 1/255 and 32 more points through full coverage. The two lowest values matched exactly. Every sampled increase from 1/255 onward produced a response and both materials restored exactly.

The first nonzero step changed an RGB channel by up to 11 of 255 levels on piano lacquer and 3 on walnut. In the fresh fixture, 1,386 piano pixels exceeded four levels in any channel, about 0.09% of the frame. No walnut pixels crossed that threshold. The largest changes between sampled points were 56 and 14 levels respectively, with most intervals spanning eight coverage codes. Check slow fades on bright piano highlights during R1.6. The existing eight-bit coverage encoding can produce a visible first step even when the authored control moves continuously.
