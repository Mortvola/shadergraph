# R2.5 — Environment background

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment architecture](rendering-r2.0.md) · [First-use measurements](rendering-r2.4.md#first-use)

## R2.5.0 — Design and acceptance criteria

One scene environment supplies lighting and an optional visible panorama. All cameras inherit it. Scene and Output use the active view's orientation and projection. Independent background brightness lets a user dim a bright sky without losing reflections, or show a panorama with only direct lights on geometry.

This milestone establishes the contract, a [CPU reference](../tests/rendering/background-reference.mjs) and [executable checks](../tests/rendering/background-reference.test.mjs). Run `npm run test:hdr`. Camera overrides, separate sky assets, local reflections, transparent export and changes to tone mapping remain outside R2.5.

| Asset state | Background mode | Lighting intensity | Background intensity | Expected result |
| --- | --- | --- | --- | --- |
| Unassigned, loading, missing or failed | Either | Any | Any | Existing background and direct lighting |
| Ready | Default | Any | Any | Existing background, lighting follows intensity |
| Ready | Environment | 0 | 1 | Panorama visible, no environment illumination or reflections |
| Ready | Environment | 1 | 0 | Opaque black behind geometry, environment lighting intact |
| Ready | Environment | 1 | 1 | Panorama and lighting use the same yaw and source |

### Pipeline preparation experiment

[Four read-only trials](../tests/performance/rendering-r2.5.0.json) on M1, Metal 3, Chrome 159 used the R2.4.5 Music Room study (18/257), camera 1, 1400 × 1050. In fresh browser profiles render direct first to complete scene setup. Alternate the order of the two strategies across pairs. For the asynchronous case an isolated Vite build awaited `createRenderPipelineAsync` on the existing coated environment descriptor and installed the result in the combine pass before drawing. The lazy control used the unchanged synchronous path. All direct and combined images matched the [production repeat](../tests/performance/rendering-r2.4.5-repeat.json). No background shader was present.

| Strategy | First direct draw | Separate preparation | Combined submission | Combined draw through completion | Preparation + draw |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lazy | 87.5 ms | — | 2.1 ms | 27.9 ms | 27.9 ms |
| Async | 78.3 ms | 12.1 ms | 2.8 ms | 14.9 ms | 27.0 ms |
| Async | 65.7 ms | 10.9 ms | 1.5 ms | 13.4 ms | 24.3 ms |
| Lazy | 75.2 ms | — | 1.6 ms | 21.3 ms | 21.3 ms |

Submission is included in draw time. Preparing early moved work out of the first draw with similar total time. Neither strategy reproduced the intermittent one-second delay. Fresh profiles do not guarantee cold driver caches. This small experiment cannot identify the cause or establish a speedup.

**Decision.** Reuse the two existing environment pipelines (plain and coated). Avoid another compilation when visibility changes. Keep the direct-only shader unchanged. Retain lazy creation initially and repeat the experiment with the actual background shader in R2.5.5. If first use stalls, test overlapping preparation with HDR loading. Keep direct rendering usable, request only the needed layout, discard stale completions after device or pass replacement, and redraw on readiness. Never wait for compilation in the playback loop.

### R2.5.1 — Settings and persistence

Extend the [scene schema](../src/Properties/SceneEnvironment.ts) and [R2.2 snapshot](rendering-r2.2.md#persistence-boundary) together with the sibling game-server API.

- Accept exactly `Default` (initial) and `Environment` for `backgroundMode`. Add `backgroundIntensity`, initially 1, with the same finite nonnegative float32 bound as lighting intensity. Retain both settings when switching assets or clearing the assignment.
- Add a non-null double precision column with default 1. Update the scene model, tree and scene responses, copy paths and revision-checked PATCH validator. The R2.2 server required four fields and only accepted Default. Coordinate the release with the editor. New writes require all five fields. Reject malformed, partial, unknown and stale writes without losing saved brightness. Preserve ownership checks and reference deletion protection.
- Read pre-environment scenes with defaults. Upgrade only a complete legacy four-field Default snapshot in memory by supplying 1. Preserve its revision and avoid automatic saves. Reject incomplete new snapshots. Verify reload, scene duplication, project copy with remapped IDs, undo/redo, conflicting edits and migration of populated rows. Update baseline digest normalization only for verified defaults.
- Follow R2.2 property capabilities. Background mode is authored and script-readable. Background intensity also supports live numeric writes and reset without history or persistence. Neither field participates in prefab overrides or animation.

#### Implementation and verification · December 19, 2026

The editor and game-server now share this PATCH body for `/api/scenes/:id/environment`. The server returns the complete environment with its acknowledged `environmentRevision`. Older four-field writes receive 422. Deploy both repositories together and run `node ace migration:run` in game-server before using the new server. Migration `1732487084684_scene_background_intensity` adds `scenes.environment_background_intensity` with default 1. A rollback and reapplication on a populated test database preserved lighting intensity, rotation, mode and revision.

```json
{
  "environment": {
    "assetId": 4,
    "intensity": 0.12,
    "rotation": 0.7853981633974483,
    "backgroundMode": "Environment",
    "backgroundIntensity": 0.375
  },
  "expectedRevision": 7
}
```

[Scene](../src/Scene/Types/Scene.ts) queues mode changes and numeric previews through the existing save and history path. [SceneEnvironmentRuntime](../src/Environment/SceneEnvironmentRuntime.ts) stores live brightness separately and packs the fourth uniform lane as −1 for Default or the visible brightness. Hidden edits skip uploads. Rendering begins consuming this value in R2.5.3.

Run `npm run test:properties`, `npm run test:scene-history` and `npm run test:environments`. The [integration tests](../tests/scene-history/environments.test.mjs) copy settings to fresh scenes in the same and a second project using the destination HDR ID and revision. There is no general scene or project duplication command. Future duplication must provide that ID mapping. Only the benchmark hash input discards the added default brightness for archived R2.3 and R2.4 comparisons. The browser receives the complete scene.

### R2.5.2 — Scene Inspector

Implemented December 19, 2026. Open a scene and select its project item. In the [Environment section](../src/Inspector/SceneEnvironment.tsx), choose **Environment** under **Background** to reveal **Background Intensity**. **Lighting Intensity** controls illumination and reflections independently. Both use the same **Rotation (°)**. Choosing **Default** hides the brightness control and retains its value. The visible panorama follows in R2.5.3.

Set brightness before assigning an HDR asset if desired. The Inspector explains when an unassigned, loading or unavailable asset falls back to the default background. The scene's existing error message and retry action handle failed loads. Asset and material previews remain independent.

Run `npm run test:environments` to exercise the [Inspector](../tests/inspector/scene-environment.jsx) and [runtime](../tests/rendering/scene-environment.mjs). For a manual check, type 0.5 and press Enter, then scrub the label and undo once. Expect 0.5 again. Cancel another edit with Escape. Switch to Default and back, then reopen the project. Verify that 0.5 persists and lighting intensity is unchanged.

### R2.5.3 — Rendering

Use the existing [deferred combine](../src/Renderer/shaders/deferredCombine.ts) environment branch and [scene binding](../src/Environment/SceneEnvironmentRuntime.ts). Reuse group 2's sampler and full specular cube at explicit mip zero. No extra texture, G-buffer attachment, pipeline variant, pass or draw. The 16-byte uniform carries lighting intensity, cosine, sine and a fourth value. Pack −1 for Default and the nonnegative background intensity for Environment. Initialize it explicitly on binding creation, including zero lighting and zero rotation. Keep the sentinel out of authored state. Coalesce changes into at most one write per frame. Hidden brightness edits need no upload.

Identify empty pixels by the exact cleared normal attachment `(0, 0, 0, 1)` from [DeferredRenderPass](../src/Renderer/RenderPasses/DeferredRenderPass.ts). Legacy normals have w = 0, plain PBR tags are ≤ −1 and coated tags have magnitude ≥ 4. A zero XYZ normal alone can describe a valid packed PBR surface. Object IDs are reserved for picking and other scene logic. Leave geometry and decals untouched. Keep implicit-derivative texture samples in uniform control flow before any pixel-dependent return. Preserve checkerboards, debug and shadow cascade views.

For a visible, ready background, use the [fullscreen UV](../src/Renderer/shaders/vertex/fullscreen.ts) at the pixel center and the current [symmetric projection](../src/Renderer/RenderView.ts). Both matrices already have fragment visibility.

```text
ndc = (2u − 1, 1 − 2v)
perspective ray = (ndc.x / P[0][0], ndc.y / P[1][1], −1)
orthographic ray = (0, 0, −1)
lookup = environmentDirection(ray)
```

The existing environmentDirection transforms with w = 0, normalizes and applies inverse yaw. Ignore translation. Parallel orthographic rays sample one direction across the frame, including the editor grid lens. For a future asymmetric lens use two-point unprojection as in the CPU reference.

Multiply linear radiance by background intensity before the scene's displayP3 conversion. Guard against float32 overflow for half-float sources, for example by capping the multiplier at 5 × 10³³ where every positive half-float channel already saturates its affected output channels. Preserve zero channels. Return alpha one. Skip the asset preview's exposure and tone mapping. The [existing order](../src/Renderer/Renderer.ts) draws unlit and transparent objects over this color, then composites bloom and outlines. The background contributes no depth, IDs or bloom mask.

#### Implementation and verification · December 19, 2026

[Environment background sampling](../src/Renderer/shaders/functions/environmentLighting.ts) shares the existing orientation helper and cube binding with reflections. The [combine shader](../src/Renderer/shaders/deferredCombine.ts) runs the lookup only for a visible panorama on cleared pixels without decals. The diffuse benchmark substitutes just the indirect lighting function so it retains the same resource declarations and background code.

To check the result, open a scene with a clear view past the geometry. Assign an HDR asset, choose **Background → Environment**, and rotate the view. Set **Lighting Intensity** to zero and adjust **Background Intensity**. Switch to Output with a perspective camera to see the panorama from its direction. An orthographic camera shows a uniform color because all its rays are parallel.

The [WebGPU check](../tests/rendering/background.mjs) in `npm run test:environments` reads three pixels in each of six frames before bloom. It independently unprojects the camera rays and samples the original cube at level zero. Scene and Output passed within 0.003 per channel with opaque alpha, including zero lighting, black background, positive and negative yaw, orthographic projection and maximum brightness. The [room comparison](../tests/performance/run-diffuse-room.mjs) with `--compare --frames 3 --samples 1` reproduced all nine Default captures in both orders. This short run checks image identity. Performance measurements follow in R2.5.5.

### R2.5.4 — Acceptance tests

- Compare pre-bloom GPU readbacks with the CPU reference on constant and directional HDR fixtures. Use exact texel centers for known values, allow 0.003 absolute display error per channel and test filtered seams separately. Check axes, both poles, positive and negative yaw, a full turn, FOV, non-square aspect, resize, translation, roll, perspective and both orthographic lenses. Verify reflections rotate with the panorama.
- Exercise every row of the behavior table. Cover zero, fractional, HDR and maximum intensity, finite output, black channels, direct lighting, reassignment, retry, project changes, disposal and device replacement. Never show the previous asset during a swap.
- In Scene and Output test empty frames and silhouettes against plain and coated PBR, legacy surfaces, decals, unlit meshes, transparent particles and bloom. Verify picking on geometry and empty space, guides, selection outlines, debug views and isolated previews. Confirm opaque geometry pixels remain identical across background settings.
- Require identical archived direct and combined captures with Default. Keep all R2.4 lighting, memory and disposal checks. Ensure the R2.4 diffuse-only benchmark substitution still compiles if the background uses a helper declared inside the replaced WGSL.

#### Verification · December 19, 2026

- The [camera readbacks](../tests/rendering/background.mjs) compare the rendered background with CPU unprojection and an independent sample of the source cube. They cover 160 × 90 and 95 × 137 targets, translation and roll, a second vertical FOV, parallel rays from editor and Output lenses, both poles, a texel center, a cube edge and the panorama wrap. The [scene lifecycle test](../tests/rendering/scene-environment.mjs) also checks a constant RGBE panorama against decoded linear values. It compares the actual sky before and after replacement, clearing, stalled download, failure, retry, missing metadata and device recovery.
- [Controlled combine tests](../tests/rendering/background-acceptance.mjs) separate background and lighting intensity, check extreme radiance with zero channels and compare the mirror reflection with a half-turn camera view at five yaw settings. They also compare geometry and decal pixels with visibility toggled.
- The [composition fixture](../tests/rendering/background-composition.mjs) compares all 320 × 200 canvas pixels in Scene and Output with the same camera. It checks plain and coated spheres, legacy and unlit meshes, picking through the submitted projection, guide paths, selection outlines, checkerboard and debug views, a stationary half-transparent particle and bloom outside a luminous cube. A separate [project switch check](../tests/performance/scene-environments.mjs) alternates Default and Environment scenes with different brightness values while an asset preview shares the cube.

All 38 HDR tests, 17 environment tests and the renderer suite passed. Both camera orders reproduced all nine archived Music Room images byte for byte with Default selected. Run the checks from the editor repository. The last command requires the original study and local API. Its short timing samples are for regression checks only.

```sh
npm run test:hdr
npm run test:environments
node tests/rendering/run.mjs
node tests/performance/run-diffuse-room.mjs --compare --frames 3 --samples 1 18 257 /tmp/r254-room
```

### R2.5.5 — Visual and performance review

Repeat the [R2.4.5 protocol](rendering-r2.4.md#protocol) in both orders. Preserve the original rooms and captures. Add a wide outdoor or open fixture since the Music Room walls obscure most of the background. Include nearly empty and fully occluded views, plain and coated surfaces, camera motion, transparency and live brightness edits. Record first usable direct and environment frames in a visible editor as well as headless submission, pipeline preparation and completion. Compare 180 and 360 playback intervals per view for queue growth.

Investigate repeated GPU frame p95 above 16.67 ms, host p95 above 5 ms, callback p95 above 17 ms or more than 1% of intervals above 25 ms. R2.4.5 already reached 16.908 ms once. Report paired lighting costs and any regressions with Default. Require zero additional draws, asset lookups, filtering, bind group creation, pipeline builds or uniform writes on unchanged frames. Check one combined write at most for simultaneous intensity, yaw and visibility edits, no background sampling in Default, and unchanged resource budgets after switching projects.

#### Room review · December 19, 2026

The [180-interval run](../tests/performance/rendering-r2.5.5-room.json) added a fourth mode to the R2.4.5 comparison. The [360-interval repeat](../tests/performance/rendering-r2.5.5-repeat.json) omitted the diffuse substitution. Each used fresh Chrome 159 profiles on the 8 GiB M1 with Metal 3, a 1400 × 1050 Output canvas and the same Lebombo 2K study (18/257, lighting 0.12, yaw 45°, background brightness 1). The GET-only proxy preserved the project. The [runner](../tests/performance/run-diffuse-room.mjs) changed visibility in memory and reused the combined pipeline across the two background settings.

Forward order was direct, diffuse where applicable, combined with Default, then combined with Environment, cameras 1→2→3. Reverse order reversed both lists. Each view used 21 GPU timestamp samples separately from playback, which had 30 warmups. The headless browser logged display link warnings. Callback intervals measure browser scheduling, not physical display refresh.

All nine archived Default images matched byte for byte in both orders. With Environment selected the three WebPs still matched their combined Default counterparts. The wall behind the piano, the California map corner and the closed blinds beside the sofa all occlude the panorama. Enabling the background cannot improve the window or local reflections in these views. Keep the study on Default.

Each measured warm room frame retained 244 mesh draws and 734 buffer writes (191,604 bytes). Switching visibility built no pipeline. In the shader, Default supplies −1 in the fourth settings component. The [clear-pixel branch](../src/Renderer/shaders/deferredCombine.ts) skips the only call to the panorama sampler for that value. This is a shader control-flow check. WebGPU timestamps cannot count physical texture fetches.

Values are milliseconds for cameras **1 / 2 / 3** in fixed order. The last column subtracts the Default lighting median from the Environment median in the same trial.

| Intervals and order | Default frame p95 | Environment frame p95 | Default lighting median | Lighting difference |
| --- | --- | --- | --- | --- |
| 180 forward | 15.598 / 16.187 / 15.598 | 15.729 / 16.187 / 16.187 | 10.879 / 11.993 / 10.551 | 0.393 / -1.048 / 0.525 |
| 180 reverse | 16.450 / 15.663 / 14.549 | 16.122 / 14.352 / 15.925 | 11.141 / 11.665 / 11.403 | -1.245 / -0.655 / -0.131 |
| 360 forward | 15.925 / 16.318 / 16.056 | 16.187 / 15.598 / 14.025 | 10.420 / 10.355 / 11.141 | 1.901 / 0.196 / -2.097 |
| 360 reverse | 15.008 / 15.532 / 14.680 | 15.663 / 15.598 / 15.729 | 10.617 / 11.928 / 11.272 | 1.966 / -0.459 / 0.066 |

Compared with R2.4.5, Default lighting medians shifted by −2.556 to +2.031 ms across corresponding trials. Camera 3 was slower in three of four comparisons. Within this review, visibility changes on the same occluded scene moved medians in both directions by up to 2.097 ms. The spread makes small regressions hard to distinguish. Camera 1 still has little headroom. Its worst frame p95 was 16.450 ms with Default, down from the previous 16.908 ms outlier.

Worst host and callback p95 were 2.7 and 16.8 ms. Three of 10,800 intervals exceeded 25 ms, all in direct camera 2 (3/360 or 0.83% forward). Combined queue drains ranged from 7.3–14.3 ms at 180 intervals and 6.9–10.8 ms at 360. No accumulating backlog appeared. All four trials held 17,088,496 bytes, peaked at 34,062,320 and released everything except the 262,144-byte device table.

#### Open view and resource checks

The [scene benchmark](../tests/performance/rendering-r2.5.5-runtime.json) used a single gray cube at −4 on Z in an 800 × 450 Output view. The default black surround changed to the Lebombo door, wall light and bright window. Turning the camera by 0.8 radians brought the hallway into view. At 0.25 brightness the wall and hallway darkened while the centered cube stayed gray. The [composition test](../tests/rendering/background-composition.mjs) separately checked the transparent particle, bloom and silhouettes in Scene and Output.

| Measurement in ms | Default median / p95 | Environment median / p95 |
| --- | --- | --- |
| Open frame, 21 samples | 0.524 / 2.294 | 0.524 / 2.949 |
| Open lighting | 0.328 / 2.163 | 0.328 / 2.753 |
| Empty fullscreen lighting, 32 samples | 0.524 / 0.918 | 0.328 / 0.459 |
| Plain fullscreen lighting | 0.918 / 1.311 | 0.918 / 2.228 |
| Coated fullscreen lighting | 1.180 / 1.966 | 1.180 / 2.163 |

The fullscreen test alternated order at 1400 × 1050 with two lights. Plain and coated direct medians were 0.721 and 0.918 ms. The open frame p95 increased by 0.655 ms with no median change. The lower empty-pass median does not establish a general speedup. The visible panorama returns early for clear pixels.

- Every playback frame issued three draws. Static views and camera motion made zero environment writes. Brightness alone and brightness with intensity, rotation and visibility changes each wrote once per interval. All measured sequences had zero lookups, requests, uploads, filters, table builds, pipeline builds and bind group creation. Worst host and callback p95 were 0.3 and 16.8 ms. No interval exceeded 25 ms. Default and Environment drains were both 1.2 ms at 180 intervals, then 1.2 and 1.1 ms in the reversed 360-interval comparison.
- Across swaps and project switches, all 11 uniform buffers were destroyed. Peak and remaining bytes matched the room. The [preview](../tests/performance/rendering-r2.5.5-gpu.json) peaked at 33,800,176 bytes and released everything. The [BRDF table](../tests/performance/rendering-r2.5.5-brdf.json) took 23.6 ms on first use. The [399 reference comparisons](../tests/performance/rendering-r2.5.5-lighting.json) kept maximum HDR error below 0.007.

#### First use with the background shader

The [eight trials](../tests/performance/rendering-r2.5.5-first.json) used camera 1 in fresh browser profiles. The [experiment](../tests/performance/run-background-first-use.mjs) attached the editor's Output viewport to a visible Chrome window for four trials and ran four headless controls. It omits the surrounding editor UI. From project open, wait for meshes, draw direct, wait for queue completion and the next browser callback, then prepare the coated pipeline in the async trials only. Draw with the ready environment and check the resulting capture against the room run. Each pair below gives both observations in ms. Submission is included in draw time.

| Viewport | Strategy | Direct from open | Separate preparation | Environment submission | Environment draw through completion | Environment from open |
| --- | --- | --- | --- | --- | --- | --- |
| Headless | Lazy | 2765.5 / 2534.2 | — | 5.6 / 9.1 | 34.4 / 54.9 | 2813.6 / 2598.4 |
| Headless | Async | 2501.0 / 2996.5 | 18.2 / 10.0 | 7.5 / 2.4 | 22.4 / 13.8 | 2542.1 / 3020.6 |
| Visible | Lazy | 2783.1 / 3222.2 | — | 3.0 / 4.1 | 33.7 / 30.0 | 2817.0 / 3257.2 |
| Visible | Async | 3194.1 / 3190.7 | 17.9 / 10.9 | 8.1 / 2.8 | 29.1 / 14.7 | 3256.2 / 3223.5 |

Keep lazy creation. Visible async preparation plus drawing took 47.0 and 25.6 ms against 33.7 and 30.0 ms lazy. First draws can still miss a refresh. The previous one-second wait did not recur, so overlapping preparation with HDR loading remains a follow-up if the stall returns. Driver caches were uncontrolled. Queue completion and the subsequent animation callback are proxies for usability. Neither establishes the physical presentation time.

#### Reproduction

Use the local editor API and original study IDs for the read-only commands. The environment suite uses a temporary database. Keep captures and the source panorama outside the repository. Run timing commands separately to avoid GPU contention. The last command opens four temporary Chrome windows.

```sh
npm run test:hdr
node tests/performance/room-copy.mjs --diffuse 17 18
node tests/performance/run-room-review.mjs --frames 3 --verify 14 252 17 255
HDR_FILE=/path/to/lebombo_2k.hdr HDR_REPORT=/tmp/gpu.json BRDF_REPORT=/tmp/brdf.json \
  SCENE_HDR_REPORT=/tmp/runtime.json LIGHTING_REPORT=/tmp/lighting.json npm run test:environments
node tests/performance/run-diffuse-room.mjs --background --compare 18 257 /tmp/r255-room
node tests/performance/run-diffuse-room.mjs --background --frames 360 18 257 /tmp/r255-repeat
node tests/performance/run-background-first-use.mjs /tmp/r255-room/report.json > /tmp/first.json
```
