# R1.0 rendering baseline and decisions

December 18, 2026 · [Rendering plan](rendering-system.md) · [Recorded measurements](../tests/performance/rendering-r1.0.json)

The control uses the renderer at `82bc27c2`. This milestone adds tests and measurements only. The surface and packing decisions below guide R1.1 onward.

## Reproduce the comparison

```sh
npm run bench:rendering
npm run bench:rendering -- --capture /tmp/rendering 14 252
npm run test:rendering
```

The first command runs the [material lab](../tests/rendering/material-lab.mjs) without an editor server. The second adds the refined Geometry Study with the editor running on localhost port 3000. Substitute local project and scene IDs when necessary. The browser receives a blank page and only GET requests to the editor API are forwarded. Camera changes stay in memory. The third runs a three-frame lab smoke test alongside existing rendering checks, including geometry picking and selection across instance batches. The [original mesh benchmark](../tests/performance/mesh.mjs) retains its 331 Cube and 24 material checks.

Use the default 41 frames for comparisons. To save machine-readable results run `node tests/performance/run-rendering.mjs --capture /tmp/rendering 14 252 > /tmp/rendering.json`. Compare the camera transforms and input digest before comparing images. The digest covers sorted request URLs and response body hashes, so unrelated project metadata can change it. Image hashes identify these WebP files. Use pixel tolerances across devices and compare uncompressed control pixels before WebP encoding.

### Material lab

| Key from the left | Key from the right |
| --- | --- |
| ![Left key](rendering-comparisons/lab-left.webp) | ![Right key](rendering-comparisons/lab-right.webp) |

Four identical spheres represent lacquer, leather, brass and paper from left to right. All use one legacy lit shader with different tints. Their highlights currently share the same falloff. A 36° camera and directional light isolate that limitation. Below them, lit and unlit cards sample the same gray texel. Only the light rotates between captures.

### Music Room

| Reference Photo · IMG_6756 | Reference Photo 2 · IMG_6757 | Reference Photo 3 · IMG_6761 |
| --- | --- | --- |
| ![Table, piano and sofa](rendering-comparisons/room-1.webp) | ![Drawer, map and stand](rendering-comparisons/room-2.webp) | ![Window, bench and entry](rendering-comparisons/room-3.webp) |

Output at 1400 × 1050, 4:3, saved 52.7855° vertical field of view. All three use the saved evening lighting with 19 lights, real-time shadows off, baked shading intact and the normal renderer defaults. The [earlier morning preview](mesh-comparisons/music-room-morning-6761.png) used temporary light overrides. Exact override values were unavailable for this run. Keep it separate from the evening control.

## Measurements

Apple M1, 8 GiB unified memory, macOS arm64, Chrome 159.0.8154.108, Metal 3 with WebGPU timestamps. Times are milliseconds, median / p95 over 41 frames per series.

| Workload | Host through submission | Through queue completion | GPU timestamps |
| --- | ---: | ---: | ---: |
| Lab, steady | 0.2 / 0.4 | 4.1 / 6.1 | 9.175 / 11.665 |
| Lab, alternating lacquer tint | 0.1 / 0.3 | 3.8 / 5.8 | 8.913 / 11.928 |
| Room, Reference Photo steady | 1.6 / 2.4 | 8.4 / 10.5 | 8.913 / 13.894 |

Host elapsed time includes transform updates, draw submission and any edit. It excludes editor UI and is a CPU cost proxy. Each draw waits for completion before starting another. GPU measurements run separately with 155 ms gaps for the renderer timestamp throttle. Power state and sampling overhead can make these higher than continuous queue times. Compare like series only. GPU results are null when unsupported. Steady frames redraw static content without advancing animation.

