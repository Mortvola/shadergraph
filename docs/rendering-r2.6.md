# R2.6 — Local reflection probes

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment budgets](rendering-r2.0.md#ownership-and-proposed-memory-limits) · [Background baseline](rendering-r2.5.md#room-review--december-19-2026)

## R2.6.0 — Design and feasibility

**Decision.** Proceed with one manually refreshed, axis-aligned box probe. The Music Room needs reflections of its own indoor lights, blinds, walls and furniture. The global panorama still supplies diffuse illumination, the optional background and distant specular radiance. A local cube replaces a fraction of the global specular radiance on opaque PBR surfaces. Keep the default path unchanged for existing scenes. This milestone adds an experiment and design only.

### Authoring and lifetime

- Add a Reflection Probe component with enabled state, positive world-space full size XYZ, fade distance and nonnegative reflection intensity. Proposed defaults are enabled, 5 × 3 × 5 scene units, 0.3 units and 1. Use the node's world position as both capture origin and box center. Rotation and scale do not orient or resize the box. Parent transforms can move its center. Show the effective world bounds and an inset marking the fade region.
- Use the existing property schema, Inspector, prefab overrides, serialization and undo for settings. Make the active probe an explicit scene reference using the default camera's stable identity mechanism. Select the first added probe when unassigned. Never pick a replacement by traversal order after a deletion or broken reference. Disabled or unresolved selections fall back. Check nested prefab instances, copy and undo before enabling selection.
- Refresh is an editor command on the active probe while stopped. Allow refresh even when ready. Never save a cube or create a history entry for refresh. Reopen and device replacement require another refresh. Playback and camera navigation never initiate capture. Scene and Output share the last published resource. Isolated previews do not.
- Report unassigned, disabled, needs capture, capturing, ready, stale and failed states. On relevant scene edits mark a published cube stale and show Refresh. Retain it for inspection while the origin and scene identity still match. Immediately detach on origin, selection, scene or device change, disable or removal. Use global fallback during refresh and on failure. Keep errors visible and allow retry.
- Increment a scene capture revision on committed changes to included geometry, transforms, visibility, lights, shadows, materials, textures and global lighting including yaw. Include undo, redo and prefab propagation. Exclude camera-only changes, editor overlays, background visibility/brightness and probe size, fade or intensity. Track dependencies on edits, never by walking the scene every frame. Skip simulation and transient playback edits. Defer capture during incomplete asset loads or active edits. Discard results if revision, selection, scene, device or capture generation changes before publication.

### Capture and filtering

1. Use a dedicated offscreen target and camera uniforms. Freeze time and draw six square 90° perspective views at one point in +X, −X, +Y, −Y, +Z, −Z order. Use Y up except −Z up for +Y and +Z up for −Y. Mirror horizontal G-buffer addresses during combine, including integer loads and normalized UVs, to match [cube directions](../src/Environment/DiffuseCube.ts) without reversing geometry winding. Start with near 0.05 and far 2000. Verify pole orientation, edges and near clipping.
2. Include opaque deferred geometry, decals, direct lights, shadows and available global lighting. No local bindings, feedback, editor helpers, selection, debug displays, bloom, transparency, particles or forward unlit pass. Use global level zero scaled by lighting intensity for clear rays, independent of sky visibility, or black without a global map. A single origin cannot resolve visibility behind intervening geometry. Test placement outside solids. Evaluate emissive and legacy accuracy separately.
3. Write finite linear sRGB to one RGBA16F face at a time. Bypass Display P3 and clamp only at half-float limits. Legacy results already use display-oriented equations. Define and test their conversion to linear sRGB before including them in production. Keep normal viewport shaders unchanged. Do not disturb submitted camera state, picking, shadow ownership, canvas size or playback clocks.
4. Reuse [GGX filtering](../src/Environment/SpecularCube.ts) from level zero to levels 1–8 of the same cube. Restrict sampled views to level zero during filtering. Publish all levels together after successful completion. Prepare pipelines asynchronously outside playback. Yield between faces if needed, recheck revision and cancel obsolete jobs. Never await a queue fence in the display loop.

### Sampling contract

Use the [ray/plane reference](../tests/rendering/reflection-probe-reference.mjs) for the production GPU comparisons. Compute the receiver position relative to the center and the reflected direction in world space. For an interior point, find the first forward box exit, ignoring parallel planes. Sample along the direction from capture origin to that exit. Use camera translation for the receiver only. Preserve the parallel view vector for orthographic cameras. Apply panorama yaw only to global lookups.

Outside or exactly on the box use global specular only. Inside, divide nearest wall distance by the fade width and saturate. Cap fade width at the smallest half-extent. Zero fade gives full influence throughout the interior. Interpolate the separately scaled global and local radiance before applying the BRDF, once for the base and again for coat using their respective perceptual roughness and actual mip counts. Preserve global diffuse, occlusion, direct lighting, coat transmission and background. No local diffuse. Support a ready probe without a global map using zero global radiance and the shared BRDF table. Zero global lighting must not suppress local reflections. Missing both sources selects the original direct path.

### Resource and performance gates

| Logical allocation | Bytes |
| --- | ---: |
| Study global set including shared BRDF | 17,088,496 |
| 256² × 6 × 9 levels, RGBA16F | 4,194,288 |
| Center, fade, half-extents and intensity | 32 |
| Steady total | 21,282,816 |
| Remaining under 24 MiB | 3,883,008 |
| One reusable face G-buffer, decals and depth at 44 bytes/pixel | 2,883,584 |

Two live probes plus the global set exceed the steady limit, even during replacement. Detach and release the old probe before reserving its successor. Charge pending retirement to peak. With one retiring cube and one scratch set the estimate is 28,360,688 bytes before additional buffers and shadows. Use the [device ledger](../src/Environment/EnvironmentMemory.ts) for actual reservations, scratch, any extra shadow allocations and retirement. Serialize preparation with global jobs. Defer with a diagnostic if capacity is insufficient. Never evict an owned map. Verify the 64 MiB peak independently of steady bytes and report driver overhead separately where available.

The combine layout uses four G-buffer inputs, six shadow maps, three global textures and one local cube, 14 of the measured 16 sampled textures per fragment stage. Extend group 2 only for probe consumers, reuse its sampler and add a 32-byte uniform. Cache groups and pipelines per compatible layout and device. Require no extra draws, uploads, allocations, lookups or pipeline builds on unchanged frames. Coalesce box and intensity edits into one write. With no probe, require identical captures and no additional GPU resources or per-pixel probe work.

Target warm six-face completion within 33 ms and filtering within 10 ms on the study machine. These are manual refresh targets. Keep input responsive and investigate first use over 100 ms or host work over 5 ms in a display frame. For steady playback reuse the R2.5.5 gates of 16.67 ms GPU frame p95, 5 ms host p95, 17 ms callback p95 and at most 1% of intervals over 25 ms. Compare both orders, 180 and 360 intervals and final drains, all three room views and an open fixture. Measure first use separately from steady costs.

### Experiment and findings

The [runner](../tests/performance/run-reflection-probe.mjs) uses the GET-only study proxy and verifies the archived input digest. The [experiment](../tests/performance/reflection-probe.mjs) modifies only the isolated Vite build. Run from the editor root with the original local study API available.

```sh
npm run test:hdr
node tests/performance/run-reflection-probe.mjs > /tmp/probe.json
```

Chrome 159 on Metal 3 captured the Music Room at (0, 1.25, 0), half-extents (2.6, 1.5, 3.2), fade 0.3 and gain 1. The study uses Default background and global intensity 0.12. The prototype reused an isolated renderer's viewport and shadows, redirected deferred combine into each face, skipped subsequent passes, and filtered the cube with the existing GGX pipeline. Readbacks of all six source and 1×1 faces were nonempty and finite in the measured maximum channel. Peak radiance reached 1.354. The cube retained highlights above display white.

| Run | First submit / complete / filter, ms | Warm median submit / complete / filter, ms | Warm p95 complete / filter, ms |
| --- | --- | --- | --- |
| [Initial](../tests/performance/rendering-r2.6.0.json) | 28.4 / 1139.8 / 18.2 | 8.15 / 16.15 / 4.15 | 20.0 / 6.6 |
| [Repeat](../tests/performance/rendering-r2.6.0-repeat.json) | 41.6 / 87.6 / 9.9 | 8.8 / 18.3 / 5.5 | 21.4 / 6.8 |

The report's firstMs array uses the same order as the table. Each run timed six warm refreshes. Completion includes submission and the queue fence. Filter timing includes encoding and a separate fence. The first delay recurred after submission. These wall times cannot isolate shader compilation from other queued work. Test asynchronous pipeline preparation before capture and schedule faces separately if submission stalls the editor.

At 1400 × 1050, Reference Photo ran global, local, local, global with 21 GPU samples each. Paired local minus global deferred lighting medians were +0.524 and +0.590 ms initially, then +1.246 and −0.852 ms. One global frame p95 reached 16.974 ms and one local reached 17.170 ms. The other six stayed under target. Budget headroom remains uncertain. The repeat added canvas comparisons and first-draw timings. Both local draws changed 624,354 of 1,470,000 pixels and disabling the probe restored every pixel. Visual accuracy still needs review against the photographs.

The prototype assumes a positive global intensity, fixed bounds and a closed room. It leaves legacy equations unchanged and uses the ordinary Default clear value. Its resident figure is calculated. It does not enforce production resource accounting, validate all face seams or measure interactive playback. Keep those checks in the following milestones.

### Delivery and acceptance

- **R2.6.1** — Component, Inspector, scene selection, persistence, prefab and history tests. Existing scenes open without saves.
- **R2.6.2** — Offscreen linear capture. Check axes, poles, edges, HDR values, legacy treatment, open sky, shadows, first use, cancellation and isolation.
- **R2.6.3** — GGX filtering, shared scheduling, memory accounting, disposal and device loss. Verify every mip and failure path.
- **R2.6.4** — Box projection, fade, base and coat, local-only lighting and global fallback. Compare GPU results to the reference including parallel rays and boundary points.
- **R2.6.5** — Scene-only bounds, manual refresh, diagnostics, invalidation and retry. Verify no automatic refresh on edit or playback.
- **R2.6.6** — Integration tests across Scene, Output, previews, undo, project switches, recovery, unchanged frames and archived controls.
- **R2.6.7** — Review a separate room copy. Compare highlight placement and motion on piano, table and leather, roughness, grazing angles, leaks and fallback. Repeat the performance gates before considering automatic updates or multiple probes.

## R2.6.1 — Component authoring and scene selection

Implemented December 19, 2026 in the editor and game-server. Run the server migration `1732487084685_scene_active_probe` before using the updated API. Existing scenes start with a null selection and revision zero. Opening a scene does not create a probe or enqueue a save.

### Inspector

Select an editable 3D object and choose **Add Component → Reflection Probe**. Each object can have one probe. The first direct addition to an unassigned scene also selects that placement in the same transaction and undo step. Adding a second probe leaves the current selection intact. Use **Make Active Probe** on another placement or **Clear Active Probe** to leave the scene unassigned. Prefab placement alone never changes the selection. Return from prefab isolation to choose the scene's active placement.

| Field | Default | Meaning |
| --- | --- | --- |
| Enabled | On | Turning this off retains the saved selection and marks it inactive. |
| Size X, Y, Z | 5, 3, 5 | Full dimensions along the world axes, each at least 0.000001 scene units. |
| Fade Distance | 0.3 | Interior distance from the nearest wall. Zero requests a hard edge. |
| Intensity | 1 | Nonnegative multiplier for local specular radiance. |

The numeric ceiling is 1e20. Each axis is a separate authored property so a placement can override one dimension and inherit the others. The normal blue label menu provides Apply and Revert. The properties have no animation, script or per-frame observers. This milestone saves configuration only. Visible bounds, refresh controls and rendered reflections come later.

### Persistence and checks

- The server stores component fields with ordinary component data. The scene owns `activeProbe` and `activeProbeRevision`. The active probe and default camera have separate revision checks and history tokens. Structural history identifies changes by scene and selection type. Older camera history retains its meaning.
- A selected placement is identified by prefab boundaries and stable node ID. Removing its component directly clears the selection in the same undo step. Deleting its subtree clears it without choosing another probe. Undo restores the specific placement. A missing or incompatible target can be cleared from the Scene panel.
- Run `npm run test:scene-history` and `npm run test:inspector-saved` with the sibling game-server checkout. Tests cover invalid values, stale edits, selection history, nested placement overrides, camera independence, deletion, reparenting and reload. The browser test also checks focused override labels, Apply and Revert. Run `npm run test:environments` to check baseline digest handling. Only an untouched null probe selection at revision zero is excluded from pre-probe comparison inputs.

## R2.6.2 — Offscreen linear HDR capture

Implemented December 19, 2026. The renderer exposes `captureProbeFaces(build, origin, isCurrent)` for stopped scenes. It returns a 256² RGBA16F cube after submitting six faces. Only level zero contains captured radiance. R2.6.3 owns filtering, scheduling and publication. Local shading and manual Refresh follow in R2.6.4 and R2.6.5. Opening the editor or playing a scene never requests a capture.

- [Capture](../src/Renderer/ProbeCapture.ts) uses a dedicated camera, frozen shader time, separate frame buffers and one reusable set of offscreen attachments. Each face uses a 90° lens with clips at 0.05 and 2000. The pole cameras use −Z up at +Y and +Z up at −Y. The original feasibility prototype had both poles rotated 180°. An asymmetric cube readback exposed the error.
- Opaque geometry and decals share the viewport's lighting and shadow calculations. Capture leaves point and spot ownership unchanged. It skips the floor helper, forward passes, particles, outlines, debug displays and bloom. Clear rays sample the global map at level zero with lighting gain and yaw, or return opaque black. Background controls have no effect.
- [Combine](../src/Renderer/shaders/deferredCombine.ts) takes linear PBR lighting before display conversion. For legacy materials it treats the lit result as encoded Display P3, extends the inverse transfer above white and converts the primaries to linear sRGB. This approximates the existing display appearance. It cannot recover physical emission from a legacy shader. Output RGB is limited to the nonnegative half-float range.
- The caller reserves `probeBytes` in the device ledger and supplies a predicate for scene revision, selection and generation. The renderer also checks the signal, device, view generation, playback, environment and shadow resources between submissions. The caller releases the build on any failure or cancellation and retires temporary resources with `finish()` after successful preparation. The renderer yields between faces and uses asynchronous combine pipelines cached per device and lighting variant.

### Capture checks

Run `node tests/rendering/run.mjs` for [GPU readback](../tests/rendering/probe-capture.mjs) and [viewport isolation](../tests/rendering/background-composition.mjs). These cover all faces and edges, HDR limits, clear rays, yaw, legacy conversion, direct shadows, decals, near clipping, excluded particles and glow, cancellation, retirement, camera guides, picking and Output pixel equality.

The Music Room runner now exercises production capture. Only timing instrumentation, filtering and the experimental local shading comparison remain in the test harness. Run `node tests/performance/run-reflection-probe.mjs` with the local study API. The room, camera and global lighting match the feasibility study. Chrome 159 on Metal 3 produced the following results in milliseconds for six warm refreshes per run.

| Run | First completion | Warm median | Warm p95 | Filter median | Filter p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Initial](../tests/performance/rendering-r2.6.2.json) | 1078.3 | 19.7 | 25.1 | 8.1 | 9.5 |
| [Repeat with timing breakdown](../tests/performance/rendering-r2.6.2-repeat.json) | 74.2 | 22.5 | 33.9 | 8.65 | 10.5 |

