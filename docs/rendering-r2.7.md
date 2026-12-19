# R2.7 — Optional reflections

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Nighttime review](rendering-r2.6.8.md#r2684--findings-and-priorities)

## R2.7.0 — Architecture and feasibility

**Decision.** Prototype a single flat mirror first. Evaluate screen-space reflections (SSR) separately on polished opaque surfaces. The mirror needs a second viewpoint because the reflected door can be outside the main camera. SSR can recover nearby visible details on the tabletop, but the entrance fixture can leave the screen. Preserve the manually refreshed probe and global environment as fallback sources.

Run both experiments in isolated browser builds using the read-only [editor proxy](../tests/performance/editor-reads.mjs). Keep project 19, scene 258 as the measured night control with HDR intensity zero, three shadowed lights and no saved probe. Keep project 18, scene 257 as the positive-HDR control. Use temporary overrides. Defer scene schema, Inspector, component and scripting decisions to R2.7.6. R2.7.0 establishes the experiment and computes bounds from archived data. GPU timings for the new techniques remain unmeasured.

### Renderer contract

- [Renderer](../src/Renderer/Renderer.ts) runs opaque geometry, shadows, decals and deferred lighting before unlit, transparency, bloom and overlays. Preserve that ordering, main depth, picking IDs and camera state. Exclude editor helpers, particles, transparent and forward-only surfaces from reflected content in the first experiments. Disable both experiments in probe capture, isolated previews and nested views.
- [RenderSettings](../src/Renderer/RenderSettings.ts) uses RGBA32F positions and RGBA16F color. The [combine shader](../src/Renderer/shaders/deferredCombine.ts) stores view position in XYZ and uses W for ID. Read integer texels and classify coated, ordinary PBR, legacy and clear samples with the existing decoder. The depth attachment currently only supports rendering. Trace against view-space positions. The normal target becomes bloom scratch later in the frame.
- A half-float screen texture can already contain display-transformed values. Generate finite linear sRGB radiance before Display P3 conversion. Reuse the [probe capture](../src/Renderer/ProbeCapture.ts) legacy conversion where appropriate. Keep values above one through reflection evaluation. Apply the main display conversion once. Check linear values with numeric readback as well as final images.
- With either option off, retain the original pipelines, bindings, pass count, draw count and uploads. Allocate nothing for disabled features. No per-frame scene searches, shader compilation, CPU readback, queue fences or property resolution. Cache pipelines and per-view targets. Update only dirty camera, plane, viewport and sampling data. Keep Scene and Output resources distinct if views differ.
- Track ownership by device, scene and view generation. Reject stale completions on resize, scene switch or device loss. Retire replaced targets after submitted work completes and count them until release. On unsupported limits, allocation failure, invalid geometry or unfinished preparation use the original rendering path. Never display a previous camera's capture. Test rapid toggles, resize, cancellation, disposal and device replacement.

### Resource and frame budgets

Run `node tests/performance/reflection-feasibility.mjs` from the repository root. This offline check projects the measured mirror and reads the [four playback trials](../tests/performance/rendering-r2.6.8.4.json) and [moving-table trial](../tests/performance/rendering-r2.6.8.4-edits.json). The estimates assume 1400 × 1050 and the existing [24 MiB steady and 64 MiB peak limits](../src/Environment/EnvironmentMemory.ts). Charge optional targets against those limits for the evaluation.

| Allocation | Calculation | Bytes | Remaining steady bytes with global and probe |
| --- | --- | ---: | ---: |
| Archived global and probe | 17,088,496 + 4,194,320 | 21,282,816 | 3,883,008 |
| Planar targets | 192 × 240 × (44 scratch + 8 radiance) | 2,396,160 | 1,486,848 |
| SSR source | 700 × 525 × 8 | 2,940,000 | 943,008 |

Planar scratch includes three 8-byte albedo, normal and decal targets, 16-byte position and a logical 4-byte depth estimate. The SSR estimate uses a single level. Allow for uniforms, padding, auxiliary buffers, other consumers and pending retirement before allocating. The archived peak of 34,062,320 bytes leaves room for two generations of either estimate. Combined steady textures with the probe exceed the limit by 1,453,152 bytes. Run one experiment at a time. Cap sizes, release inactive resources or skip the effect before displacing an owned environment. Report driver overhead separately where available.

The combine layout declares four scene textures, six shadow textures including four point slots, three global textures and one probe texture. One additional sampled source would bring the worst case to 15. Validate actual device limits, attachment bytes, bind groups, samplers and shader variants before enabling a path. A separate mirror surface pass can use its own layout.

| Workload | Worst archived GPU frame p95 | Margin to 16.67 ms |
| --- | ---: | ---: |
| Saved night | 15.663 ms | 1.007 ms |
| Local probe | 15.466 ms | 1.204 ms |
| Moving table | 16.056 ms | 0.614 ms |

Use **+0.50 ms paired GPU frame p95** as the initial investigation threshold per technique. This leaves 0.114 ms in the tightest archived case. Margins from prior trials cannot guarantee a future frame time. Repeat noisy results in both orders. Require total GPU p95 ≤ 16.67 ms, host p95 ≤ 5 ms, callback p95 ≤ 17 ms and at most 1% of intervals over 25 ms, with no sustained queue growth. Report first use separately and investigate preparation over 100 ms. A small mirror still requires geometry submission. Record the actual tradeoff if it exceeds the threshold.

## R2.7.1 — Planar reflection prototype

1. Build one opaque rectangular mirror in a labeled fixture with asymmetric text, colored axes, a foreground occluder, a moving object outside the main view and an object behind the mirror. Derive the plane from the front face and its inverse-transpose world normal. Reject singular transforms and back-facing or edge-on views. Clip the projected polygon before dividing by W. Skip capture for an empty viewport intersection.
2. For unit normal n and plane n·x + d = 0, reflect a point as x − 2n(n·x + d) and a direction as v − 2n(n·v). Use a dedicated [RenderView](../src/Renderer/RenderView.ts) and frame buffers. Preserve the source lens and crop projection to the visible mirror rectangle. Map the projected crop into the target without stretching it. Handle the handedness reversal once in winding or the projected basis. The cube capture's horizontal flip is specific to cube faces.
3. Clip the reflected view to the room side of the mirror. Test an oblique near plane with WebGPU depth 0…1 and a small measured bias. Reject geometry behind the plane even when it would otherwise write nearer depth. Skip the insert itself. Disallow recursive captures. Reuse valid main-view point and spot shadows without transferring ownership. Check directional coverage separately, and flag unsupported shadow cases.
4. Render the reflected opaque scene and decals into private targets. Capture linear lighting with the global environment. Use the reflected view for view-dependent shading and background orientation. Composite only the visible mirror face with projective coordinates and a depth-equal, depth-read-only pass after deferred lighting and before forward passes. Preserve the frame, occluders and original ID. Keep the original face available for fallback.
5. Verify double reflection restores the pose, points on the plane stay fixed, labeled features land within one output pixel of analytic projection, and off-screen objects appear in the mirror. Check perspective and orthographic lenses, negative and nonuniform scale, camera crossing, near clipping, partial visibility and an invisible mirror. Confirm no second simulation tick, duplicate shadow refresh or main camera change.

### Prototype results

Completed December 19, 2026. Run `npm run test:planar` with WebGPU Chrome. Append `-- /tmp/r271` to write the control, mirror, moved, partial and orthographic PNGs. The [fixture](../tests/rendering/planar.mjs) builds its own scene in memory. [Vite hooks](../tests/rendering/planar-build.mjs) run only in this test build. The editor and both room projects are unchanged.

The [view calculation](../tests/rendering/planar-view.mjs) clips the front polygon against all six WebGPU planes, reflects the camera and reverses its local X axis to retain ordinary winding. The composite reverses the horizontal crop coordinate once. The test capture omits the cube shader's additional flip. A 1 mm oblique clip bias rejects points 0.5 mm in front of the surface and retains points 2 mm in front. Moving the magenta wall out from behind the mirror left the tested interior pixels identical.

The [pass](../tests/rendering/planar-pass.mjs) replays opaque mesh and decal batches against private targets, then shades them after the main point and spot shadows are ready. It samples linear radiance only on the front face at equal depth. The test checked the following at 480 × 360.

- The off-camera R7 reads backwards. The colored axes and moving green marker follow the reflected projection. Marker centroid errors were 0.683 px head-on and with reversed X scale, 0.965 px after moving the marker, 0.799 px with a clipped mirror and 0.200 px with the orthographic lens.
- The capture measured 2.0 in the blue channel of the +Z sky before display conversion. All capture values were finite. The frame, foreground samples and center picking ID matched the control.
- Playback advanced once per frame. Point and spot shadow owners and refresh counts matched the control. The main camera pose stayed fixed. Disabled, off-screen, behind-camera and near-clipped inserts skipped capture. Switching views invalidated the capture. Disposal restored the control pixel for pixel.
- At 192 × 240 the head-on error was 1.054 px. The wide fixture uses 256 × 224 (2,981,888 logical texture bytes) to meet the one-pixel requirement. The narrower room mirror still needs its own resolution comparison.

**Limits.** One Output view, one dedicated opaque cube batch and a fixed shadow pool. Directional shadows fall back to the original insert because main-view cascades do not guarantee reflected coverage. The fixture exercises the decal pass with an empty list. Projected decals, device loss, allocation pressure and performance remain unverified. The isolated shader variant reserves the cube capture path for the mirror, so do not refresh probes in this build.

## R2.7.2 — Entrance mirror evaluation

Use the front of project 19's **Entry mirror → Reflection from IMG 6761** insert. The study object ID is 224055, material 503. Override only that placement, leaving the frame and shared material intact. Its front is 0.657 × 0.821 m at world (1.0272, 1.641, 3.0767), facing −Z. Resolve the transform from the live hierarchy and verify the expected face. IDs and dimensions belong to this fixture only.

The saved piano and map cameras reject the entire face. Require zero mirror passes for both. The entrance camera projects a bounding rectangle of about 175 × 222 pixels and a polygon of about 31,039 pixels (2.11% of the frame before occlusion). Start at 192 × 240 and compare 96 × 120. Check the full mirror from a closer inspection pose. Use IMG_6763 for framing and IMG_6762 for highlight detail. Compare the fixed image and live reflection during the seven-position camera sweep. Require correct parallax, moving door and switch registration, no wall leakage, no double flip and stable frame edges.

### Entrance results

Completed December 19, 2026. **Carry 192 × 240 into the paired performance review.** At the entrance camera this size resolves the door moulding and three switches more clearly than 96 × 120. The thin casing bead still breaks into dots at some angles. The closer view projects a 576 × 719 rectangle, large enough to show stair steps along the ceiling and soft sheet music even at the larger setting. Evaluate filtering or a larger target for close shots if the budget permits.

With the editor API on localhost port 3000, run `npm run test:entrance -- /tmp/r272`. The [runner](../tests/rendering/run-entrance.mjs) uses the GET-only proxy and compares room fingerprints before and after the run. The [study](../tests/rendering/entrance.mjs) changes only the displayed face in an isolated Output renderer. It retains the saved lens, zero HDR intensity, original material and frame. Readback and PNG encoding are for visual verification only. R2.7.5 measures the cost separately.

Open `comparison.png`. Rows show the fixed photograph, 192 × 240 and 96 × 120. Columns show camera X offsets of −18 cm, zero and +18 cm. Full frames use the row name (`fixed`, `192`, `96`) and a suffix from `_-3` to `_3` in 6 cm steps. The `_near` frames look straight at the mirror from 1.1767 m away.

- The saved entrance footprint matched the estimate of 175 × 222 and 31,039 square pixels. The composite changed 30,133 pixels. All changes stayed inside the projected face across all 16 comparisons. The piano and map views each recorded zero captures at both sizes. Disposing the override restored the original entrance PNG exactly.
- The fixed image holds the same framing within the mirror. In the live sweep the door moves left relative to the frame as the blinds enter on the right. The door, casing and plate appear in the order seen in IMG_6763. The modeled switch plate sits nearer the lower edge, and the modeled door occupies more of the mirror. The casing and switch highlights look warmer and brighter than in IMG_6762. The top rail loses detail in the existing lighting in both modes.
- The test reads the private position texture, transforms samples back to the room and projects their reflection independently across the measured plane. No sampled surface came from behind the plane. Maximum reprojection error was below 0.016 output pixels. This checks coordinate mapping, separate from the sampling quality of the final image.
- The nearest visible casing and plate samples were within 1.76 output pixels of their respective projected landmarks at 192 × 240 and 2.59 pixels at 96 × 120. The [measurements](../tests/performance/rendering-r2.7.2.json) include sample counts and the intersection of each landmark ray with the insert in world metres.

## R2.7.3 — Screen-space reflection prototype

Generate a current-frame half-resolution linear source after shadows and decals, before the main combine. Explicitly map its pixels to full-resolution G-buffer coordinates. Start with direct and diffuse lighting, excluding recursive reflections. Reuse existing light and shadow data. Write validity in alpha. Finish the source pass before sampling it. Never sample the active attachment or reuse the previous displayed frame.

Start with smooth opaque PBR receivers. Reflect the view ray about the decoded view normal, using a constant view direction for orthographic cameras. Bias away from the receiver, clip to the frustum and advance in projected screen space with perspective-correct depth. Try 24 steps, four refinement steps and a 6 m cap. Sweep thickness on thin legs and wall discontinuities. Reject self-hits, clear samples, back faces, invalid depth and off-screen rays. Provide test-only hit, confidence, distance and step-count views. Check first-hit order with labeled geometry and finite HDR values above one.

### Screen-space results

Completed December 19, 2026. Run `npm run test:ssr` in a WebGPU-capable Chrome environment. Use `npm run test:ssr -- /tmp/r273` to save lossless frames and `report.json`. The [fixture](../tests/rendering/ssr.mjs) uses an in-memory scene and a single Output renderer. It needs no editor server or saved project.

The [test passes](../tests/rendering/ssr-pass.mjs) run at the deferred combine after geometry, shadows and decals. The first pass reuses the current G-buffer, light and shadow bindings. It writes linear direct lighting and diffuse environment light to RGBA16F, omitting both environment specular lobes. Alpha distinguishes empty pixels from valid dark surfaces. Source pixel (x, y) reads full-resolution pixel (2x + 1, 2y + 1), clamped at odd edges. The 481 × 361 test uses 241 × 181 texels. At 1400 × 1050 the source would occupy 2,940,000 logical bytes. Only the test reads data back.

The [trace](../tests/rendering/ssr-shaders.mjs) starts 5 mm above opaque PBR surfaces with base roughness ≤ 0.2. It clips against the six WebGPU frustum planes and 6 m range, advances up to 24 times in screen space and bisects candidate intervals four times. It interpolates depth divided by W and reciprocal W separately. The debug pass replaces the usual display combine. Compare `control.png` with `hit.png` for incoming color, `confidence.png` for remaining depth tolerance, `distance.png` for distance divided by 6 m and `steps.png` for coarse steps divided by 24.

- The center ray hit green A at 1.6 m with both lenses. Removing A exposed red B, then removing B cleared the reflection. The test also checked an off-axis orthographic ray, self-intersection, a back face, a screen exit and targets at 5.6 and 6.4 m.
- Numeric readback measured 1.878 green on A and 1.876 red on B. A directional shadow reduced A to valid black while B stayed lit. With direct light disabled the diffuse cube produced 1.920 green. Disabling diffuse left valid black even with specular radiance 16. The original control image returned byte for byte after disposal.

The thickness sweep counts green hits along a 31-pixel row across a 60 mm leg. A separate wall starts just beyond the intended intersection, so a center hit there is a false positive.

| Depth tolerance | Leg hits | False wall hit |
| ---: | ---: | :--- |
| 5 mm | 1 | No |
| 15 mm | 2 | No |
| 30 mm | 3 | No |
| 60 mm | 5 | Yes |
| 120 mm | 5 | Yes |

**Use 30 mm provisionally.** Thin features can still fall between samples, and the source contains only visible surfaces. The diagnostics establish hit order and source validity. Material blending and fallback remain in R2.7.4. Room quality, device lifecycle and frame costs still need evaluation.

## R2.7.4 — Roughness, edge fading and fallback

Blend incoming specular radiance by confidence **before** the [environment BRDF](../src/Renderer/shaders/functions/environmentLighting.ts). Use the existing box-corrected local/global mix as the miss value. Without either source, a miss adds zero indirect specular and preserves direct lighting. Provide the BRDF lookup for valid hits even without a global map. Apply base and clear-coat weighting once per lobe. Leave diffuse, AO, direct light and legacy receivers unchanged.

Start fading confidence over the last 16 screen pixels, near the distance and thickness limits, and across roughness 0.2–0.5 per lobe. Tune against actual captures. Skip tracing when both lobes have faded out. Check screen exits, newly revealed surfaces, thin occluders, camera cuts, coat-only highlights, missing maps and zero environment intensity. Require exact fallback at zero confidence and no visible jumps, doubled highlights or stale pixels. Defer history buffers and depth pyramids until evidence justifies their cost.

## R2.7.5 — Matched comparisons

Repeat the [nighttime review protocol](rendering-r2.6.8.md#reproduce-the-review). Keep exposure, materials and the three corrected lenses fixed. Compare each option off/on in both orders with 21 GPU samples per view, 30 warmups and 180 and 360 overlapping playback intervals. Repeat with the moving table. Include the seven camera offsets, a fast cut, open geometry and a mirror leaving the screen. For SSR compare global alone, local fallback and no environment. Inspect the tabletop, piano, bench and leather. Check that the off-screen fixture fades to the available fallback.

Report pass times, host and GPU median/p95, callback tails, drains, draws, batches, uploads, target bytes, first use, resize and release. Check unchanged off-path pixels and counters, restore original poses and compare all five project fingerprints. Store reports in Git and keep images outside it.

## R2.7.6 — Integration decision

Decide independently for each technique. Recommend opt-in integration only when a repeatable visual gain survives motion, fallback and lifetime checks within budget. If a useful feature misses a gate, record the failing view, measured cost and a narrower experiment. Defer features without a clear gain. Record the recommendation before R2.8. Any production adoption needs a separate plan for authoring, persistence, runtime control, diagnostics and migration.