| Counter | Lab | Room |
| --- | ---: | ---: |
| First completed frame including fixture load, single observation | 97.4 ms | 3,605.4 ms |
| Placements / materials | 6 / 6 | 1,159 / 100 |
| Mesh draws / batches | 6 / 6 | 230 / 230 |
| Geometry buffer bytes | 110,560 | 1,192,120 |
| Allocated instance buffer bytes | 960,000 | 36,800,000 |
| Estimated sampled texture bytes | 4 | 102,681,840 |
| Steady writeBuffer calls / bytes | 20 / 7,124 | 692 / 191,604 |
| Of which instance bytes | 960 | 185,440 |

Cold timing starts after renderer creation and includes local API reads and input hashing for the room. Mesh draws exclude full-screen and editor passes. Buffer sizes are logical allocations. Texture estimates use four bytes per texel for the 100 loaded room textures, excluding the unreferenced walnut default. Physical residency, driver overhead, total pipeline memory and actual bus traffic are unavailable. Deferred color storage is additional.

The first tint override produced 22 writes totaling 9,364 bytes including one write to the targeted material buffer. The next unchanged frame returned to 20 writes with zero to that buffer. Both fixtures had zero subsequent geometry writes or rebuilds. Preserve those invariants and the legacy batch counts. Investigate any repeatable legacy slowdown on matched runs before enabling new defaults. The steady instance uploads are a separate existing cost.

## Color contract

1. [TextureManager](../src/Renderer/Textures/TextureManager.ts) requests `createImageBitmap` with color conversion disabled. External image copy applies the asset's Y flip and leaves destination color space at the browser's sRGB default. Profile handling and alpha conversion at that boundary can affect bytes. The fallback and loaded textures use `rgba8unorm`.
2. [Sample Texture](../src/Renderer/ShaderBuilder/Nodes/SampleTexture.ts) filters normalized values without an sRGB transfer. Byte 128 means 0.50196 for both legacy color and numerical data. [Display](../src/Renderer/ShaderBuilder/Nodes/Display.ts) passes a vec4 through unless a connected Alpha replaces its fourth channel. Shorter inputs use the Alpha port.
3. [Fragment output](../src/Renderer/shaders/fragmentStage.ts) writes lit color to half-float albedo. [Deferred combine](../src/Renderer/shaders/deferredCombine.ts) mixes decals, applies ambient 0.25 and Blinn–Phong lighting including albedo-tinted specular (strength 0.5, shininess 2), then writes alpha one. Unlit output bypasses lighting. [Bloom](../src/Renderer/shaders/bloom.ts) can add bright RGB. There is no explicit transfer function or tone mapper in that composite.
4. [Renderer](../src/Renderer/Renderer.ts) configures a premultiplied Display P3 canvas in `rgba16float`. The format stores numbers without automatic gamma correction. The browser manages presentation. The lab injects bytes directly via writeTexture to isolate sampling from import. The sRGB 2D canvas readback measured unlit 128 under both keys and lit 128 then 70. This neutral check cannot establish wide-gamut accuracy.

Preserve that entire path for existing shaders. For PBR, keep linear sRGB primaries through lighting. Interpret each binding independently. Decode encoded base color and emission RGB once, preferably through an sRGB view for correct filtering. Byte 128 then gives 0.21586. Keep linear colors, alpha, normal and ORM values linear (128 remains 0.50196). Provide byte-preserving import for data. Verify a shared image through both bindings including colored and translucent texels. Convert picker values once at the authoring boundary. Exposed linear values and graph arithmetic need no extra decode.

For mixed frames initially transform PBR results to Display P3 primaries and apply the display transfer once at the deferred output before joining the legacy composite. This retains the existing display-space blending and bloom limitation. Use a bounded SDR reference until the HDR work can move composition and presentation into separate stages. Do not apply a global correction to legacy pixels.

## Deferred layout decision

Keep all three [attachments](../src/Renderer/RenderPasses/DeferredRenderPass.ts). At 1,470,000 pixels they occupy 47.04 MB of logical color storage. One full write and read would move 94.08 MB per frame, or 5.64 GB/s at 60 Hz. These estimates exclude depth, overdraw, compression, tile reuse and other passes.