First use remains open. The initial run spent 1074.8 ms before the final submission, including asynchronous waits. The repeat spent 18.4 ms preparing the combine pipeline and 13.9 ms encoding the first face. Warm face encoding took 1.7 ms median and 3.5 ms p95 across 36 faces. The repeat narrowly exceeded both warm completion targets at p95. These short runs cannot identify the cause of the initial delay. Keep preparation asynchronous and measure cold preparation, first geometry submission and input responsiveness again when integrating Refresh.

`node tests/performance/run-diffuse-room.mjs --compare --frames 3 --samples 1 18 257 /tmp/probe-room` matched all nine archived image hashes and unchanged-frame upload counts in both orders.

## R2.6.3 — Roughness filtering and GPU lifetime

Implemented December 19, 2026. `Renderer.refreshProbe(position, isCurrent)` starts a manual job. The renderer snapshots the origin and checks the caller's scene revision and selection predicate through publication. The caller can cancel pending work or release the published binding with `clearProbe()`. The editor will connect selection, edit tracking and the Refresh command in R2.6.5.

- [ProbeResources](../src/Environment/ProbeResources.ts) owns one job per renderer. It detaches the previous binding, releases its reservation and queues the replacement with global environment jobs on the same device. Pending retirement counts toward peak usage until each GPU cleanup callback has run. Under pressure the memory ledger waits for those callbacks before allocating the capture attachments and frame buffers. A budget failure rejects the request and leaves other owners intact.
- [ProbeCapture](../src/Renderer/ProbeCapture.ts) runs the existing GGX filter on the six captured faces. The sampled view exposes only level zero. Eight disjoint storage views receive levels 1 through 8. Only the preparation job waits for queue completion. A final generation check protects publication.
- A ready binding supplies the captured origin, filtered cube, full specular view, shared BRDF table and 32-byte box uniform. R2.6.4 will initialize and update the box when sampling. No probe is bound in the ordinary display path yet.
- A new refresh, scene environment replacement, canvas teardown or device loss clears the binding and cancels unfinished work. Failed jobs propagate their error and release their resources. Recovery requires another explicit request. No scene data or history changes.

