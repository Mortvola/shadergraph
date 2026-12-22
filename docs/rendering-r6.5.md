# R6.5 — Diffuse transport

[Project plan](rendering-r6.md#r65--indirect-lighting) · [Room reports](../tests/performance/rendering-r6.5.json) · [Reference enclosure](rendering-r6.md#r63--technique-selection)

R6.5 produces scene-linear CPU lightmaps and directional probe data on explicit request. It leaves the saved project and normal drawing unchanged. R6.6 will consume the results in the renderer. R6.7 owns editor actions, dependency tracking and publication.

## Inputs and ownership

1. Resolve the scene and update transforms. Supply selected fixed lights and placement eligibility to [captureIndirect](../src/Renderer/Indirect/Capture.ts). Capture uses expanded scene references, excludes inactive and movable nodes, and separates cap and edge materials. Keep contributor selection separate from atlas reception. Small fixed details can occlude and reflect without receiving a tile.
2. Provide constant linear albedo, metallic fraction and optional emitted radiance per finish. [reflectance](../src/Renderer/Indirect/Reflectance.ts) can average a named resident base-color texture on a 16 × 16 grid in linear space. The room test opts into the custom Surface slot and omits compensating Gain. Unrecognized colors use neutral 0.6. This approximation misses local texture variation, arbitrary graph logic, texture-driven metallic and transparency. Provide explicit finishes for custom emitters. A selected lamp and an emitting surface with the same placement key are rejected. For separate placements the caller must select only one representation of the same source.
3. [snapshot](../src/Renderer/Indirect/Snapshot.ts) copies world triangles, material values and selected photometry. Point and spot sources use the editor's attenuation and radius conventions. Directional light uses the world direction toward the source. Only reflected analytic light enters the bake. Direct illumination and direct shadows stay live. The optional uniform sky is incoming radiance on misses. When supplied, replace the live diffuse environment term for valid baked samples. Preserve specular reflection in either case.
4. [bakeIndirect](../src/Renderer/Indirect/Bake.ts) returns placement bindings, Float32 RGBA levels and an optional field. RGB is incident irradiance divided by π. Alpha marks valid padded rectangles. Apply receiver diffuse response once in R6.6. Visibility is already in the integral. Do not darken baked lighting again with a second geometry occlusion estimate. Never reconstruct direct shadows from the atlas.

## Solver

The [triangle tree](../src/Renderer/Indirect/TriangleTree.ts) partitions world triangles along the longest axis. It supports nearest hits and early termination on a shadow or visibility segment. Back faces block rays. Front sides reflect and emit. Mirrored placements preserve the source facing direction. The solver uses geometric normals, a 0.1 mm origin offset and opaque surfaces. Coplanar detail and very thin or badly scaled meshes need review.

[Transport](../src/Renderer/Indirect/Transport.ts) starts with cosine-weighted golden-angle hemisphere samples. At each hit it evaluates visible direct light with a Lambertian response and adds emission. Additional diffuse bounces use a deterministic continuation per path, up to eight. The room trials measure one bounce. Increasing bounces or samples costs more. Low ray counts can produce structured error and miss small emitters. No denoiser, transmission or specular transport is included.

Rasterization uses chart triangle remaps to interpolate world positions at texel centers. Extend covered values within each tile before the two aligned box reductions. Empty charts use probe fallback. The solver periodically yields during sampling and accepts an abort signal and progress callback. Capture, packing, reduction and individual integrals are synchronous. The 300,000 triangle and 131,072 probe limits bound this first implementation. These are bake limits only.

[Probe sampling](../src/Renderer/Indirect/Probes.ts) integrates the sphere and stores cosine-convolved first-order coefficients. RGB occupy three consecutive volumes, each with four coefficients per site. The grid is X-fastest with inclusive minimum and maximum positions. Reject sites with a majority of back-face hits. The CPU reference checks visibility to each trilinear neighbor and renormalizes surviving weights. Outside the field or with no valid neighbors it returns undefined for live fallback. R6.6 needs a bounded GPU visibility representation. Unconditional filtered reads alone can leak through partitions. The CPU tree and per-neighbor ray tests are preparation and validation tools only.

## Verification

The [controlled tests](../tests/rendering/indirect.mjs) triangulate the R6.3 enclosure including its sloped ceiling, partition and three furniture proxies. A 48 × 64 floor with 512 rays per point isolates incoming spill with black surfaces and sky radiance 2.

| Opening | R6.3 reference | Triangle transport |
| --- | ---: | ---: |
| Both | 0.11827 | 0.11893 |
| Upper gap | 0.03127 | 0.03173 |
| Passage | 0.08700 | 0.08721 |
| Sealed | 0 | 0 |

The neutral overhead reflector returned 0.45513 in each channel. Changing its albedo to (0.8, 0.1, 0.05) returned (0.72821, 0.09103, 0.04551). A fixed blocker reduced the red channel to 0.00064. Marking it movable, making it emissive and translating it preserved the unblocked result. Other checks cover directional and spot attenuation, mirrored emission, fully metallic surfaces, source duplication, snapshot isolation, mip padding, sky replacement, second bounce, cancellation, directional probe response, interior rejection and a thin partition.

Run `npm run test:indirect` for the controlled tests and archived results. Run `node tests/performance/run-bake-room.mjs` with the R6.0 project on localhost port 3000 for a new [room trial](../tests/performance/bake-room.mjs). The isolated browser permits only API reads.

## Music Room measurements

Two Chrome 159 runs used 1,083 fixed placements, 142,384 triangles and 91 sampled textures. Only the calibrated 1,800 lm, 3000 K fixture was selected. The adjoining source is tested separately in the enclosure. No window, hall, environment or compensating fill light contributes to this trial. The saved 1,205-placement scene rendered identically before and after the experiment.

| Case | Texels/m | Rays per texel / probe | Mapped charts | Covered texels | Valid probes of 1,728 | Total seconds, runs 1 / 2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Preview | 16 | 2 / 32 | 262 | 117,748 | 1,670 | 3.73 / 3.04 |
| Full resolution | 32 | 12 / 128 | 450 | 483,017 | 1,671 | 47.56 / 46.31 |

Each total includes the shared texture preparation (628 / 26 ms) and snapshot (88 / 97 ms). Each run prepared these once before the preview. Page sums, maxima, lit counts, covered texels, probe validity and three moving-receiver samples repeated exactly. The full run used a 12 × 9 × 16 field. At table height, red irradiance divided by π changed from 0.08591 to 0.07634 over the first 7.5 cm. No table geometry participated in the bake.

Both cases met the 5 s preview and 60 s full-resolution targets for these specific settings. The full-resolution sample count is a timing point, not a convergence claim. Tracked full-resolution arrays totaled 50.61 MiB including 30,755,200 bytes for triangles, tree and material indices, 22,104,768 bytes for output and 210,528 bytes for the largest padding operation. These figures omit JS object overhead, transient chart copies, driver resources and GC. The 128 MiB peak target still needs profiling with editor publication. There is no GPU upload of the results yet.
