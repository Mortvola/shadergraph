# Rendering design and implementation plan

**Status — [R8.6 visual and performance review complete](rendering-r8.6.md), December 22, 2026.** The [R2 assessment](rendering-r2.8.md#r283--final-assessment) records outstanding visual and performance issues. See the [R1.0 baseline](rendering-r1.0.md) and [R1.1 lighting comparisons and measurements](rendering-r1.1.md). See the [final Music Room review](rendering-r1.6.md#r164--visual-and-performance-review). [R2.0](rendering-r2.0.md) establishes the environment design and playback baseline. The [diffuse lighting review](rendering-r2.3.md#r234--visual-and-performance-review) completes R2.3. The [specular lighting review](rendering-r2.4.md#r245--visual-and-performance-review) completes R2.4. The [background review](rendering-r2.5.md#r255--visual-and-performance-review) completes R2.5. [First-use delays](rendering-r2.4.md#first-use) remain open.

**Recommended sequence.** Keep [Calibrated Night](rendering-r8.5.md) on direct lighting with optional table reflections. Investigate the [R8.6 timing misses](rendering-r8.6.md#performance) and localized Full bake artifacts before enabling more effects. Keep the [R5.7 geometry study](rendering-r5.md#r57--room-review) separate and baked lighting optional.

The [R9 performance plan](rendering-r9.md) adds [dynamic workloads from the Game Restoration and Shared Runtime plan](game-restoration-and-shared-runtime.md#r9--performance-work-before-and-during-restoration) alongside the Music Room controls.

## Evidence from the Music Room

The [M6.5 review](mesh-and-geometry.md#m65) records the earlier geometry comparison. The following baseline comes from the later refinement and asset cleanup of **The Music Room — Geometry Study**, local project 14, scene 252. Use the scene and camera names when working with a copy. The local IDs can change.

| Saved scene | Count |
| --- | ---: |
| Renderable objects | 1,159 |
| Triangles across placements before culling | 171,968 |
| Assigned materials | 100 |
| Textures | 101 |
| Shaders | 1 |
| Lights | 19 |
| Perspective cameras | 3 |

The 100 materials each supply a Surface texture. English walnut is the additional shader default. The room uses one opaque lit graph, **Lit • Interior surfaces**, which feeds Surface through Sample Texture into [Display](../src/Renderer/ShaderBuilder/Nodes/Display.ts). The [Blinn–Phong function](../src/Renderer/shaders/functions/blinnPhongFunction.ts) fixes specular strength at 0.5 and shininess at 2. The [deferred lighting pass](../src/Renderer/shaders/deferredCombine.ts) uses an ambient strength of 0.25. Changing the surface color alone cannot control the width of a highlight.

IMG_6756, IMG_6757, IMG_6762 and IMG_6763 were taken at night with the hallway lights off and no light entering from the hallway or window. Use the entrance fixture and spill from the adjoining room for these comparisons. The blinds can reflect room light. IMG_6761 is the daylight comparison. IMG_6764 and IMG_6765 are daytime architectural references. See the [physical room and fixture measurements](rendering-r2.6.8.md#room-measurements).

The saved scene uses evening lighting. Real-time shadow casting is off. Offline calculations supplied soft shadows and ambient occlusion baked into several surface textures. Moving the table can leave its shadow on the carpet. The entry mirror uses a fixed photographic image. The morning view used temporary light settings. These choices matter when evaluating new rendering features.

## Visual priorities

The ranking estimates the benefit to this room. Milestone order also accounts for dependencies and implementation cost.

| Rank | Feature | Expected impact | Where to look |
| ---: | --- | --- | --- |
| 1 | Physically based materials | Very high | Lacquer, leather, brass, paper and carpet under the same light |
| 2 | Environment lighting and reflections | Very high | Indoor reflections on the bench and sofa |
| 3 | Area lights and soft shadows | Very high | Indoor illumination and shadows behind the piano |
| 4 | Custom geometry | High | Scalloped table outline, curved legs and loose cushions |
| 5 | Normal and displacement maps | High | Leather grain, carved wood and carpet pile |
| 6 | Ambient occlusion | High | Cushion seams, keys, stacked books and furniture feet |
| 7 | Exposure and tone mapping | High | Bright blinds and dark piano in the same frame |
| 8 | Screen-space reflections | Moderate | Nearby objects reflected on polished surfaces |
| 9 | Depth of field | Moderate | Close views of music, keys and ornaments |
| 10 | Color grading | Moderate | Consistent warm evening and cool morning views |

## PBR design review

**Design direction.** Offer a built-in **Standard PBR** material in the Inspector and a PBR lighting model in the existing shader graph. Both describe the same surface. The renderer owns the lighting equations. An artist can create polished walnut directly in the Inspector or use a graph to vary its grain and finish without changing how the renderer lights it.

### Unity and Godot findings

| Decision | Unity 6 URP | Godot 4 | Proposed approach here |
| --- | --- | --- | --- |
| Material authoring | [Lit](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/lit-shader.html) exposes metallic and specular workflows. [Complex Lit](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/shader-complex-lit.html) adds clear coat. | [StandardMaterial3D and ORMMaterial3D](https://docs.godotengine.org/en/stable/tutorials/3d/standard_material_3d.html) expose optional features in the Inspector. | Use the existing material asset with a built-in shader definition. Start with metallic–roughness and expose advanced features as needed. |
| Graph output | [Lit Shader Graph](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/prebuilt-shader-graphs-urp-lit.html) exposes surface blocks according to the selected workflow and features. | [VisualShaders](https://docs.godotengine.org/en/stable/tutorials/shaders/visual_shaders.html) generate shader code. [Spatial shaders](https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/spatial_shader.html) can supply surface outputs and use engine lighting. | Adapt the existing Display node to expose inputs for the selected model. Keep lighting code shared. |
| Lighting | URP uses a [GGX-based specular model](https://github.com/Unity-Technologies/Graphics/blob/master/Packages/com.unity.render-pipelines.universal/ShaderLibrary/BRDF.hlsl). Its [deferred path](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/rendering/g-buffer-layout.html) stores surface data and identifies material types. | Spatial shaders default to Schlick-GGX specular lighting. [Forward+ uses clustered forward rendering](https://docs.godotengine.org/en/stable/tutorials/rendering/renderers.html). | Retain deferred rendering for opaque surfaces. Evaluate a GGX-based direct-light model and measure the cost of storing its inputs. |
| Material sharing | Graph settings determine which surface blocks are compiled. Material properties supply values. | [ShaderMaterial](https://docs.godotengine.org/en/stable/classes/class_shadermaterial.html) supports shared shaders, independent uniforms and per-instance parameters. | Preserve shared shader programs, batching, placement overrides and explicit GPU dirty tracking. |

### Surface and compatibility contract

Open the gear on [Display](../src/Renderer/ShaderBuilder/Nodes/Display.ts) and choose **Lighting Model**. Existing graphs open without a migration or save. An explicit model takes precedence over the legacy top-level lit flag, followed by the Display lit setting. The default is Unlit.

| Lighting model | Saved model key | Active inputs |
| --- | --- | --- |
| Unlit | `unlit` | Color and Alpha |
| Blinn–Phong | `blinn-phong` | Color and Alpha |
| PBR | `pbr` | Base Color, Metallic, Roughness, Occlusion and Normal |

The Color and Base Color labels share the same `rgb` port. The editor retains hidden ports, defaults and wires through undo, redo and reopening. Only the active output dependencies contribute to validation, generated instructions and GPU bindings. An explicit model edit replaces the legacy lit flag. PBR keeps culling editable, forces opaque depth writes and restores the previous transparency and depth choices on exit. The blend mode is retained. Emission and transparent PBR remain deferred until their render paths are available.

Standard PBR and custom graphs should generate the same GPU surface values. Use RGB vectors for linear base color and emission, a normal vector, and scalar metallic, roughness, occlusion and alpha values. A roughness of zero describes the smooth end of the range. A value of one describes the rough end. Accept constants, exposed properties, sampled textures and graph expressions where appropriate. The surface contract describes shader values and requires no per-frame JavaScript surface allocations.

### Texture conventions

Open the gear on each **Sample Texture** node to select **Interpretation**. Legacy is the default for both new and existing nodes. Use **sRGB Color** for encoded colors and **Linear Data** for raw channels such as masks, normal maps and ORM. The [sampling contract](../src/Renderer/Textures/TextureInterpretation.ts) applies to every lighting model.

| Sample Texture `settings.interpretation` | View of RGBA8 storage | Meaning |
| --- | --- | --- |
| Omitted or `legacy` | `rgba8unorm` | Preserve the existing image upload, filtering and numeric values. |
| `srgb` | `rgba8unorm-srgb` | Decode RGB to linear light before interpolation. Keep alpha linear. |
| `linear` | `rgba8unorm` | Preserve numeric channels for data maps and already-linear colors. |

- Set interpretation on each sample. Never infer it from the texture asset, file name or Display model. Existing Sample Texture nodes keep the field absent on save. Treat unknown values as legacy without overwriting the saved value. Keep interpretation out of sampler identity so nodes can reuse the same filtering and addressing settings.
- Resolve the view when preparing bindings. One property sampled in two ways needs two views even when both samples share a sampler. Cache by source and interpretation. Reuse one GPU allocation when the uploaded bytes match. Preserve the existing upload separately if profile conversion or alpha handling would change those bytes. Flip Y applies to the image once and must refresh all representations.
- Preserve data channels during import, including RGB under zero alpha. Do not apply a second transfer function to linear graph outputs or picker colors. Keep numeric material edits in uniforms. Prepare bindings and tangents outside the frame loop and omit samples for unused maps.

#### Standard PBR maps

| Input | Interpretation and channels | Combination |
| --- | --- | --- |
| Base Color | sRGB RGB | Multiply decoded RGB by the linear tint. Coverage stays opaque. |
| Separate Metallic and Roughness | Linear red in each map | Multiply by the corresponding unit factor. |
| Separate Occlusion | Linear red | Mix from 1 to sampled occlusion by strength. |
| ORM | Linear RGB | Apply the same scalar rules as separate maps. Ignore alpha. |
| Normal | Linear RGB | Decode to signed tangent space, scale XY by strength and normalize. |

An absent map leaves the R1.3 values unchanged. Use a flat normal and occlusion 1 by default. Keep the existing Metallic 0 and Roughness 0.5 defaults. Set factors to 1 for unscaled map values. Standard PBR retains inactive assignments when switching modes. Packed mode samples ORM once. The renderer stores occlusion in PBR albedo alpha for future indirect lighting. Direct lighting ignores occlusion.

Use +Y tangent-space normals. Preserve tangent handedness across mirrored UVs and transforms, split discontinuities at seams, and fall back to the geometric shading normal for degenerate UVs or invalid vectors. Image row order and the normal's green channel are independent.

The [Unity packing guide](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/shaders-in-universalrp-channel-packed-texture.html) and [Godot material implementation](https://github.com/godotengine/godot/blob/master/scene/resources/material.cpp) illustrate why packed inputs need an explicit channel convention.

| Layout | Red | Green | Blue | Alpha |
| --- | --- | --- | --- | --- |
| Unity URP Lit | Metallic | Occlusion | Unused | Smoothness |
| Godot ORM and editor default | Occlusion | Roughness | Metallic | Unused by ORM |

For a Unity-style map, remap the channels and convert perceptual smoothness to roughness with `1 - smoothness`. Keep that conversion separate from any remapping inside the lighting equation.

Follow the distinction in [Unity's linear workflow](https://docs.unity3d.com/6000.0/Documentation/Manual/LinearRendering-LinearOrGammaWorkflow.html) and [Godot's color hints](https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/shading_language.html). Decode sRGB base color and encoded emission RGB to linear values once. Preserve already-linear inputs, alpha, normals, metallic, roughness, occlusion, height and packed data. Test textures used in both color and data contexts.

## Proposed milestones

Check off each milestone after its acceptance checks pass. Record the date, decisions, visual comparisons, performance measurements and remaining issues. Preserve the existing shader graph and measure the cost of each feature independently.

### R1 — Material rendering

- [x] **R1.0 — Baseline, architecture, color management and compatibility.** Complete the checklist below and record the decisions before changing lighting calculations.
- [x] **R1.1 — Core PBR lighting and surface representation.** Implement direct lighting for directional, point and spot lights using base color, metallic and roughness. Document defaults, energy conservation and smooth-surface limits. Test finite results at grazing angles and roughness extremes.
- [x] **R1.2 — Shader graph integration.** Implement the Display model selector and surface inputs. Verify mixed legacy and PBR rendering, port switching, undo, serialization and reopening existing projects.
- [x] **R1.3 — Standard PBR material and Inspector.** Offer built-in material creation without opening a graph. Expose Base Color, Metallic and Roughness. Compare a standard material and an equivalent custom graph under the same light.
- [x] **R1.4 — Texture semantics, normals and ORM.**
  - [x] **R1.4.0 — Sampling and compatibility contracts.** Define interpretations and channels. Verify shared texture views, filtering, sampler identity and graph round trips.
  - [x] **R1.4.1 — Color and data sampling.** Add Sample Texture controls, byte-preserving image import and view selection. Verify one asset and one graph property in both roles, Flip Y, save/reopen and legacy captures.
  - [x] **R1.4.2 — Standard PBR texture inputs.** Add Base Color, Metallic and Roughness maps. Compare against equivalent custom graphs and preserve existing material and animation IDs.
  - [x] **R1.4.3 — ORM and occlusion.** Compare separate and packed channels, including occlusion readback and unchanged direct lighting.
  - [x] **R1.4.4 — Mesh tangents.** Prepare tangents for procedural and imported geometry. Verify seams, mirrored transforms and degenerate UVs.
  - [x] **R1.4.5 — Normal mapping.** Add normal inputs and strength to Standard PBR and custom graphs. Check a moving light, flat normals and unchanged silhouettes.
  - [x] **R1.4.6 — Regression and performance.** Compare packed and separate samples, GPU allocations, pipeline reuse, uploads and matched camera captures. Reopen legacy projects and compare all Music Room views.
- [x] **R1.5 — Advanced materials and clear coat.** Evaluate coated piano lacquer and a reusable walnut graph with independently editable grain, marquetry, border, scratches and varnish. Measure the cost with clear coat enabled and disabled.
  - [x] **R1.5.0 — Clear coat contract and storage decision.** Define material and lighting behavior and validate packed scalars on WebGPU.
  - [x] **R1.5.1 — Deferred surface storage.** Integrate the writer and reader together. Test mixed pixels, precision, existing consumers, legacy captures and disabled cost.
  - [x] **R1.5.2 — Clear coat lighting.** Implement layered direct lighting. Verify energy, grazing angles, moving lights and zero-coat equivalence.
  - [x] **R1.5.3 — Authoring and runtime.** Expose Clear Coat and Coat Roughness in Standard PBR and PBR Display. Verify previews, persistence, animation and runtime writes.
  - [x] **R1.5.4 — Reference materials.** Build piano lacquer and reusable walnut with independent grain, marquetry, border, scratch and varnish controls in a lab scene.
  - [x] **R1.5.5 — Regression and performance.** Compare disabled and enabled cost, first use, cached switches, uniform lifetime and matched captures against R1.4.
- [x] **R1.6 — Music Room conversion and regression testing.** Convert representative materials in a working copy. Compare all three views. Verify save and reopen, prefab overrides, animation, runtime scripting access, batching, GPU uploads and resource lifetime. Record performance before widening the conversion.
  - [x] **R1.6.0 — Independent working copy.** Verify project isolation, asset references and matched baseline captures.
  - [x] **R1.6.1 — Piano and table.** Convert piano lacquer and walnut coffee table finishes to PBR with clear coat.
  - [x] **R1.6.2 — Representative surfaces.** Evaluate metals, fabrics, painted surfaces and flooring.
  - [x] **R1.6.3 — Editor and runtime regression.** Verify persistence, prefab overrides, animation and runtime edits.
  - [x] **R1.6.4 — Visual and performance review.** Compare three views, frame times, batching, uploads and resource lifetime.

#### R1.6.4 visual and performance review — December 18, 2026

The [three-view comparison and measurements](rendering-r1.6.md#r164--visual-and-performance-review) close R1. Keep the representative conversion. Investigate playback and edit latency before widening it. The PBR room peaked at 14.35 ms GPU frame p95 across the trials. Include the third camera in R2 benchmarks. Scene buffers released on every switch, but the shared asset caches held 206.6 MiB of sampled textures after both projects. Define cache ownership and eviction before adding large HDR assets.

#### R1.6.3 editor and runtime regression — December 18, 2026

The [finish regressions](rendering-r1.6.md#r163--editor-and-runtime-regression) cover both custom graphs on Mesh and Cube. Persistence, prefab material assignments, history and clip playback use a temporary database. The read-only room benchmark checks per-placement GPU uploads and reset after collecting the reference captures.

#### R1.6.2 representative surfaces — December 18, 2026

The [surface comparison](rendering-r1.6.md#r162--representative-surfaces) covers 81 placements across metal, fabric, paint and flooring. Fourteen finishes share one PBR graph. Walls and cream trim lost warmth in the trial. Revisit those surfaces with indirect lighting. The mixed scene added four batches and 2.5 MiB of sampled textures over R1.6.1. Recheck GPU frame and lighting p95 in R1.6.4.

#### R1.6.1 piano and table — December 18, 2026

The [wood finish comparison](rendering-r1.6.md#r161--piano-and-table) covers 42 piano and 103 table placements in PBR Study. The conversion added 18 materials sharing one graph, ten batches and ten additional GPU texture allocations. Keep the Geometry Study project unchanged. Check the cost of mixing legacy and sRGB material bindings again in R1.6.2.

#### R1.6.0 independent working copy — December 18, 2026

Use **The Music Room — PBR Study** for conversions. The [baseline report](rendering-r1.6.md) identifies the control and working projects, documents the read-only audit and links all three matched views. The copy still uses the original lighting, geometry and materials.

#### R1.5.5 regression and performance — December 18, 2026

The [clear coat report](rendering-r1.5.md#r155--regression-and-performance) records matched R1.4 captures, first use, cached switches, binding lifetime and GPU timings. All nine baseline views and ten mapped renders matched R1.4. Editing coat coverage and roughness reused one private binding across 32 changes. Layout switches still replace material bindings. The walnut close-up added 0.59 ms of median deferred lighting time on the M1. Recheck frame tails and polished highlights during conversion.

#### R1.5.4 reference materials — December 18, 2026

[Finish Studio](rendering-r1.5.md#r154--finish-studio) pairs an upright piano in Standard PBR lacquer with a walnut cabinet. Its door and case share a graph with different material values. Run `npm run test:finishes` for the isolated lab. The saved local project is **Finish Studio • Lacquer and Walnut**. The Music Room projects remain unchanged.

#### R1.5.3 authoring and runtime — December 18, 2026

[Clear Coat and Coat Roughness](rendering-r1.5.md#r153--authoring-and-runtime) are available in Standard PBR and on PBR Display. The default coverage is zero. Deploy the companion `game-server` change in `app/services/AnimationClips.ts` to accept saved Standard PBR coat tracks on Mesh and Cube. Existing materials and clips need no migration.

#### R1.5.2 clear coat lighting — December 18, 2026

[Layered direct lighting](rendering-r1.5.md#r152--layered-direct-lighting) adds a second specular highlight and attenuates the covered base for directional, point and spot lights. R1.5.3 replaces the test inputs with authored values.

**Follow-up for base PBR.** Investigate excess reflected energy on smooth white dielectrics at grazing angles. The [hemisphere measurements](rendering-r1.5.md#numerical-checks-and-energy-limits) show the issue with coat disabled. Evaluate changes to the base response separately against existing material captures.

#### R1.5.1 deferred surface storage — December 18, 2026

The [integrated writer and reader](rendering-r1.5.md#r151--deferred-surface-integration) share the tested WGSL encoding. The three attachments remain at 32 bytes per sample. Ordinary lighting skips coat decoding when no submitted shader uses the layout. The test graph can change coverage through zero without replacing material bindings. At this stage the lighting calculation used only the base material. At that point only tests supplied coat inputs.

Run `npm run bench:rendering -- --coat --verify` to compare plain, disabled and active storage on the reference machine. The [measurements](../tests/performance/rendering-r1.5.1-coat.json) include geometry, deferred lighting and full-frame GPU timestamps.

#### R1.5.0 clear coat design — December 18, 2026

The [clear coat contract and storage decision](rendering-r1.5.md) keeps the three existing attachments and the uncoated path. The WebGPU prototype recovered every active coat byte pair and matched the current shader for all zero-coverage cases. The prototype was promoted into the renderer in R1.5.1. R1.5.3 exposes these controls in the Inspector and Shader Graph.

#### R1.4.6 regression and performance — December 18, 2026

The [comparison report](rendering-r1.4.md) records matched captures, resource counts, frame timings and reproduction commands. Both 41-frame compatibility runs matched all nine R1.3 capture hashes and the Music Room input digest. Packed ORM removed two samples and 2 MiB of active textures in the 512 × 512 fixture. The four swatches shared a single tangent allocation when normal mapping was enabled.

Keep two findings visible for R1.5. Measure first-use latency separately from cached switches because the first normal-mapped switch varied from 21.5 to 561.5 ms. Repeated layout changes reused pipelines and geometry but replaced each material's uniform buffer and bind group. Check lifetime and allocation cost before making layout changes frequent. Keep numeric edits on the existing uniform path.

#### R1.4.5 normal mapping — December 18, 2026

- In **Standard PBR**, assign a **Normal Map** in either map mode. **Normal Strength** defaults to 1 and scales the signed X and Y components from 0 to 2. Zero restores the original shading. Choose **OpenGL (+Y)** by default or **DirectX (−Y)** to invert green. The convention is independent of image row order. The `normalStrength` float supports animation and runtime writes on Mesh and Cube.
- In a custom graph, set **Sample Texture** to **Linear Data**, connect RGB to **Normal Map**, then connect its output to **Normal** on PBR Display. Set `invertGreen` to 1 for DirectX. The Display input also accepts signed tangent-space vectors directly. The [decoder](../src/Renderer/shaders/functions/tangent.ts) treats the two center byte values as neutral in X and Y.
- Only a connected or non-default Normal input requires the tangent layout. Prepare the shared geometry before replacing a live material. Bind the complete set of split streams where necessary. Rebuild the orthogonal frame after interpolation and apply the mapped normal before the existing face correction and G-buffer encoding. Invalid frames retain the original shading normal. Cached buffers live until the geometry is released.
- [WebGPU comparisons](../tests/rendering/standard-pbr-maps.mjs) check flat and zero-strength equivalence, green inversion, matching custom graphs under two light directions, mirrored scale, live replacement and unchanged per-pixel positions and IDs. [Frame tests](../tests/rendering/tangents.mjs) cover mirrored UVs and degenerate fallback. Database tests round-trip the settings and validate animation tracks.
- All six lab captures and three Music Room views matched the R1.3 baseline byte for byte. The unmapped room retained 230 batches, 1,192,120 geometry bytes and 191,604 upload bytes per warm frame. The short regression run does not establish timing parity.

#### R1.4.4 mesh tangents — December 18, 2026

[Mesh.prepareTangents()](../src/Renderer/Drawables/Mesh.ts) prepares a layout for a material that needs tangent-space normals. Request it during material or geometry preparation. Draws without normal mapping stay on the original layout.

- [Generation](../src/Renderer/Drawables/Tangents.ts) loads the MikkTSpace WebAssembly module on demand. It expands indexed procedural and FBX triangles into corners, computes local frames, then reuses the original indices wherever the corner frames agree. Existing UV seams and hard edges remain separate. Conflicting frames split only the tangent layout. Picking, bounds and the original geometry remain unchanged.
- XYZ is the unit tangent toward increasing U. W is the sign for `cross(normal, tangent) * w` toward increasing V. A zero frame marks a missing or degenerate UV mapping, collapsed triangle or invalid generated direction. Use the unperturbed shading normal in that case. The [WGSL helper](../src/Renderer/shaders/functions/tangent.ts) transforms the tangent, projects it against the transformed unit normal and adjusts handedness for the sign of the linear transform's determinant.
- The [geometry resource](../src/Renderer/Drawables/GeometryResource.ts) shares one pending or completed preparation across its batches. An unsplit layout adds one 16-byte tangent per vertex. Splits require replacement vertex and index streams for tangent draws and can promote indices to 32 bits. Final release destroys additional buffers. Failed uploads roll back and can retry.
- The module loads asynchronously. MikkTSpace computation runs synchronously once loaded and needs temporary arrays proportional to the triangle corner count. Profile large imports before enabling normal maps broadly. Geometry that would exceed the existing vertex limit after splitting rejects tangent preparation.

The [geometry suite](../tests/rendering/tangents.mjs) runs under `npm run bench:geometry`. It checks every registered procedural shape, a beveled box, a plane, the sphere seam, reflected and singular transforms, missing and degenerate UVs, index promotion, shared buffers, failed uploads and release during preparation. [FBX regressions](../tests/rendering/geometry.mjs) cover text and binary fixtures. The development server loaded MikkTSpace on first request and the production build emitted a separate WebAssembly asset.

A read-only run of `npm run bench:rendering -- --frames 3 14 252` matched all nine [R1.3 capture hashes](../tests/performance/rendering-r1.3.json) and the Music Room input digest. The room retained 230 mesh draws, 1,192,120 geometry bytes and 191,604 steady upload bytes.

#### R1.4.3 ORM and occlusion — December 18, 2026

1. Select a Standard PBR material. **Map Mode** defaults to **Separate Maps**. Assign Metallic, Roughness and Occlusion maps. Each reads its red channel as linear data.
2. Choose **Packed ORM** and select an ORM Map. Red supplies occlusion, green supplies roughness and blue supplies metallic. Alpha is ignored. The Base Color Map and scalar factors remain shared. Set Metallic and Roughness to 1 to see unscaled map values.
3. Switch modes and reopen the project. Both sets of assignments persist. Only the selected mode contributes texture bindings. Choosing **None** for ORM uses the scalar factors and neutral occlusion even if separate maps are assigned.
4. **Occlusion Strength** defaults to 1. The shader clamps strength to the unit interval and mixes from 1 at zero strength to the sampled value at full strength. Without a map the result is 1. This changes stored occlusion only. The current direct lighting pass does not darken the surface.
5. In a custom graph, select PBR on Display and connect a scalar to **Occlusion**. The input defaults to 1 and stores a clamped value. Changing lighting models preserves the hidden connection. Opaque coverage and legacy alpha handling are unchanged.

Material fields are `mapMode` (`separate` or `orm`), `occlusionMap`, `ormMap` and `occlusionStrength`. Existing materials open without a migration or implicit save. The editor and companion `game-server` validator should ship together so Cube and Mesh clips can save strength tracks. Scripts can use `material.parameter('occlusionStrength')`. Mode and texture assignments remain asset settings.

The [WebGPU test](../tests/rendering/standard-pbr-maps.mjs) compares packed and separate maps against the same direct-light render with no occlusion map. It checks the generated sample count, reads albedo alpha at a sphere pixel and compares the final images byte for byte. For red byte 64, strengths 0, 0.5 and 1 store approximately 1, 0.625 and 0.251. Out-of-range strengths clamp at the endpoints. The integration suite checks both map sets and saved animation tracks against PostgreSQL.

The read-only run of `npm run bench:rendering -- --frames 3 14 252` matched all nine [R1.3 capture hashes](../tests/performance/rendering-r1.3.json) and the Music Room input digest. The room still used 230 mesh draws, 102,681,840 sampled texture bytes and 191,604 steady upload bytes.

#### R1.4.2 Standard PBR texture inputs — December 18, 2026

1. Import a texture into the project. Select a Standard PBR material assigned to a directly lit Cube or Mesh. In the material Inspector, choose **Base Color Map**. White tint displays the decoded color at full strength. Texture alpha leaves the surface opaque.
2. Assign **Metallic Map** and **Roughness Map**. Each scalar multiplies the map's linear red channel. Set the factor to 1 to use the channel unchanged. Assignments preserve authored values, so a Metallic factor of 0 still gives a nonmetallic surface.
3. Swap images or select **None** to return to the current tint or scalar. Reopen the project and verify all assignments. Project textures appear in the selectors. An unresolved ID stays visible until replaced or cleared.

All three maps use the mesh UVs, repeat addressing and linear filtering. Standard PBR retains shader ID `0` and the original factor IDs. The optional `texture2D` references are `baseColorMap`, `metallicMap` and `roughnessMap`. Old materials open with those fields unassigned and require no database migration. Texture selection is an asset edit. Animation and runtime parameters continue to control tint and factors.

The [descriptor builder](../src/Renderer/shaders/descriptors/StandardPbr.ts) caches eight possible graphs by map presence. Unassigned maps contribute no texture bindings or samples. Swapping an assigned image reuses the pipeline. Adding or clearing a map selects the corresponding layout while preserving the live material object.

The [WebGPU comparison](../tests/rendering/standard-pbr-maps.mjs) rendered all eight combinations on the same lit sphere. Each produced a distinct capture and matched its independent custom graph byte for byte. The [Inspector regression](../tests/rendering/standard-pbr.jsx) checks live changes, handles, save/reopen and old materials. The scene-history suite verifies persisted texture references and rejection of referenced texture deletion against PostgreSQL.

A read-only run of `npm run bench:rendering -- --frames 3 14 252` reproduced the nine [R1.3 reference hashes](../tests/performance/rendering-r1.3.json) and Music Room input digest. The room retained 230 mesh draws, 102,681,840 sampled texture bytes and 191,604 steady upload bytes.

#### R1.4.1 color and data sampling — December 18, 2026

1. Connect a texture property to two Sample Texture nodes. Use a PNG with middle gray and partially transparent pixels. Set one node to sRGB Color and the other to Linear Data. Preview each red channel. The sRGB value for byte 128 is about 0.216 and the linear value is about 0.502. Alpha agrees between the two.
2. Connect the color sample to Display and use the data sample as a scalar. Undo and redo an interpretation edit. Save and reopen the shader. The material still exposes a single texture selector. Replacing that texture updates both samples.
3. Toggle Flip Y on an asymmetric texture in the Project panel. Both samples should flip together, including any other materials using that asset.

The compiler builds one binding per active property and interpretation. The [texture manager](../src/Renderer/Textures/TextureManager.ts) caches the sRGB and linear views of one RGBA8 allocation. These reads disable browser color conversion and alpha premultiplication during image decoding. Legacy reads use a separate allocation only when requested because the existing decoder can change transparent pixels. Flip Y refreshes resident allocations in place after the save succeeds.

The [browser regression](../tests/rendering/texture-sampling.mjs) uses a real two-row PNG with simulated HTTP responses. It checks GPU values including transparent blue, shared views and samplers, material overrides, undo/redo, save/reopen, and successful and rejected Flip Y changes. The read-only run of `npm run bench:rendering -- --frames 3 14 252` matched all nine [R1.3 capture hashes](../tests/performance/rendering-r1.3.json) and the Music Room input digest. The room retained 230 mesh draws, 102,681,840 sampled texture bytes and 191,604 steady upload bytes.

#### R1.4.0 contract checks — December 18, 2026

The [WebGPU regression](../tests/rendering/texture-interpretation.mjs) runs under `npm run test:rendering`. It uploads two texels directly to one texture. Red byte 128 reads as 0.502 through the linear view and 0.216 through the sRGB view. At the midpoint between that texel and black in the red channel, the sRGB view returns 0.108. Both views preserve alpha and the blue contribution of a fully transparent texel. This isolates view behavior. File decoding and material binding tests belong to R1.4.1.

#### R1.3 Standard PBR — December 18, 2026

1. Create a Material in the Project panel. The Inspector defaults to **Standard PBR** with opaque white Base Color, Metallic 0 and Roughness 0.5. Creating a material from a shader keeps that shader. Existing project shaders and Decal remain available.
2. Assign the material to a Cube or Mesh under direct light. Change the color, drag a slider or type a value. The scene updates live. Finish the gesture or press Enter or leave the numeric field to save. Reopen the project and check the values. Switching shaders initializes the selected shader's defaults.
3. Base Color stores linear RGB with alpha fixed at 1. Metallic and perceptual Roughness accept values from 0 to 1. Emission controls remain deferred until the renderer supports emissive surfaces.

The built-in descriptor uses the same PBR Display node as custom graphs. Shader ID `0` identifies Standard PBR, `-1` identifies Decal and positive IDs identify project shaders. Animation and runtime access use stable names `baseColor` (color), `metallic` and `roughness` (floats). For example, a Mesh roughness track uses `material:Mesh:0:float:roughness`. Deploy the editor and companion `game-server` animation validator together. No database migration is required.

The [Inspector regression](../tests/rendering/standard-pbr.jsx) runs with `npm run test:rendering`. The scene-history suite verifies material and clip persistence against PostgreSQL. In the [41-frame benchmark](../tests/performance/rendering-r1.3.json), Standard PBR and the equivalent custom graph produced byte-identical captures under [left](rendering-comparisons/pbr-left.webp) and [right](rendering-comparisons/pbr-right.webp) lighting. All three Music Room views matched the baseline. Standard materials shared a pipeline. A runtime edit issued one targeted uniform write and the next unchanged frame issued none for that override.

| Lab at 1400 × 1050 on Apple M1 | Host ms median / p95 | Queue ms median / p95 | GPU ms median / p95 |
| --- | --- | --- | --- |
| Standard PBR | 0.2 / 0.4 | 4.1 / 6.7 | 9.699 / 11.207 |
| Custom PBR | 0.2 / 0.4 | 4.3 / 5.7 | 9.896 / 11.862 |

#### R1.2 authoring checks — December 18, 2026

1. Open a shader and connect a color and an alpha source to Display. Select PBR. The color connection stays visible and the alpha wire disappears. Metallic defaults to 0 and Roughness to 0.5. The shader clamps both to the unit range. The preview adds a temporary directional light because PBR currently has only direct lighting.
2. Edit Metallic and connect a float to Roughness. Switch to Blinn–Phong. Alpha returns. Undo once to restore PBR, then redo. Save and reopen. Switching back to PBR should restore the value and wire.
3. The [browser regression](../tests/rendering/shader-models.jsx) runs under `npm run test:rendering`. It mounts the editor, captures live WebGPU pixels, verifies that editing Metallic reuses the compiled shader, checks active bindings and reopens the JSON sent to a simulated save endpoint. The preview light is removed on leaving PBR or closing the editor.

A read-only run of `npm run bench:rendering -- --frames 3 14 252` matched all seven R1.1 WebP hashes and the saved Music Room input digest. The room retained 230 mesh draws and 191,604 steady buffer upload bytes per frame. This short run checks visual and resource compatibility only.

#### R1.0 checklist

- [x] **Capture controls.** Follow the [comparison protocol](#comparison-and-performance-protocol) for the saved room. Build a repeatable material test scene with identical shapes representing lacquer, leather, brass and paper under one movable light. Include legacy lit and unlit controls.
- [x] **Measure the current renderer.** Add a dedicated rendering benchmark for the refined room. Preserve the [original mesh benchmark](../tests/performance/mesh.mjs), which expects 331 Cube placements and 24 materials. Record hardware, timing support, frame costs, memory, batches and uploads. Identify estimates and unavailable counters.
- [x] **Trace the color path.** Follow known color and data samples from [texture creation](../src/Renderer/Textures/TextureManager.ts) through graph sampling, lighting and presentation. Account for the current `rgba8unorm` textures and [`rgba16float` output](../src/Renderer/RenderSettings.ts). Identify every conversion and document how legacy graphs keep their current output.
- [x] **Choose the deferred layout.** Audit [fragment outputs](../src/Renderer/shaders/fragmentStage.ts), including the object ID in position.w. Compare available channels, additional render targets and reconstructing position from depth. Estimate bandwidth and memory at the reference resolution. Validate precision, material identification, picking and selection before choosing a layout.
- [x] **Define update costs.** Trace an edit from an exposed property to the GPU. Specify which structural changes require shader compilation and which ordinary value edits only dirty material data. Preserve pipeline reuse, material sharing and placement overrides. Require measurements before adding shader variants.
- [x] **Record compatibility decisions.** Specify graph loading and round trips, model switching, inactive connections, surface defaults and supported rendering paths. Document the shared interface between Standard PBR, custom graphs and the lighting pass.

**R1.0 exit criteria.** A repeatable baseline, a documented surface and color contract, a justified buffer layout and compatibility tests are ready for R1.1. The saved reference room and existing lighting behavior remain unchanged.

**R1 acceptance.** Under a single moving light, roughness changes highlight width, brass behaves differently from painted wood, and the paper remains matte. A normal map adds surface detail without changing the silhouette. Equivalent Inspector and graph inputs produce matching results. Existing projects reopen with their prior appearance.

### R2 — Environment rendering

Follow the [environment architecture and playback baseline](rendering-r2.0.md). Keep existing scenes visually unchanged without an environment. Measure preparation separately from steady rendering.

- [x] **R2.0 — Architecture and baseline.** Define asset ownership, HDR color handling, compatibility, memory targets and a repeatable overlapping playback benchmark.
- [x] **R2.1 — Environment assets.** Import and persist HDR panoramas. Validate references and implement shared GPU resources, cancellation, eviction and device recovery.
  - [x] **R2.1.0 — HDR format and decoder.** Define the [Radiance contract](rendering-r2.1.md), validate full payloads and test linear half-float decoding.
  - [x] **R2.1.1 — Server storage.** Add the [environment API](rendering-r2.1.md#r211--server-storage-and-api), database migration, validated source uploads, retrieval, reference protection and cleanup.
  - [x] **R2.1.2 — Editor integration.** [Import environments](rendering-r2.1.md#r212--editor-integration), manage project items and show Inspector metadata.
  - [x] **R2.1.3 — GPU resource management.** [Share asynchronous loads](rendering-r2.1.md#r213--gpu-resource-management), handle cancellation and stale results, release leases and recover from device loss.
  - [x] **R2.1.4 — Cubemap conversion.** [Upload linear HDR](rendering-r2.1.md#r214--cubemap-conversion) and verify cube orientation, seams and radiance through WebGPU readback.
  - [x] **R2.1.5 — Asset preview.** [Inspect the shared cubemap](rendering-r2.1.md#r215--environment-asset-preview) in panoramic and perspective views independently of scene lighting.
  - [x] **R2.1.6 — Regression and performance.** [Verify persistence, independent asset copies, failure handling, memory, load cost and disposal](rendering-r2.1.md#r216--regression-and-performance).
- [x] **R2.2 — Scene controls.** Add the environment reference, intensity and rotation with Inspector editing, undo, persistence and isolated runtime writes.
  - [x] **R2.2.0 — Scene settings contract.** Define [property defaults, validation and persistence](rendering-r2.2.md).
  - [x] **R2.2.1 — Persistence.** Implement [server storage, same-project validation, revision checks and scene loading](rendering-r2.2.md#r221--persistence-and-scene-loading).
  - [x] **R2.2.2 — Inspector.** [Select or clear an environment, edit intensity and rotation, and support undo and redo](rendering-r2.2.md#r222--scene-inspector-and-history).
  - [x] **R2.2.3 — Runtime.** [Isolate live writes, track dirty uniforms and manage scene resource lifetimes](rendering-r2.2.md#r223--scene-environment-runtime).
  - [x] **R2.2.4 — Regression and performance.** [Verify persistence, legacy scenes, failure recovery and steady playback costs](rendering-r2.2.md#r224--regression-and-performance).
- [x] **R2.3 — Diffuse image-based lighting.** Precompute irradiance. Verify world orientation, occlusion, coated surfaces and direct-light compatibility.
  - [x] **R2.3.0 — Design and acceptance criteria.** Define [sampling, energy conservation, ownership and reference tests](rendering-r2.3.md).
  - [x] **R2.3.1 — Diffuse cube preparation.** [Filter and share diffuse cubes within the device budget](rendering-r2.3.md#r231--diffuse-cube-preparation).
  - [x] **R2.3.2 — Deferred lighting.** [Apply world-space diffuse lighting with live intensity and yaw](rendering-r2.3.md#r232--deferred-lighting).
  - [x] **R2.3.3 — Correctness checks.** [Verify materials, orientation, compatibility and recovery](rendering-r2.3.md#r233--correctness-checks).
  - [x] **R2.3.4 — Visual and performance review.** Compare room captures, playback and resource lifetimes.
- [x] **R2.4 — Specular image-based lighting.** Prefilter radiance, integrate roughness and clear coat, and verify energy and grazing angles.
  - [x] **R2.4.0 — [Design and acceptance criteria](rendering-r2.4.md#r240--design-and-acceptance-criteria).**
  - [x] **R2.4.1 — [Filtered radiance](rendering-r2.4.md#r241--filtered-radiance).**
  - [x] **R2.4.2 — [Shared BRDF table](rendering-r2.4.md#r242--shared-brdf-table).**
  - [x] **R2.4.3 — [Deferred lighting](rendering-r2.4.md#r243--deferred-lighting).**
  - [x] **R2.4.4 — [Acceptance tests](rendering-r2.4.md#r244--acceptance-tests).**
  - [x] **R2.4.5 — [Visual and performance review](rendering-r2.4.md#r245--visual-and-performance-review).**
- [x] **R2.5 — Background.** Control panorama visibility and brightness independently of lighting. Check both view modes and transparency.
  - [x] **R2.5.0 — [Design and acceptance criteria](rendering-r2.5.md#r250--design-and-acceptance-criteria).**
  - [x] **R2.5.1 — [Settings and persistence](rendering-r2.5.md#r251--settings-and-persistence).**
  - [x] **R2.5.2 — [Scene Inspector](rendering-r2.5.md#r252--scene-inspector).**
  - [x] **R2.5.3 — [Rendering](rendering-r2.5.md#r253--rendering).**
  - [x] **R2.5.4 — [Acceptance tests](rendering-r2.5.md#r254--acceptance-tests).**
  - [x] **R2.5.5 — [Visual and performance review](rendering-r2.5.md#r255--visual-and-performance-review).**
- [x] **R2.6 — Local reflection probes and interior lighting audit.** Evaluate manually refreshed captures, influence bounds, parallax correction and global fallback in the room.
  - [x] **R2.6.0 — [Design and feasibility](rendering-r2.6.md#r260--design-and-feasibility).**
  - [x] **R2.6.1 — [Component, Inspector and persistence](rendering-r2.6.md#r261--component-authoring-and-scene-selection).**
  - [x] **R2.6.2 — [Offscreen linear HDR capture](rendering-r2.6.md#r262--offscreen-linear-hdr-capture).**
  - [x] **R2.6.3 — [Roughness filtering and GPU lifetime](rendering-r2.6.md#r263--roughness-filtering-and-gpu-lifetime).**
  - [x] **R2.6.4 — [Box projection, influence and fallback](rendering-r2.6.md#r264--box-projection-influence-and-fallback).**
  - [x] **[R2.6.5 — Bounds, refresh and stale indicators](rendering-r2.6.md#r265--bounds-refresh-and-stale-indicators).**
  - [x] **R2.6.6 — [Integration and regression tests](rendering-r2.6.md#r266--integration-and-regression-tests).**
  - [x] **R2.6.7 — [Music Room visual and performance review](rendering-r2.6.md#r267--music-room-visual-and-performance-review).**
  - [x] **R2.6.8 — [Interior lighting audit](rendering-r2.6.8.md#work-and-acceptance-criteria).** The [matched review](rendering-r2.6.8.md#r2684--findings-and-priorities) covers camera travel, shadow costs and recommended R3 tests.
- [x] **R2.7 — [Optional reflections](rendering-r2.7.md).** Keep both prototypes isolated from production.
  - [x] **R2.7.0 — Architecture, feasibility and budgets.** [Review assumptions and limits](rendering-r2.7.md#resource-and-frame-budgets).
  - [x] **R2.7.1 — Planar reflection prototype.** [Fixture results and limitations](rendering-r2.7.md#prototype-results).
  - [x] **R2.7.2 — Entrance mirror evaluation.** [Room sweep and resolution comparison](rendering-r2.7.md#entrance-results).
  - [x] **R2.7.3 — Screen-space reflection prototype.** [First-hit, radiance and thickness results](rendering-r2.7.md#screen-space-results).
  - [x] **R2.7.4 — Roughness, edge fading and fallback.** [Material and fallback checks](rendering-r2.7.md#reflection-blending-results).
  - [x] **R2.7.5 — Visual and performance comparisons.** [Matched Music Room results](rendering-r2.7.md#matched-results).
  - [x] **R2.7.6 — Findings and integration decisions.** [Revise the planar mirror prototype and defer SSR](rendering-r2.7.md#r276--integration-decision).
- [x] **R2.8 — [Music Room review](rendering-r2.8.md).** Preserve the Environment Review project as the nighttime control.
  - [x] **R2.8.0 — [Working copy and baseline](rendering-r2.8.md#r280--working-copy-and-baseline).** Verify independent assets and reproduce the three saved views.
  - [x] **R2.8.1 — [Visual review](rendering-r2.8.md#r281--visual-review).** All three cameras compared. Bench highlight motion remains inconclusive.
  - [x] **R2.8.2 — [Performance review](rendering-r2.8.md#r282--performance-review).** Memory and release checks passed. Piano lighting costs and HDR startup delays remain open.
  - [x] **R2.8.3 — [Final assessment](rendering-r2.8.md#r283--final-assessment).** Retain current defaults and track [outstanding work](rendering-r2.8.md#outstanding-work).

**Acceptance.** Moving the camera changes highlights from indoor lighting on the bench and leather. Rotating the environment moves the highlights. Off-screen geometry has a predictable fallback. Record probe update costs separately from steady playback.

**Outcome.** Partial visual acceptance. Bench highlight motion remains inconclusive and the piano view still has GPU budget misses. See the [acceptance review](rendering-r2.8.md#acceptance-and-regressions).

### R3 — Lighting and shadows

Follow the [R3 implementation sequence](rendering-r3.md#implementation-sequence) and [verification budgets](rendering-r3.md#verification-and-budgets). Keep existing lights in Legacy mode. Physical lighting is an explicit choice per light.

- [x] **R3.0 — [Architecture and calibration contract](rendering-r3.md#r30--architecture-and-calibration-contract).** Units, compatibility, exposure boundary and performance targets.
- [x] **R3.1 — [Room copy and calibration baseline](rendering-r3.md#r31--room-copy-and-calibration-baseline).** Verify independent assets and camera matches. Isolate fixture, spill and baked shading.
- [x] **R3.2 — [Physical direct lights](rendering-r3.md#r32--physical-direct-lights).** Opt-in photometric output, temperature and falloff with Legacy compatibility.
- [x] **R3.3 — [Shadow update cost](rendering-r3.md#r33--shadow-update-cost).** Reduced point and spot redraws and uploads in the [15 cm table test](rendering-r2.6.8.md#performance-and-integrity).
- [x] **R3.4 — [Finite emitters](rendering-r3.md#r34--finite-emitters).** Compared the point, sphere approximation and oriented disk at equal flux. Keep the point for R3.5.
- [x] **R3.5 — [Soft shadows](rendering-r3.md#r35--soft-shadows).** Compared fixed and adaptive filtering for all three light types. Retain current defaults.
- [x] **R3.6 — [Contact and occlusion](rendering-r3.md#r36--contact-and-occlusion).** Compared SSAO, GTAO and isolated contact shadows. Keep current defaults.
- [x] **R3.7 — [Room review](rendering-r3.md#r37--room-review).** Verified playback, motion, runtime edits and resource lifetime. Retain Legacy defaults and cached shadows.

**Acceptance.** Test on clean surface colors with the old baked shadows removed. Move the coffee table and verify its shadow follows. Check the contact points under the stand and stool, softness away from the wall, halos around thin parts and stability during camera movement.

### R4 — Camera rendering

The [R4 contract and verification plan](rendering-r4.md) defines a per-camera opt-in pipeline. Preserve existing output by default and keep reflection capture independent of camera processing.

- [x] **R4.0 — Camera processing contract.** Define color order, property ownership, compatibility and performance budgets.
- [x] **R4.1 — [Linear HDR pipeline](rendering-r4.md#r41--linear-hdr-pipeline).** Added opt-in per-camera processing and preserved the Legacy default.
- [x] **R4.2 — [Manual exposure](rendering-r4.md#r42--manual-exposure).** Added per-camera exposure in stops, animation and live runtime control.
- [x] **R4.3 — [Tone mapping](rendering-r4.md#r43--tone-mapping).** Added an opt-in Reinhard shoulder for Linear HDR cameras.
- [x] **R4.4 — [White balance](rendering-r4.md#r44--white-balance).** Added per-camera temperature and tint, including animation and runtime control.
- [x] **R4.5 — [Automatic exposure](rendering-r4.md#r45--automatic-exposure).** Added opt-in GPU metering, temporal adaptation and EV compensation.
- [x] **R4.6 — [Room review](rendering-r4.md#r46--room-review).** Recovered highlight gradients and preserved the Legacy controls. [GPU and motion timing](rendering-r4.md#timing-investigation-and-remaining-work) remain open.
- [x] **R4.7 — [Optional effects assessment](rendering-r4.md#r47--optional-effects-assessment).** Defer depth of field until C10 close-ups and reassess grading after R6 lighting comparisons.

**Acceptance.** Retain detail in the bright blinds and shaded cabinet in the third view. Switching Output cameras and reopening the project restores authored settings. Keep the editor navigation camera independent.

### R5 — Advanced geometry

The [R5 project plan](rendering-r5.md) defines the geometry contracts, measured table baseline and acceptance checks.

- [x] **R5.0 — [Architecture and baseline](rendering-r5.md#r50-baseline).** Measured the room, furniture and tabletop against the three R4.6 Manual controls.
- [x] **R5.1 — [Editable outlines](rendering-r5.md#r51--editable-outlines).** Define and edit closed paths with straight and curved segments.
- [x] **R5.2 — [Extrusion](rendering-r5.md#r52--extrusion).** Added concave caps, side walls and optional bevels to Mesh.
- [x] **R5.3 — [Profile sweeps](rendering-r5.md#r53--profile-sweeps).** Added continuous moulding, section editing and a braid comparison.
- [x] **R5.4 — [UVs and finishes](rendering-r5.md#r54--uvs-and-finishes).** Added independent cap and edge mapping, seam placement, a second finish and a carving study.
- [x] **R5.5 — [Shaping](rendering-r5.md#r55--shaping).** Selected a circular loft with a curved centreline for the cabriole leg study.
- [x] **R5.6 — [Organic surfaces](rendering-r5.md#r56--organic-surfaces).** Compared silhouettes, buffer sizes, picking and shadows for cushions, the instrument case and foliage.
- [x] **R5.7 — [Room review](rendering-r5.md#r57--room-review).** Replaced the 16-piece top with a sweep and inlay in a separate study. [Compare the three views](rendering-comparisons/table/index.html).

**Acceptance.** Preserve the table's measured 50 × 28 × 18 inch dimensions and a continuous edge profile. Compare object count, triangles, draw calls and editing effort with the assembled version. Preserve [geometry sharing and caching](mesh-and-geometry.md#m5).

### R6 — Baked lighting

See the [R6 project plan](rendering-r6.md) for architecture, performance gates and acceptance tests. The [receiver study](rendering-r6.4.0.md) supports a single page for large fixed receivers with probe-only lighting as the fallback.

- [x] **R6.0** — Architecture review, Music Room lighting baseline and performance budgets.
- [x] **R6.1** — [Static scene object settings and mobility tracking](rendering-r6.md#r61--static-scene-objects).
- [x] **R6.1.1** — [Independent static object eligibility](rendering-r6.md#r611--independent-static-object-eligibility).
- [x] **R6.2** — [Static shadow caching and performance evaluation](rendering-r6.md#r62--static-shadow-caching).
- [x] **R6.3** — [Compare lightmaps with probes, probe-only lighting and runtime rays](rendering-r6.md#r63--technique-selection).
- [x] **R6.4** — [Receiver cost test, secondary UV coordinates and atlas generation](rendering-r6.md#r64--uvs-and-atlas).
- [x] **R6.5** — [Diffuse transport, lightmaps and directional probes](rendering-r6.5.md).
- [x] **R6.6** — [Runtime lightmaps and movable receivers](rendering-r6.6.md).
- [x] **R6.7** — [Editor controls, browser-local persistence, invalidation and rebaking](rendering-r6.7.md).
- [x] **R6.8** — [Music Room visual and performance review](rendering-r6.8.md).

**Acceptance.** Two placements can share a material while receiving different baked lighting. Moving a static object identifies affected data. A movable object leaves no permanent shadow. Playback loads the bake without recalculating it.

### R7 — Rendering workflows

See the [R7 project document](rendering-r7.md) for ownership, implementation order and acceptance tests.

- [x] **R7.0 — Architecture, workflow decisions and acceptance criteria.** Separate authored presets, temporary previews, local comparisons and server-side asset checks.
- [x] **R7.1 — Shader preview light.** Default **Preview Light** on for PBR previews and keep the choice local to the preview.
- [x] **R7.2 — Named lighting presets.** Use [stable scene references](scene-object-references.md), keep camera selection independent and restore prior runtime values on exit.
  - [x] **R7.2.0 — Data and references.** Persist validated scene presets and remap their light references through hierarchy edits and history.
  - [x] **R7.2.1 — Preview.** Switch lighting temporarily and restore prior runtime values.
  - [x] **R7.2.2 — Authoring.** Add preset management and explicit application to the scene.
- [x] **R7.3 — Camera reference image.** Align a local photograph with Output and adjust opacity.
- [x] **R7.4 — Repeatable comparisons.** Capture matched before-and-after images and report differences in settings.
- [x] **R7.5 — Project asset dependency viewer.** Trace assignments, defaults, aliases, overrides and external references.
- [x] **R7.6 — Find Unused Assets and safe cleanup.** Preview selections and recheck dependencies at deletion time.
- [x] **[R7.7 — Music Room review](rendering-r7.7.md).** Validate all three camera workflows, asset safety and performance against [R6.8](rendering-r6.8.md).

**Acceptance.** Switch lighting without duplicating the room, saving preview values or creating undo entries. Compare a reference from the same camera framing. The asset audit must retain the English walnut default even though no material uses that texture directly.

### R8 — Lighting and material calibration

See the [R8 project document](rendering-r8.md) for controls, experiments and acceptance criteria.

- [x] **[R8.0](rendering-r8.0.md)** — Establish photographic comparison metrics and controlled test scenes.
- [x] **[R8.1](rendering-r8.1.md)** — Isolate the orange entrance lighting.
- [x] **[R8.2](rendering-r8.2.md)** — Identify the source of cool shaded surfaces.
- [x] **[R8.3](rendering-r8.3.md)** — Calibrate diffuse lighting, bounce and camera response.
- [x] **[R8.4](rendering-r8.4.md)** — Calibrate reflections and highlights on wood and leather.
- [x] **[R8.5](rendering-r8.5.md)** — Apply the calibration to a separate Music Room project.
- [x] **[R8.6](rendering-r8.6.md)** — Review visual results, performance and remaining limitations.

**Acceptance.** Verify one shared nighttime setup across all three cameras. Publish matched views, measurements and performance costs while preserving the original room.

### R9 — Rendering and runtime performance

See the [R9 project document](rendering-r9.md) for workloads, measurement rules and acceptance criteria.

- [ ] **[R9.0](rendering-r9.md#r90--reliable-measurement-infrastructure)** — Reliable measurement infrastructure.
- [ ] **[R9.1](rendering-r9.md#r91--static-and-dynamic-benchmark-scenes)** — Static and dynamic benchmark scenes.
- [ ] **[R9.2](rendering-r9.md#r92--gpu-buffer-uploads)** — GPU buffer uploads.
- [ ] **[R9.3](rendering-r9.md#r93--transform-updates-and-scene-traversal)** — Transform updates and scene traversal.
- [ ] **[R9.4](rendering-r9.md#r94--static-geometry-and-shadow-rendering)** — Static geometry and shadow rendering.
- [ ] **[R9.5](rendering-r9.md#r95--deferred-lighting)** — Deferred lighting.
- [ ] **[R9.6](rendering-r9.md#r96--reflection-probes)** — Reflection probes.
- [ ] **[R9.7](rendering-r9.md#r97--baked-lighting-performance-and-artifacts)** — Baked lighting performance and artifacts.
- [ ] **[R9.8](rendering-r9.md#r98--camera-movement-and-frame-scheduling)** — Camera movement and frame scheduling.
- [ ] **[R9.9](rendering-r9.md#r99--final-performance-and-regression-review)** — Final performance and regression review.

**Acceptance.** Publish reproducible comparisons for the Music Room and dynamic arena, verify rendering and runtime correctness and document remaining budget misses.

## Authoring workarounds to retire

| During the study | Proposed replacement |
| --- | --- |
| Combined primitives for curved furniture, trim and soft furnishings | Sweeps, lofts, deformation and imported geometry in R5 |
| Flattened multiple wood finishes and decorative layers into one image | Editable graph layers in R1 and UV controls in R5 |
| Painted highlights and placed extra lights to suggest reflections | Surface response in R1 and reflected surroundings in R2 |
| Calculated shadows externally and embedded them in color textures | Dynamic shadows in R3 and separate static lightmaps in R6 |
| Changed runtime lights manually for the third photograph | Named lighting presets in R7 |
| Compared screenshots externally and manually traced unused assets | Camera comparison and dependency tools in R7 |

## Comparison and performance protocol

1. Preserve the saved room as a control. Capture Output at 1400 × 1050, 4:3, with the original camera transforms and [each camera’s saved vertical field of view](rendering-r8.md#fixed-controls). Record the scene revision, device, browser, render settings and lighting state.
2. Use **Reference Photo** with IMG_6756 for the table, piano and sofa. Use **Reference Photo 2** with IMG_6757 for the drawer side, map and stand. Use **Reference Photo 3** with IMG_6763 for the sofa, bench and entrance. Check highlight detail against IMG_6762. Keep IMG_6761 separate when evaluating daylight.
3. In a working copy, remove baked highlights, fixed shadows and compensating lights as their replacements become available. Keep a matched control for each comparison. Test both still frames and camera motion.
4. Measure CPU and GPU frame times, median and p95, draw calls, batches, GPU memory and uploads on the same hardware. Record cold loads, steady playback and edits separately. Agree on budgets from the baseline before making optional effects defaults.
5. Follow the [property system](property-system.md). Keep graph compilation, asset resolution and inheritance work out of unchanged frames. Update only dirty GPU data. Runtime animation and preview changes must leave persistence and undo history untouched.

**Next step.** Start [R9.0](rendering-r9.md#r90--reliable-measurement-infrastructure). Repeat the [R8.6 moving-table investigation](rendering-r8.6.md#moving-table-investigation) with sustained GPU timing and separate shadow and lighting measurements. Keep the [R4.6 timing investigation](rendering-r4.md#timing-investigation-and-remaining-work) open before adding camera effects.