### Filtering checks

Run `npm run test:hdr` for shared scheduling, capacity failures, cancellation, late completion, retry, retirement and device replacement. Run `node tests/rendering/run.mjs` for every texel of every face and mip with black and constant HDR inputs, BRDF sharing, origin snapshots and replacement. The [Music Room runner](../tests/performance/run-reflection-probe.mjs) now uses production refresh and reads all 54 face levels. It inserts an extra fence between capture and filtering for measurement. The box projection shader remains experimental.

Run `node tests/performance/run-reflection-probe.mjs` with the local study API. Both Chrome 159 runs on Metal 3 measured 21,282,816 resident bytes and a device ledger peak of 34,062,320 bytes including global preparation. Both fit the 24 MiB steady and 64 MiB peak limits. The ledger excludes driver overhead. Times below are milliseconds with six warm refreshes per run.

| Run | First capture / filter | Warm capture median / p95 | Warm filter median / p95 | Warm face host p95 |
| --- | --- | --- | --- | ---: |
| [Timer between faces](../tests/performance/rendering-r2.6.3.json) | 91.5 / 10.1 | 32.2 / 48.2 | 12.1 / 14.4 | 4.5 |
| [Browser scheduler yield](../tests/performance/rendering-r2.6.3-repeat.json) | 59.8 / 11.6 | 20.35 / 22.5 | 7.1 / 10.3 | 1.9 |