| Attachment | Bytes per pixel | Legacy | Opaque PBR |
| --- | ---: | --- | --- |
| rgba16float albedo | 8 | Display RGBA | Linear base RGB, occlusion A |
| rgba32float position | 16 | View XYZ, object ID W | Identical |
| rgba16float normal | 8 | Signed view XYZ, W ±0 | Octahedral view normal XY, metallic Z, −(1 + roughness) W |

The measured color attachment limit is 32 bytes per sample. Adding even one RGBA8 target exceeds that limit and adds 5.88 MB storage and 11.76 MB nominal traffic per frame. Reconstructing position from depth while retaining an R32Float ID could free 12 bytes per pixel (17.64 MB). That requires sampleable depth, inverse projection for both camera types, depth precision tests and changes to decal and lighting consumers. Keeping position intact preserves ID precision and avoids those dependencies.

Use unfiltered textureLoad for classification and packed inputs. Apply face orientation before encoding. W ≤ −1 identifies PBR, including perfectly smooth surfaces. Legacy meshes and billboards have W ±0 and the clear value has W 1. Check this tag before zero-normal background and cascade tests because a valid packed front-facing dielectric can have XYZ zero. Use a nonzero sign for zero at octahedral folds.

The [half-float prototype](../tests/rendering/deferred-layout.mjs) tested 65,160 directions including poles and seams. Maximum angular error was 0.0572° and maximum scalar error was 0.000488 over 10,001 inputs. Existing CPU hit tests and selection checks pass. R1.1 must repeat these checks with mixed GPU pixels, back faces, decals and the selection outline. This numerical test covers packing only. For later nonzero emission, prototype an opt-in depth-equal additive pass in linear light before display conversion and measure redraw and intermediate storage costs before enabling it.

## Authoring and runtime contract

- Resolve a future explicit Display model first, then the legacy top-level lit flag, then Display settings.lit, then Unlit. True selects Blinn–Phong. Preserve legacy serialization on ordinary saves. A model edit writes one canonical selector and clears conflicting aliases. Opening alone produces no mutation, save or undo entry. Reject unknown models with a diagnostic.
- Preserve port keys rgb and a when relabeling Color as Base Color. Retain inactive values and edges in the descriptor, exclude them from evaluation and bindings, and restore the full previous state in one undo step. The lab tests legacy precedence, missing settings, connected and default alpha and RGB round trips.
- Standard and custom graphs generate the same shader surface. Defaults are white linear base RGB, metallic 0, perceptual roughness 0.5, flat tangent normal (0,0,1), occlusion 1, black emission and alpha 1. Reject nonfinite authored values, clamp unit scalars, normalize the transformed view normal with geometric fallback and protect the smooth limit inside lighting. No per-frame JavaScript surface objects.
- Start with opaque deferred meshes, depth writes on, no blending. Preserve alpha for editing but output opaque coverage. Disable unsupported transparent, depth-write-off and particle PBR combinations with a diagnostic. Preserve legacy paths and settings. R1.1 uses direct light with neutral occlusion and zero emission. Gate advanced inputs until implemented.
- Exposed parameter changes use a resolved material runtime and compiled uniform plan. [Material.instance](../src/Renderer/Materials/Material.ts) shares the base when possible and caches private bindings by runtime for placement overrides. Dirty values update the uniform buffer and clear the flag. Reuse the shader, pipeline and geometry. Runtime writes bypass persistence and undo. An asset edit updates shared dependents without overwriting overrides.
- Rebind compatible texture or sampler replacements. Recompile for active graph topology, inline literals, model, binding layout or vertex interface changes. Reuse cached pipelines for equivalent state and select a matching pipeline for depth, blend or culling changes. Keep numeric controls out of variant keys. Measure compilation, batch splits, memory, uploads and GPU time before adding variants.
