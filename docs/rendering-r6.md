# R6 — Static objects and indirect lighting

**R6.4.2 complete, December 21, 2026.** [Rendering plan](rendering-system.md#r6--baked-lighting) · [Baseline](../tests/performance/rendering-r6.0.json) · [Shadow measurements](../tests/performance/rendering-r6.2.json) · [Indirect measurements](../tests/performance/rendering-r6.3.json) · [R3 static object proposal](rendering-r3.md#future-work--static-scene-objects)

R6.1 introduced mobility and R6.2 measured local shadow reuse. R6.3 selects a prototype with lightmaps for fixed surfaces and diffuse probes for moving or small receivers. The [R6.4.0 receiver study](rendering-r6.4.0.md) supports testing a single page for large receivers with fine probes as a fallback. R6.4.1 prepares reusable charts on demand. R6.4.2 fits the selected receivers on one page with probes for small features. Triangle visibility is next.

## Architecture review

Unity separates [contribution and reception](https://docs.unity3d.com/cn/6000.0/ScriptReference/ReceiveGI.html). A contributor can receive light from probes without occupying atlas space. Each [renderer has its own UV scale and offset](https://docs.unity3d.com/ja/6000.0/ScriptReference/Renderer-lightmapScaleOffset.html). [Baked Indirect](https://docs.unity3d.com/es/current/Manual/LightMode-Mixed-BakedIndirect.html) keeps direct light and shadows live while supplying indirect illumination through lightmaps and probes.

Godot's [LightmapGI workflow](https://docs.godotengine.org/en/stable/tutorials/3d/global_illumination/using_lightmap_gi.html) uses secondary UVs, lets lights contribute indirect illumination while retaining real-time direct lighting, and handles reflections separately. [GeometryInstance3D](https://docs.godotengine.org/en/stable/classes/class_geometryinstance3d.html) controls geometry participation. [LightmapGIData](https://docs.godotengine.org/en/stable/classes/class_lightmapgidata.html) tracks the scene users of a bake.

Adopt the separation of responsibilities. A fixed wall may contribute to bounce, a tiny fixed detail may use a probe, and the movable table must leave no lighting imprint. A single Static checkbox cannot express all three decisions. The editor already has placement identity and shared geometry. Keep those and give the scene ownership of lighting results.

### Current constraints

- [ShadowCasterCache](../src/Renderer/RenderPasses/ShadowCasterCache.ts) checks per-instance matrices and stores layer masks. Movement dirties old and new coverage. Eligible local layers can restore static depth and redraw only overlapping movable casters. Stationary layers already skip drawing. Directional cascade fitting depends on the view.
- [Deferred lighting](../src/Renderer/shaders/deferredCombine.ts) combines direct PBR shading with optional environment and reflection probe inputs. A reflection capture cannot provide spatially varying diffuse bounce through a doorway. Preserve environment background, specular response, decals, legacy shading and unlit output.
- The room shares 95 geometry resources across 1,205 placements. Surface UVs may repeat. They cannot guarantee unique lightmap coordinates. Keep material textures, mesh buffers and placement lighting independently reusable.

## Music Room control

Use project 21, scene 260, the original Lighting Calibration assembly. The [R5.7 sweep](rendering-r5.md#r57--room-review) stays a separate comparison. Match IMG_6756, IMG_6757 and IMG_6763 at night. The window contributes no light and the hall lights are off. The two-bulb 3000 K fixture is the direct source in the room. Allow 3000 K spill from the adjacent room through the opening and above the 90-inch partition under the vaulted ceiling. Use daytime photos for geometry only.

The control retains existing compensating lights. For a physical comparison, separately disable artificial fills and painted lighting in a working copy, retain the intended adjoining-room source, and compare with and without bounce under identical direct lighting. Never bake a proxy for bounce and then add it again at runtime.

The isolated browser uses the physical fixture at 1,800 lm, environment intensity zero, no local probe, 1400 × 1050 Output, Linear HDR, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder. The three WebP hashes match R4.6 and R5.0. Rectangles and all eight samples are in the report. RGB is the mean of signed scene-linear channels before display processing. Display is the mean of the three 8-bit channels before WebP compression. The off control changes only fixture flux to zero and verifies restoration.

| View and patch | Linear RGB at 1,800 lm | Linear RGB at 0 lm | Display on / off |
| --- | --- | --- | --- |
| [1](rendering-comparisons/table/original-1.webp) score | .455 / .240 / .146 | .172 / .151 / .130 | 150.9 / 116.3 |
| [2](rendering-comparisons/table/original-2.webp) stool | .022 / .012 / .007 | .012 / .009 / .006 | 23.3 / 17.2 |
| [3](rendering-comparisons/table/original-3.webp) blinds | .246 / .153 / .102 | .143 / .120 / .096 | 121.9 / 105.5 |
| 3 table | .006 / .004 / .002 | .006 / .004 / .002 | 13.5 / 13.5 |
| 3 mirror wall | 9.230 / 1.344 / −.066 | .098 / .076 / .044 | 154.4 / 81.9 |

The remaining light includes existing fills and material response. It cannot isolate physical indirect light. Investigate the signed blue channel and the strong red response near the entrance separately from the cool sofa and blinds. Check both shadow detail and light leaks at openings. Keep exposure fixed for the comparison.

### Playback baseline

The third camera follows the [R4.6 protocol](rendering-r4.md#timing-investigation-and-remaining-work). Move the table 15 cm and back over 60 frames. Measure 21 GPU timestamps separately from 180 playback intervals after 30 warmups. Count submissions on separate frames. Times below are milliseconds from the first run on Chrome 159.0.8154.108.

| Table | GPU median / p95 | Host p95 | Interval p95 | Queue drain | Layers | Draws |
| --- | --- | --- | --- | --- | --- | --- |
| Stationary | 10.355 / 12.517 | 1.9 | 16.7 | 10.1 | 0 | 253 |
| Moving | 11.338 / 12.911 | 2.6 | 16.7 | 8.5 | 5 | 1,166 |

The measured return step submitted 913 extra ranges covering 2,562 instance submissions across four point faces and one spot layer. Instances can occur multiple times. These counts include movable casters. They bound potential savings before accounting for depth copies. Both cases issued 755 buffer writes totaling 198,964 bytes and zero texture writes. All 16 shadow comparisons agreed with forced redraws across 13 layers. Keep the earlier R4.6 timing investigation open.

### Reproduce

Run the first command offline. For a new report, run the local editor on port 3000 with the original project available and use Chrome with WebGPU timestamps. Supply a new filename. The proxy forwards only API GET requests. Lighting, camera and pose changes are isolated in the browser.

```sh
node tests/performance/indirect-baseline-results.mjs
node tests/performance/run-indirect-baseline.mjs /tmp/room-r6.json
node tests/performance/indirect-baseline-results.mjs /tmp/room-r6.json
```

Exact hashes and rounded samples are reference-machine checks. Review differences across drivers and browser versions before replacing a reference. Use this checker for the unchanged path. Compare optimized paths separately so a deliberate reduction in submissions can be measured.

Two additional isolated runs reproduced the hashes, samples and submission counts. Across three trials GPU p95 ranged from 11.469 to 12.517 ms stationary and 12.780 to 12.976 ms moving. Host p95 ranged from 1.6 to 1.9 ms and 2.1 to 2.6 ms respectively. No interval exceeded 25 ms. These short tests cover one camera with Manual exposure.

## Performance gates

- Retain the 16.67 ms GPU and 5 ms host p95 targets. Investigate intervals over 25 ms, growing queue drain, repeated regressions above 0.50 ms and host increases above 25%. Repeat paired trials in both orders on an idle machine. Report medians, tails, cold preparation, uploads and peak allocations separately.
- With R6 disabled require unchanged images, draws, writes and GPU allocations. No new full-scene walks, property resolution, database access or per-frame hashing. For static reuse require first-frame correctness, zero stationary redraws and fewer moving submissions with a repeatable host or GPU benefit including restoration cost.
- Proposed room limits for prototypes are 16 MiB additional cached local depth (one copy of the current pool) and 32 MiB additional resident indirect lighting including mipmaps, UVs, probes and bindings. One 1024² RGBA16F page costs about 10.67 MiB with mips. Count staging and replacement overlap separately. Start with a 64 MiB peak for indirect playback resources. Preserve existing environment budgets. Validate the provisional R6.3 bake targets with actual triangle transport in R6.5.
- Reject unsupported allocations before starting. Exercise resize, switching scenes, deleting a bake, cancellation, replacement and device loss. Release obsolete resources after submitted work completes. No automatic bake on open or playback.

## Implementation sequence

### R6.1 — Static scene objects

**Implemented.** In the Inspector, select **Transform → Static** for an object expected to stay fixed in world space during playback. Existing objects default to movable. The scene root and grouping nodes can remain unchecked. A movable child such as the coffee table can still move independently beneath a static parent.

The checkbox changes one placement. **Apply to descendants** copies its current value to editable descendants, including nested prefab placements. Unchanged values are skipped. Each changed placement uses its own save and undo entry. A failed save rolls back that placement independently. The usual blue label menu applies or reverts a prefab override. An explicit false override can keep a movable instance of a static prefab.

[TransformRuntime](../src/Renderer/TransformRuntime.ts) exposes read-only `isStatic`. [RenderNode](../src/Renderer/Drawables/SceneNodes/RenderNode.ts) caches world-space motion and propagates changes through affected descendants until that motion state stops changing. Reparenting checks the new parent immediately. No scene scan or authoring property lookup runs on unchanged frames.

- Live position, rotation or scale changes demote that subtree until a full authored restore, including Stop. Moving back or pausing cannot clear the demotion. Runtime changes leave the checkbox, saves and undo history alone.
- [Playback](../src/Animation/Playback.ts) excludes bound transform targets between samples and while paused. A temporary pose also excludes its subtree until release restores the live transform. Independent runtime movement still prevents eligibility. Color and activation tracks alone leave mobility unchanged.
- Authored poses can change while Static stays checked. Consumers must check world revisions as well as mobility. Static does not change casting, light reception, reflection capture inputs or bake participation. Shadow reuse begins in R6.2.

Run `npm run test:scene-history` for persistence, transforms, runtime isolation and playback. Run `npm run test:inspector` for nested prefab controls, override actions and descendant edits. For a manual check, mark an ancestor static, apply to descendants, then clear Static on one child. Reload and check that its siblings still have their authored flags. Animate the parent and stop playback. The authored settings should remain unchanged.

The R6.1 Music Room rerun matched all three R6.0 image hashes, lighting samples, uploads, draw counts and 16 shadow comparisons. Stationary and moving GPU p95 measured 12.911 and 13.173 ms. Host p95 measured 1.7 and 2.1 ms. No interval exceeded 25 ms. This is a compatibility check on the unchanged scene.

### R6.1.1 — Independent static object eligibility

**Implemented.** The Static checkbox belongs to one placement. A checked wall under an unchecked room qualifies as static while the room is stationary. Changing a parent's checkbox alone leaves child eligibility unchanged. **Apply to descendants** remains an explicit edit.

Runtime movement, a transform animation binding or an active pose preview suspends static eligibility throughout the affected subtree, including through unchecked intermediate nodes. Releasing one source of motion cannot restore eligibility while another remains. Reparenting checks the new branch immediately. A script moving an object back to its starting position still requires an authored reset. These checks run on changes and introduce no per-frame hierarchy traversal.

To verify, leave the scene and room unchecked, mark one wall Static, save and reopen. Check that only the wall is marked and that no ancestor warning appears. The history tests verify effective eligibility during parent movement, reparenting, overlapping previews and reset. Shadow caching remains R6.2 work.

Two compatibility runs matched the R6.0 hashes, lighting samples, uploads, submissions and shadow controls. Stationary GPU p95 was 15.401 and 14.418 ms. Moving GPU p95 was 15.073 and 14.156 ms. Both trials stayed below 16.67 ms with zero intervals above 25 ms, but exceeded the archived GPU p95 by more than 0.50 ms. The cause is unconfirmed. Include paired unchanged controls when measuring R6.2.

### R6.2 — Static shadow caching

**Implemented.** Mark stationary geometry **Static** in the Transform Inspector. Leave the table and other moving objects unchecked. No changes to saved scenes are required. Only local point and spot shadows use the new cache. Directional cascades keep their view-dependent fitting and rendering.

#### How it works

1. [Deferred submission](../src/Renderer/RenderPasses/DeferredRenderPass.ts) records static placements in actual instance order after batch selection. Particle instances remain movable. Directional draws retain the original contiguous ranges.
2. [ShadowCasterCache](../src/Renderer/RenderPasses/ShadowCasterCache.ts) checks placement identity and world revision for static instances. This skips 16 matrix comparisons per unchanged static caster per local light. Movable casters retain the matrix comparison path. Membership, geometry, projection and transform changes invalidate old and new coverage. A slot changing ownership cannot inherit a previous occupant's revision. Split runs preserve non-casting gaps and instance offsets.
3. [ShadowDepthPass](../src/Renderer/RenderPasses/ShadowDepthPass.ts) draws an ordinary layer on first use or when static depth is invalid. On the first subsequent update with stable static coverage it creates a static-only depth image. Each affected face then starts with a copy of static depth and draws every overlapping movable caster. This removes the previous silhouette, including when the last movable caster leaves. Unchanged layers perform neither copies nor draws.
4. Each 512² point face costs 1 MiB and the 1024² spot layer costs 4 MiB. The additional pool is capped at 16 MiB per renderer. Layers without static coverage, copy support or space use ordinary redraws. Changes to static coverage and light projection release affected images. Owner changes, pool removal, abandoned encoders and canvas teardown invalidate the corresponding caches.

#### Music Room measurements

The [paired reports](../tests/performance/rendering-r6.2.json) use the R6.0 control and opposite trial orders. In the isolated browser only, mark all 1,083 drawable placements outside the coffee table subtree static. This measures a mostly fixed room. It does not classify the saved project. The revisions-only run uses a zero depth budget. Each run measures the same stationary and moving frames, with 21 GPU timestamp samples and 180 host intervals per case.

| Moving table | Draws | Shadow draws | Median host ms | Host p95 ms | GPU p95 ms |
| --- | ---: | ---: | --- | --- | --- |
| All movable | 1,166 | 913 | 2.0 / 2.0 | 2.3 / 4.0 | 15.335 / 14.615 |
| Revisions only | 1,166 | 913 | 2.1 / 1.9 | 3.3 / 2.1 | 14.680 / 14.287 |
| Cached depth | 373 | 120 | 1.9 / 1.8 | 2.8 / 2.0 | 15.729 / 15.139 |

The measured return step restored four point faces and one spot layer. Shadow instance submissions fell from 2,562 to 365, including repeated instances across layers. Stationary frames remained at 253 draws, zero shadow updates and zero copies. All cases kept 755 buffer writes, 198,964 uploaded bytes and zero queue texture writes. No interval exceeded 25 ms.

The separate CPU comparison loop measured 0.112 / 0.092 ms median for three all-movable caches, 0.074 / 0.100 ms with revisions alone and 0.082 / 0.070 ms with cached depth. This isolates comparison work and excludes traversal. Restoring 8 MiB took 0.25 / 0.31 ms per five-layer set (about 31 / 25 GiB/s), including encoding, submission and completion amortized across ten sets. Full-frame timestamps include copies. Individual shadow pass timestamps can exclude a preceding restore or cache build.

Keep the optimization for its repeatable reduction in moving host median and draw submissions. GPU p95 rose by 0.394 / 0.524 ms against the all-movable control and exceeded revisions alone by over 0.50 ms in both trials. Host p95 varied with order. All trials met frame and host targets. Recheck the copy tradeoff on other GPUs and with fewer static casters before expanding the cache. The earlier R4.6 timing investigation remains open.

Each configuration passed 16 first-frame comparisons against forced unculled redraws, including an abandoned encoder. Six additional warmed-cache comparisons cover a table teleport, hiding the table, moving a bench parent, disabling a caster, moving the fixture and changing static membership. All matched the full reference. The CPU tests also cover replacement geometry, reused slots, mixed static and movable runs and clipping boundaries.

#### Reproduce R6.2

The first two commands run offline. For fresh measurements, run the local editor with project 21 available on port 3000. Use two new paths and run sequentially in an idle session. The browser uses the GET-only proxy.

```sh
node --test tests/rendering/shadow-cache.test.mjs
node tests/performance/static-shadow-results.mjs
node tests/performance/run-static-shadows.mjs /tmp/shadows-first.json
node tests/performance/run-static-shadows.mjs /tmp/shadows-second.json --reverse
node tests/performance/static-shadow-results.mjs /tmp/shadows-first.json /tmp/shadows-second.json
```

### R6.3 — Technique selection

**Decision.** Prototype surface lightmaps for large fixed receivers and scene-owned irradiance probes for moving objects and small details. A lightmap lets each side of a thin partition keep independent illumination. Probe interpolation needs an explicit visibility test across that boundary. Keep fine probes alone as a serious alternative if the extra geometry, storage or rendering costs fail R6.4.0. Average floor accuracy alone does not distinguish the two high-quality options. Defer live ray integration given its noise and frame cost.

#### Controlled comparison

The [room inventory](../tests/performance/indirect-room.mjs) reads the R6.0 scene. The [WebGPU experiment](../tests/performance/indirect-kernel.mjs) uses its dimensions, partition, fixture center and furniture bounds. This is a one-bounce analytical model. It isolates diffuse reception from existing painted lighting, fill lights, reflections and camera processing. It does not trace the saved triangle meshes or predict final photo accuracy.

- All variants use the same 126 to 96 inch sloping ceiling, 90 inch partition, 48 inch passage and dark window and hall. Assume an isotropic 1,800 lm fixture with a 16.5 cm distance clamp and constant adjoining radiance of 2 in test units. Treat both 3000 K sources as neutral after white balance. Adjoining intensity remains uncalibrated.
- Trace cosine-weighted upward rays to the first surface. Test visibility to the lamp there. Use neutral 0.70 walls and ceiling and a common reddish test reflectance (0.36, 0.11, 0.04) for the piano and sofa boxes and 8 cm bench seat. Omit the seat legs and movable table. Measure incident diffuse irradiance divided by π, before receiver albedo or direct shading. World-space rays include sources outside the camera view.
- Compare a 192 × 256 floor 1 cm above ground against 2,048 rays per point. Exclude the two solid footprints. Contact covers the seat footprint plus 12 cm. Bleed measures red minus blue. Spill isolates the adjoining source. Three points at table height (45.72 cm) travel 15 cm in 128 steps each against a 4,096-ray reference. Only upward normals are tested.
- Errors below are sums of absolute differences divided by summed absolute reference values, in percent. Phase measures RGB change when rotating the sampling pattern with the scene held still. A second floor reference at 4,096 rays with a different rotation disagrees by 0.211% RGB, 1.072% contact, 1.435% bleed and 1.150% spill. Treat smaller differences as inconclusive.

| [Floor reference](rendering-comparisons/indirect/reference.webp) and variants | RGB | Contact | Bleed | Spill | Moving | Phase |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Hybrid](rendering-comparisons/indirect/hybrid.webp) | 1.661 | 5.725 | 5.535 | 4.398 | 0.789 | 0 |
| [12 × 16 × 9 probes](rendering-comparisons/indirect/probes.webp) | 4.005 | 5.785 | 16.226 | 7.195 | 0.789 | 0 |
| [24 × 32 × 9](rendering-comparisons/indirect/dense.webp) | 1.921 | 6.576 | 7.102 | 4.627 | 0.684 | 0 |
| [48 × 64 × 17](rendering-comparisons/indirect/fine.webp) | 1.620 | 4.640 | 5.528 | 4.207 | 1.115 | 0 |
| [Hybrid HQ](rendering-comparisons/indirect/hybridHQ.webp) | 0.390 | 1.414 | 2.303 | 1.679 | 0.789 | 0 |
| [Fine probes HQ](rendering-comparisons/indirect/fineHQ.webp) | 0.499 | 1.312 | 2.783 | 1.719 | 0.129 | 0 |
| [8 live rays](rendering-comparisons/indirect/runtime8.webp) | 50.416 | 88.605 | 82.566 | 70.445 | 50.259 | 74.528 |
| [32 live rays](rendering-comparisons/indirect/runtime32.webp) | 21.780 | 44.436 | 31.090 | 25.303 | 27.411 | 26.897 |

| Reference | Hybrid HQ | Fine probes HQ | 32 live rays |
| --- | --- | --- | --- |
| ![Reference floor](rendering-comparisons/indirect/reference.webp) | ![Lightmap](rendering-comparisons/indirect/hybridHQ.webp) | ![Probe grid](rendering-comparisons/indirect/fineHQ.webp) | ![Live estimate](rendering-comparisons/indirect/runtime32.webp) |

The rear wall is at the top. Black masks mark the piano and sofa. All previews use the same display curve. Metrics use linear values before image encoding. The stored fields use 256 rays per site or 1,024 at HQ. Both hybrid trials pair a 120 × 156 floor texture with the same coarse 256-ray probes for movement. Fine HQ wins on this short path. Stored fields are phase stable by construction. Fixing live ray rotation would freeze the sampling noise. The experiment includes no temporal reconstruction or denoising.

**Leak test.** Mean spill over the full diagnostic floor was 0.03127 through the upper gap alone and 0.08700 through the passage alone, totaling 0.11827 with both open. Closing both gave zero. The sealed wall also passed for the floor map and a grid wholly inside. Shifting the coarse grid 30 cm across the zero-thickness boundary let exterior probes illuminate 2,048 of 49,152 interior points, peaking at 0.99219. Require visibility-aware interpolation, reject sites inside solids and test both wall faces. A map still needs isolated charts and padded mip levels.

#### Cost and feasibility

[Two Chrome trials](../tests/performance/rendering-r6.3.json) reversed evaluation order and reproduced all quality metrics. Pipeline creation took 3.3–3.5 ms. Warm preparation medians from five GPU timestamps per field follow. Sizes count RGBA16F payload only.

| Field | Bytes | 256 rays (ms) | 1,024 rays (ms) |
| --- | ---: | ---: | ---: |
| Floor | 149,760 | 2.097 | 9.175–9.568 |
| Coarse probes | 13,824 | 0.524 | — |
| Medium probes | 55,296 | 0.852–0.918 | — |
| Fine probes | 417,792 | 6.029–6.685 | 25.821–25.952 |

At 1400 × 1050, 21 warm samples per method measured a single filtered lookup at 0.197–0.262 ms median (0.197–1.180 ms p95). Eight live rays took 5.046–5.571 ms median and 32 took 21.627–21.758 ms (7.078 and 23.527–23.658 ms p95 respectively). The latter exceeds the entire frame budget. These isolated compute passes exclude geometry submission, directional coefficients, probe visibility, blending and the rest of the frame. R6.2 already approached 16.67 ms. Measure combined costs before accepting either stored solution.

- The 1,083 candidate placements outside the table contain 142,384 triangles covering 541.622 m² including hidden faces. At 16, 32 and 64 texels/m, estimated demand is 138,656, 554,621 and 2,218,484 texels. Assuming 65% usable area gives one, one and four 1024² pages. Four mipmapped RGBA16F pages cost 42.67 MiB and exceed the resident budget. Start at 32 texels/m with a two-page cap (21.33 MiB). Count actual padding, seam duplication and probes. Two floats per shared vertex alone cost 208 KiB for 26,661 vertices.
- The device reports 8192² textures, 2048³ textures, 256 array layers, 128 MiB per storage buffer binding and four storage textures per stage. The [full G-buffer](../src/Renderer/RenderSettings.ts) already consumes 32 of 32 color attachment bytes per sample. The [combine layout](rendering-r2.6.md) uses 14 of 16 sampled textures with shadows and local reflections. Reserve room for both indirect inputs and verify the actual pipelines.
- Provisional editor targets for this room are a preview in 5 seconds, final bake in 60 seconds and at most 128 MiB extra scratch. Use cancellable tiles. The analytical timings omit triangle acceleration, chart preparation, transfers and publication. Record these separately before confirming the targets.

Run the archive checks offline. For fresh trials use new directories, the local editor on port 3000 with the R6.0 project and Chrome with WebGPU timestamps. The [runner](../tests/performance/run-indirect-study.mjs) forwards only API reads and writes reports and previews to the supplied directories.

```sh
node tests/performance/indirect-study-results.mjs
node tests/performance/run-indirect-study.mjs /tmp/indirect-first
node tests/performance/run-indirect-study.mjs /tmp/indirect-second --reverse
node tests/performance/indirect-study-results.mjs /tmp/indirect-first /tmp/indirect-second
```

### R6.4 — UVs and atlas

- **R6.4.0 — [Receiver feasibility](rendering-r6.4.0.md) complete.** Selective replay added 37 draws for 50 placements and used 21.94 MiB including the screen target. Full replay added 231 draws and peaked at 72.48 MiB during replacement. Proceed with one 1024² page for large receivers. Keep the remaining placements on probes. Recheck the 32 MiB resident and 64 MiB peak budgets after seam splits, and repeat the timing comparison with real data.
- **R6.4.1 — [Secondary UV charts](#secondary-uv-charts) complete.** Generate and cache chart-local coordinates independently of material textures and scene placement.
- **R6.4.2 — [Atlas packing](#atlas-packing) complete.** Use one 1024² page at 32 texels/m. Keep mip levels 0–2 and four texels of padding on every side.

#### Secondary UV charts

[lightmapCharts](../src/Renderer/Drawables/LightmapCharts.ts) is a CPU preparation step. Each immutable GeometryData revision weakly owns one cached result for its latest angle setting. Placements, transforms and materials are outside the cache key. Ordinary drawing, mesh loading and playback do no chart work. There are no GPU uploads, saved data changes or inspector controls in this step.

- Visit seeds in source triangle order and grow across oppositely directed pairs of indexed edges. Keep existing vertex splits, extrusion edge/cap boundaries and ambiguous edges as seams. This conservative choice preserves imported FBX polygon splits even on flat surfaces.
- Project onto the seed plane with a maximum normal deviation of 35° by default (configurable from 0° through 60°). Require positive area and disjoint interiors in float32 UVs. A folded or overlapping candidate can seed another chart. Each chart has its own object-space UV bounds. Different charts can share local coordinates because packing assigns them distinct atlas rectangles.
- Each chart has contiguous vertex and index ranges. The derived streams map split vertices and triangles back to source IDs, preserving corner order for mirrored draws. Use the source triangles for transformed area and the remap to obtain original attributes. Packing uses private copies. Index width follows the split vertex count. Invalid or collapsed triangles appear explicitly in the skipped list and receive no atlas allocation.
- Limit charts to 256 triangles to bound pairwise overlap checks. The initial per-mesh guard rejects more than 131,072 triangles or 393,216 source vertices before copying input. These are preparation limits only. Handle oversized receivers and missing charts with probe fallback during packing.

The [room audit](../tests/performance/chart-room.mjs) used the R6.4.0 selection and Chrome 159. No triangle was skipped and preparing the charts preserved the captured image. Stream bytes include remaps and exclude JS metadata, scratch and copies.

| Set | Placements | Mesh revisions | Unique charts | Placed charts | Source → split vertices | Cached stream bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Selected receivers | 50 | 6 | 380 | 992 | 1,864 → 2,576 | 50,352 |
| All room geometry | 1,205 | 95 | 4,749 | 32,515 | 28,773 → 40,470 | 824,840 |

One run took 4.1 ms to prepare the selected set and 0.1 ms to revisit it, excluding validation. These are single observations. The 4,312 selected triangles produce 992 separate chart instances. Budget gutters and mip isolation for those instances before assuming the room fits one page. R6.4.0 modeled a single tile per placement.

Run `npm run bench:geometry` for the [chart checks](../tests/rendering/lightmap-charts.mjs) including procedural shapes, binary FBX, mirror winding, seam splits, cache isolation, non-manifold edges, overlapping faces, tiny and degenerate inputs and 32-bit output. Run `node tests/performance/run-chart-room.mjs` with the original project available on port 3000 for the read-only room audit.

#### Atlas packing

[packLightmapAtlas](../src/Renderer/Drawables/LightmapAtlas.ts) accepts a snapshot of eligible placements. The caller supplies a scene-relative key, immutable geometry and world transform for each. Only the placement bindings contain page, normalized UV scale and offset. Their indices match the shared chart list, including separate extrusion edge and cap surfaces. Materials, original texture coordinates and cached chart data remain unchanged.

- Measure transformed triangle area using world-space edge cross products. Estimate chart aspect from the two UV derivatives and normalize scale to maintain requested area density under nonuniform scale, shear and reflection. Translation has no effect.
- Give the largest world areas priority. Break ties by placement key and chart order. A skyline allocator places each padded rectangle at the lowest available height, then the leftmost column. It never adds another page. Fragmentation can leave unused space.
- Use probes for collapsed, uncharted, oversized and unplaced regions. A chart requesting fewer than four texels of area or less than one texel on either axis is too small. Area alone left 58 empty rectangles at 32 texels/m in the initial audit. Binding decisions are per chart, so mapped and probe-lit surfaces can share one placement.
- Align every outer rectangle to four-texel boundaries. Before downsampling, use `lightmapPadding` on each tile's coverage mask to extend valid samples through corners and borders in Manhattan distance order. Empty masks require probe fallback. Downsample with 2 × 2 box filters and stop at mip 2, where one full gutter texel remains. Limit runtime sampling to those three levels with bilinear or trilinear filtering. Wider filters need new padding bounds.

[Music Room measurements](../tests/performance/rendering-r6.4.2.json) use the 50 R6.4.0 placements, totaling 473.85 m² including hidden surfaces. Reserved space counts aligned rectangles and gutters. Covered texels count unique level-zero centers inside mapped triangles before padding.

| Texels/m | Mapped of 992 | Tiny | Page full | Area mapped | Reserved | Covered texels |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 262 | 730 | 0 | 98.43% | 24.57% | 117,748 |
| 32 | 450 | 542 | 0 | 99.26% | 73.28% | 483,017 |
| 64 | 25 | 350 | 617 | 46.24% | 94.19% | 897,005 |

At 32 texels/m, 28 placements use only the atlas, 21 use both paths and one uses only probes. Every allocated chart has coverage. The page requires 11,010,048 bytes (10.5 MiB) of RGBA16F payload. The six shared chart streams occupy 50,352 CPU bytes. The padding helper uses two four-byte indices per tile texel plus the input mask. Process one tile at a time. These counts exclude JS metadata, GPU bindings, uploads and frame targets. The measured packing pass took 3 ms with cached charts in one run. R6.6 must measure actual binding and draw costs for 450 mapped charts, preserving batching across placements wherever possible.

Run `npm run bench:geometry` for [packing and filtering tests](../tests/rendering/lightmap-atlas.mjs) and `node tests/performance/run-chart-room.mjs` for the read-only [room audit](../tests/performance/atlas-room.mjs). The CPU test fills gutters from covered samples, checks ownership through each reduction and checks all bilinear taps inside the transformed bounds. The audit verifies unchanged room output. Lighting values, GPU sampling and persistence remain future work.

### R6.5 — Indirect lighting

Validate triangle visibility against the R6.3 enclosure before adding more bounces. Test directional probe coefficients on walls and ceilings, visibility across partitions and fallback when no valid neighbors exist. Snapshot eligible fixed geometry, material response, emitters and selected sources. Exclude movable geometry as occluders and emitters in the static solution. Start comparisons with scene-linear diffuse irradiance before receiver albedo, exposure and tone mapping. Keep direct illumination and its shadows live. Account for each source once. Replace any overlapping environment diffuse term, retain separate specular reflections and avoid applying occlusion twice. Verify with a neutral enclosure, colored wall, blocked opening and movable table.

### R6.6 — Runtime reception

Resolve scene-owned bindings once per placement using stable scene and prefab instance identity plus surface identity. Never key on a display name, hierarchy path or transient batch slot. Repeat the R6.4.0 paired trials with real baked data and moving receivers. Measure attachment bandwidth, binding limits and batch splits. Apply diffuse response once. Give movable receivers interpolated irradiance or the existing fallback. Reuse uploaded data across frames and cameras.

### R6.7 — Bake management

Provide explicit bake, cancel, clear and rebake operations with progress and missing, stale, failed and ready states. Persist versioned scene results separately from materials. Include input revisions, settings and dependency identities. Publish complete results atomically only while inputs match. Preserve the previous valid result on cancellation. Discard stale bindings and use live lighting until a matching result is available.

| Change | Shadow action | Indirect action |
| --- | --- | --- |
| Fixed transform, ancestor, hierarchy, geometry, visibility or mobility | Invalidate affected old and new layers | Invalidate affected contributors, receivers and probes |
| Movable transform | Update intersecting layers | Refresh probe lookup only |
| Casting flag or light projection | Rebuild affected layers | Invalidate only if a bake input changed |
| Albedo, emission, light intensity, temperature or environment | Reuse unchanged depth for opaque geometry | Invalidate dependent transport |
| Camera exposure, white balance or tone mapping | Reuse local depth | Reuse scene-linear results |

When bounce dependencies cannot be bounded, mark the whole scene bake stale. Keep runtime invalidation transient. Verify save, reopen, undo, prefab updates, duplicate, deletion and corrupt or incompatible data.

### R6.8 — Room review

Compare all three night views and playback against R6.0. Inspect the orange entry, cool blinds and sofa, score, piano, stool feet, ceiling and both paths from the adjacent room. Verify distinct shading on two placements sharing a material, no permanent table shadow, explicit stale data after a wall edit and playback from saved results without recomputation. Record costs, limitations and remaining visual differences.