Use the browser scheduler to yield between faces where available, with a timer fallback. Run-to-run variation also affected GPU costs, so this comparison cannot isolate the scheduling effect. The repeat met the warm capture target. Filtering still exceeded 10 ms at p95, and first-face host time reached 10 ms. Recheck those costs and the earlier cold-start delay during Refresh integration.

## R2.6.4 — Box projection, influence and fallback

Implemented December 19, 2026. Scene and Output now sample the same ready probe on opaque PBR surfaces. `Renderer.refreshProbe(origin, isCurrent, settings)` accepts decoded component settings and defaults to the schema values. Call `updateProbeSettings(settings)` for influence changes. The renderer can display a manually prepared capture. The Inspector command, scene revision tracking and box guides follow in R2.6.5.

- The [lighting shader](../src/Renderer/shaders/functions/environmentLighting.ts) transforms the receiver as a point and the reflection as a direction. For receivers strictly inside the box, it finds the first wall by comparing the reciprocal exit times. A parallel ray contributes zero along that axis. The cube lookup points from the capture center to the exit.
- The nearest wall sets the blend weight. Fade is capped at the smallest half-extent. Zero fade gives full influence inside and none on the boundary. Global panorama yaw affects only global lookups. Global and local intensities scale their radiance independently before interpolation. Base and coat each use their own roughness and each cube's actual level count.
- Global diffuse, AO, direct lighting, shadows and the background retain their existing roles. Without a panorama the local variant uses the shared BRDF table and zero distant radiance. Zero global intensity still permits local reflections. With no enabled probe the renderer uses the original global or direct path. Capture, camera previews, checkerboards and shadow diagnostics skip local sampling.
- [ProbeLighting](../src/Renderer/RenderPasses/ProbeLighting.ts) prepares two pipelines asynchronously during refresh and caches them per device. The combined variant uses 14 sampled textures. Scene bindings stay with the capture. Settings edits pack center, fade, half-extents and intensity into two vec4s and coalesce into one 32-byte write before the next enabled draw. Steady frames reuse the group and uniform.

