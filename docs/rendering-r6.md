# R6 — Static objects and indirect lighting

**R6.2 complete, December 21, 2026.** [Rendering plan](rendering-system.md#r6--baked-lighting) · [Baseline](../tests/performance/rendering-r6.0.json) · [Shadow measurements](../tests/performance/rendering-r6.2.json) · [R3 static object proposal](rendering-r3.md#future-work--static-scene-objects)

R6.0 establishes a control and a design for evaluating changes. It leaves the renderer, scene data and editor unchanged. Start with mobility and measure shadow reuse independently. Choose an indirect lighting technique at R6.3. The later baking steps describe the candidate workflow if lightmaps justify their cost.

## Architecture review

Unity separates [contribution and reception](https://docs.unity3d.com/cn/6000.0/ScriptReference/ReceiveGI.html). A contributor can receive light from probes without occupying atlas space. Each [renderer has its own UV scale and offset](https://docs.unity3d.com/ja/6000.0/ScriptReference/Renderer-lightmapScaleOffset.html). [Baked Indirect](https://docs.unity3d.com/es/current/Manual/LightMode-Mixed-BakedIndirect.html) keeps direct light and shadows live while supplying indirect illumination through lightmaps and probes.

Godot's [LightmapGI workflow](https://docs.godotengine.org/en/stable/tutorials/3d/global_illumination/using_lightmap_gi.html) uses secondary UVs, lets lights contribute indirect illumination while retaining real-time direct lighting, and handles reflections separately. [GeometryInstance3D](https://docs.godotengine.org/en/stable/classes/class_geometryinstance3d.html) controls geometry participation. [LightmapGIData](https://docs.godotengine.org/en/stable/classes/class_lightmapgidata.html) tracks the scene users of a bake.

Adopt the separation of responsibilities. A fixed wall may contribute to bounce, a tiny fixed detail may use a probe, and the movable table must leave no lighting imprint. A single Static checkbox cannot express all three decisions. The editor already has placement identity and shared geometry. Keep those and give the scene ownership of lighting results.

### Current constraints

- [ShadowCasterCache](../src/Renderer/RenderPasses/ShadowCasterCache.ts) checks per-instance matrices and stores layer masks. Movement dirties old and new coverage. An affected local layer still draws every overlapping caster range. Stationary layers already skip drawing. Directional cascade fitting depends on the view.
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
- Proposed room limits for prototypes are 16 MiB additional cached local depth (one copy of the current pool) and 32 MiB additional resident indirect lighting including mipmaps, UVs, probes and bindings. One 1024² RGBA16F page costs about 10.67 MiB with mips. Count staging and replacement overlap separately. Start with a 64 MiB peak for indirect playback resources. Preserve existing environment budgets. Measure editor bake time and scratch memory before setting bake limits at R6.3.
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

Compare diffuse lightmaps plus irradiance probes, probe-only lighting and a runtime approach under the same openings, direct light and materials. Evaluate light leaks through thin walls, soft contact shading, color bleeding, temporal stability, moving receivers, preparation time, WebGPU limits and memory. Screen-space estimates must also handle off-screen sources. Document the choice and revise the remaining steps before committing to a solver.

### R6.4 — UVs and atlas

For lightmaps, cache deterministic non-overlapping secondary charts by geometry revision and unwrap settings. Preserve surface UVs. Validate seams, mirrored transforms, degenerates, gutters and mip bleed. Allocate by world area and density per scene placement and surface. Store page and UV scale/offset outside the material. Reuse geometry across differently lit copies. Test imported, procedural and multi-surface meshes.

### R6.5 — Indirect lighting

Snapshot eligible fixed geometry, material response, emitters and selected sources. Exclude movable geometry as occluders and emitters in the static solution. Start comparisons with scene-linear diffuse irradiance before receiver albedo, exposure and tone mapping. Keep direct illumination and its shadows live. Account for each source once. Replace any overlapping environment diffuse term, retain separate specular reflections and avoid applying occlusion twice. Verify with a neutral enclosure, colored wall, blocked opening and movable table.

### R6.6 — Runtime reception

Resolve scene-owned bindings once per placement using stable scene and prefab instance identity plus surface identity. Never key on a display name, hierarchy path or transient batch slot. Compare sampling in the geometry pass with carrying lookup data into deferred lighting. Measure attachment bandwidth, binding limits and batch splits. Apply diffuse response once. Give movable receivers interpolated irradiance or the existing fallback. Reuse uploaded data across frames and cameras.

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