### Sampling checks

Run `npm run test:hdr`, `node tests/rendering/run.mjs` and `npm run test:environments`. The [linear GPU checks](../tests/rendering/probe-lighting.mjs) compare translated, rotated, off-axis and orthographic receivers against the independent ray/plane reference. They also exercise exact boundaries, parallel rays, fade limits, missing and dark global maps, distinct mip counts, coat transmission and coalesced edits. The viewport checks exercise a shared capture across Scene and Output, resizing without recapture, background preservation and release.

The [Music Room report](../tests/performance/rendering-r2.6.4.json) uses production shading and injects timing instrumentation only. Run `node tests/performance/run-reflection-probe.mjs` with the local study API. On Chrome 159 and Metal 3 both local trials changed 610,926 of 1,470,000 Reference Photo pixels. Returning to global lighting restored every pixel. Median deferred lighting times in global, local, local, global order were 11.796, 11.665, 10.879 and 10.027 ms. These short runs establish a visible, reversible change. R2.6.7 still needs to assess visual accuracy and sustained frame costs.

First capture took 57.9 ms. The following preparation stage took 1,069 ms including asynchronous creation of the two sampling pipelines. The timing hook reports that entire stage as filter time. Warm capture and preparation medians were 19.15 and 8.55 ms, with p95 values of 29.8 and 12.3 ms. First-use latency and the 10 ms warm filtering target remain open. Refresh should show progress and remain cancellable throughout pipeline preparation.

With no active probe, the three archived Music Room cameras matched all nine reference image hashes and unchanged-frame upload counts in both orders using the R2.6.2 comparison command.

## R2.6.5 — Bounds, refresh and stale indicators

Implemented December 19, 2026. Select a Reflection Probe in Scene view to see its world-aligned box. The solid outline marks the outer boundary. The dashed inset shows where full influence starts, capped at the smallest half-extent. A zero fade hides the inset. The guides ignore pointer input and stay out of Output and captures.

With playback and animation preview stopped, choose **Refresh** in the active probe's Inspector or the Scene panel. The editor waits for edits and asset loads to finish before enabling Refresh. During capture and pipeline preparation the panel shows progress and **Cancel capture**. Scene and Output use global fallback until publication. A failure shows the error and **Retry capture**. Refresh creates no save or undo entry. Reopening a scene requires a new capture.

[SceneProbeRuntime](../src/Scene/SceneProbeRuntime.ts) watches authored inputs while a probe is active. It compares snapshots on edit notifications, outside the frame loop. Geometry, visibility, contributing transforms, lights, shadows, materials, texture orientation and global lighting can change **Ready** to **Stale**. Undo, redo and propagated edits use the same observations. A stale cube stays visible until manual refresh. Moving the origin, changing active placement, disabling or removing the probe, switching scenes or replacing the device releases it and invalidates outstanding work.

Camera navigation, background display controls and playback never request capture. Size, fade and intensity update sampling on the existing cube. The first refresh may take longer while the device prepares pipelines, as measured in R2.6.4.

Run `npm run test:inspector-saved` for bounds alongside camera guides, cancellation, failed capture and retry, history isolation, stale retention, movement and selection changes. Run `npm run test:scene-history` for scene and prefab editing coverage.

## R2.6.6 — Integration and regression tests

Implemented December 19, 2026. The new checks run in the existing WebGPU and environment suites.

- `node tests/rendering/run.mjs` compares [viewport pixels and GPU calls](../tests/rendering/background-composition.mjs) before and after publishing one probe. Scene and Output show local reflections. The camera preview, checkerboard and diagnostic views retain their control pixels. Three unchanged frames per warmed view have matching draw, compute dispatch, upload, resource creation and pipeline creation counts with and without the probe. These counts measure WebGPU calls. They do not measure shader execution time.
- `npm run test:environments` exercises [two temporary projects](../tests/rendering/probe-lifecycle.mjs) with and without an HDR environment. Refresh leaves history and database writes unchanged. Preview, playback and pause block refresh. Background edits preserve the capture. Lighting yaw, undo and redo mark it stale. Removing a probe releases the cube and undo restores the selection. A project switch during refresh cannot publish into the reopened scene.
- The same test destroys the GPU device with a published capture. It checks immediate release, recreates the renderer and waits for the global environment to recover. Manual refresh then produces new GPU resources. After project release only the shared BRDF table remains in the environment memory ledger.
- `npm run test:hdr`, `npm run test:scene-history` and `npm run test:inspector-saved` cover the numerical references, persistence, prefab behavior and editor workflow.

### Archived controls

Run `node tests/performance/run-diffuse-room.mjs --compare --frames 3 --samples 1 18 257 /tmp/r266-room` against the original read-only Music Room study. Chrome 159.0.8154.108 matched the archived input digest and all nine image hashes in forward and reverse order across three cameras with lighting off, diffuse only and combined global lighting. Each unchanged frame matched the archived 734 writes and 191,604 bytes, including 185,440 instance bytes.

The archived scene has no active probe. R2.6.7 will evaluate reflection placement, motion and sustained frame cost on a separate room copy.

## R2.6.7 — Music Room visual and performance review

### Reproduction

The [runner](../tests/performance/run-reflection-probe.mjs) loads isolated browser copies of the independent HDR study (project 18, scene 257) through the GET-only proxy. It checks the archived R2.5.5 input digest before accepting results. Run these commands separately with the original local study API and an idle GPU. Keep generated captures outside the repository.

```sh
node tests/performance/run-reflection-probe.mjs /tmp/r267-full
node tests/performance/run-reflection-probe.mjs /tmp/r267-full --finishes
```

The first command produces [report.json](../tests/performance/rendering-r2.6.7.json) and WebPs. The second runs a separate material experiment. Omitting the output directory runs the earlier single-camera study.

### Placement and motion

The photographer confirmed that IMG_6756, IMG_6757, IMG_6762 and IMG_6763 were taken at night. No light entered through the window. The blinds can reflect indoor light. IMG_6761 is the daylight comparison. The source of the broad tabletop highlight remains unverified. The benchmark uses a generic HDR panorama.

The [room comparison](../tests/performance/probe-review.mjs) uses the saved Lebombo 2K environment at intensity 0.12 and yaw 45°. Compare `global-N.webp`, `local-N.webp` and `oversized-N.webp` for each camera N. The left and right captures translate the camera by ±0.18 along world X, holding its rotation and the capture fixed. Compare features relative to the furniture as the framing changes.

| Setting | Fitted | Earlier study |
| --- | --- | --- |
| Center | (0, 1.222, 0.99) | (0, 1.25, 0) |
| Full size | 4.17 × 2.444 × 5.4 | 5.2 × 3 × 6.4 |
| Fade | 0.15 | 0.3 |
| Intensity | 1 | 1 |

The fitted box uses the inner wall faces, floor and ceiling. The earlier box extends past the piano wall and stops short of the entry. Changing the center requires a new capture. These comparisons vary the origin, size and fade together.

| View | Observation |
| --- | --- |
| 1 · IMG_6756 | The lower piano panel picks up a broad, soft band just above the bench. The edge of the coffee table stays bright, but the wood lacks the continuous sheen in the photograph. |
| 2 · IMG_6757 | Local lighting reduces the blue grazing highlight at the right end of the keyboard and lid. The warmer edge fits the room better. The piano still needs a stronger directional highlight. |
| 3 · IMG_6763 | The fitted probe lifts the far side of the tabletop. The brightest patch stays near the papers as the camera shifts. The photograph has a broader streak toward the book. The high contrast on the sofa in the photograph is missing. |

The open fixture disables Architecture and Entrance hall in the browser copy, shows the panorama and captures again. The test checks that the shell stays disabled through playback. An early run changed only runtime visibility, which playback reset. The reversed image comparison caught this and that run was discarded. This is a stress case for clear rays and distant lighting. The bright outdoor background at gain 1 is unsuitable for the photographed room.

### Timing protocol

The four fresh headless Chrome 159 runs on the 8 GiB M1 with Metal 3 use 1400 × 1050 Output. Forward visits cameras 1, 2, 3 with global then local sampling for each. Reverse visits 3, 2, 1 with local then global sampling. The open fixture runs last in each order. Global controls disable influence on the same resident cube. This isolates sampling cost. R2.6.6 covers a scene without any probe.

Each view has 21 separate GPU timestamp samples and 30 playback warmup frames before measuring 180 or 360 callback intervals. Playback overlaps submissions until the final queue drain. Headless Chrome logged display-link warnings, so callback intervals describe browser scheduling. Capture timings include a study-only queue fence between the six faces and filtering. Submission time is part of capture. The filter stage includes the wait for pipelines and the shared BRDF table. The first refresh uses a fresh browser profile, which can still benefit from driver caches.

### Playback results

All three global images matched the archived combined-lighting hashes in every run. Both lighting modes reproduced their respective images across both orders and lengths, including the open fixture. Each cell below gives global / local GPU frame p95 in milliseconds.

| Intervals and order | Piano | Map | Entry | Open |
| --- | --- | --- | --- | --- |
| 180 forward | 16.908 / 16.646 | 16.908 / 16.712 | 16.515 / 15.663 | 8.323 / 9.568 |
| 180 reverse | 16.581 / 15.335 | 15.794 / 16.515 | 16.056 / 16.056 | 8.913 / 9.241 |
| 360 forward | 16.187 / 16.646 | 16.318 / 16.908 | 14.811 / 15.598 | 9.830 / 8.782 |
| 360 reverse | 16.187 / 16.908 | 14.156 / 14.746 | 14.746 / 15.991 | 9.568 / 8.716 |

Three of twelve local room results and two global controls exceeded 16.67 ms. Camera 2 repeated the local overrun in forward order but stayed below target in reverse. Median deferred lighting differences ranged from −2.031 to +3.211 ms. For camera 1 the difference went from −1.901 ms in both short runs to +1.704 ms in both longer runs. The room has limited GPU headroom. The data do not establish a consistent incremental cost.

Worst host and callback p95 were 2.7 and 16.8 ms. One of 8,640 intervals exceeded 25 ms, in local camera 3 during the 180 reverse run (0.56% of that sequence). Local room drains ranged from 7.6 to 10.9 ms at 180 and 8.1 to 13.3 ms at 360. No sustained queue growth was evident. All four runs held 21,282,816 bytes, peaked at 34,062,320 bytes and returned to 17,088,496 bytes on probe release. These are ledger measurements excluding driver overhead.

### Manual refresh results

Times are milliseconds. First total adds capture through completion and preparation through publication. The wait column is included in that total. Warm columns give median / p95 over six refreshes per browser, so the reported p95 is the slowest observation.

| Run | First total | First pipeline and table wait | Warm capture | Warm filter stage |
| --- | ---: | ---: | ---: | ---: |
| 180 forward | 83.4 | 14.3 | 20.80 / 29.7 | 8.75 / 12.0 |
| 180 reverse | 95.2 | 16.1 | 20.45 / 27.8 | 8.45 / 9.8 |
| 360 forward | 76.7 | 13.3 | 19.10 / 21.7 | 7.80 / 10.6 |
| 360 reverse | 78.1 | 14.6 | 20.30 / 22.0 | 7.30 / 8.0 |

The 33 ms warm capture target held throughout. Filtering exceeded 10 ms in two runs. Warm per-face host p95 stayed at or below 2.4 ms. The first face took 7.6–16.3 ms on the host, above the 5 ms investigation threshold. The earlier one-second preparation delay did not recur here. Keep cancellation available and profile first-face setup and cold pipeline preparation separately before introducing automatic updates.

### Material experiment and decision

Open `probe-review.html` in the output directory after both commands. Drag the divider or use either button for a full-frame comparison. The [material test](../tests/performance/probe-finishes.mjs) and [image hashes](../tests/performance/rendering-r2.6.7-finishes.json) are separate from the timed study.

The saved bench seat and leather use the legacy Lit shader. They appear in the capture but cannot receive local PBR reflections. Only the pillows use the PBR fabric finish on the sofa. In the browser copy, six materials reuse their existing textures with the study's interior PBR shader, gain 4 and metallic 0. The bench uses roughness 0.28 and the leather 0.42. These diagnostic values change base shading too. Compare global and local within each material variant to isolate reflection changes.

- The PBR bench loses a cool cast when the probe is enabled. A band moves across the arm and upper cushions as the camera shifts, but the leather looks flatter and paler than IMG_6763. The existing surfaces lack the creases that break up highlights in the photograph.
- Setting the six roughness controls and 18 wood coat roughness controls to 0.10 makes narrow strips visible along the seat seams and table rim. At 0.65 the bench and table lose most of this contrast. Neither extreme produces the broad tabletop highlight in IMG_6762 and IMG_6763.
- The fitted and oversized boxes give similar broad highlights. The fitted box is a better starting point because it follows the walls. No abrupt box boundary was apparent in the three views. A single capture cannot account for the book, papers or bench blocking different rays from each receiver. The bright band across the bench is particularly conspicuous with smooth finishes. Disabling influence restores the archived distant lighting.

**Recommendation.** Keep one manually refreshed probe and the existing saved study. Check indoor light placement and brightness against the nighttime views. Keep window illumination off and tune the leather's base color, normals and roughness on a separate copy before adding probes. Reserve R2.7 for a targeted comparison of visibility near furniture, screen edges and the hall mirror. The review is complete with open performance and visual issues.

## R2.6.8 — Interior lighting audit

The [audit plan and measurement record](rendering-r2.6.8.md) supersede the flat-ceiling assumption for future work. Preserve the R2.6.7 room and its fitted box as historical controls. The [nighttime review](rendering-r2.6.8.md#r2684--findings-and-priorities) uses the corrected geometry in project 19. Keep probe updates manual and retain the saved global fallback for comparison.
