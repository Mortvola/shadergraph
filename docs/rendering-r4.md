# R4 — Camera rendering

December 21, 2026 · [Rendering plan](rendering-system.md#r4--camera-rendering) · [Camera system](camera-system.md) · [Room baseline](rendering-r3.md#r37--room-review)

## R4.0 — Camera processing contract

**Decision.** Give each Camera an opt-in scene-linear HDR path. Keep the current appearance for existing and newly created cameras by default. A camera controls how its image is presented. Lights, materials, shadows, environment radiance and reflection probes remain shared scene inputs. HDR here describes intermediate scene values. The first delivery target remains standard-range Display P3.

R4.0 defines the design, measurements and rollout. The fields and shader changes below start in R4.1. This milestone makes no project or renderer changes.

### Why the final pass alone is insufficient

The [renderer](../src/Renderer/Renderer.ts) uses [rgba16float targets](../src/Renderer/RenderSettings.ts) and a Display P3 canvas. The current screen image already contains display-encoded values before bloom.

| Stage | Current behavior | Required for the opt-in path |
| --- | --- | --- |
| [Deferred lighting](../src/Renderer/shaders/deferredCombine.ts) | [displayP3](../src/Renderer/shaders/functions/pbr.ts) converts PBR lighting to P3, clamps to 0–1 and applies the transfer function. | Keep direct, environment and probe contributions in linear sRGB, including values above one. Retain the 100 lx per incident unit reference exactly once in lighting. |
| [Environment background](../src/Renderer/shaders/functions/environmentLighting.ts) | Sky pixels also call displayP3. | Use linear radiance with the existing background intensity and yaw. Keep lighting intensity independent. Include visible solid backgrounds in the same camera transform. |
| Legacy Lit | Shading produces display-referred P3 values. Probe capture already has an inverse conversion. | Preserve the legacy equation, then decode its result once using the extended transfer and inverse primary conversion in legacyRadiance. This approximation cannot recover detail already lost in a material. |
| Decals and G-buffer | Material inputs and packed data share attachments. | Preserve material interpretation, masks, IDs, normals, depth and coat payload bits. Resolve decal color in the receiving material's input space. Never apply a screen transfer to the G-buffer. |
| [Forward rendering](../src/Renderer/Pipelines/PipelineManager.ts) | Unlit and transparent draws blend into the screen and can supply bloom. | Convert legacy display RGB at shader output before blending. Keep explicitly linear outputs linear. Cover particles, emission and bloom contributors. Preserve alpha, coverage and blend factors. |
| [Final composite](../src/Renderer/shaders/bloom.ts) | Samples the screen, optionally adds blurred bloom and writes opaque RGB. | Sum linear screen and linear bloom, then apply camera processing here even when bloom is absent. Keep the selection outline after presentation. |

For example, neutral inputs 1 and 4 both become white under the current conversion. At −2 stops the linear path must deliver 0.25 and 1 before display encoding. Multiplying the old screen image cannot recover that distinction. A neutral camera on the linear path can also change transparent blends and bloom. Preserve the existing path explicitly for compatibility.

### Processing order

1. Select the effective view and its camera settings before encoding the frame. Use distinct Legacy, scene-linear and probe shader variants where output semantics differ. Cache variants by rendering requirements. Keep scalar settings out of pipeline keys.
2. Assemble scene color in linear sRGB with D65 white. Decode color textures according to their existing interpretation. Never decode linear data maps twice. Document each forward shader output and test mixed materials before exposing the switch. Preserve signed gamut excursions where representable. Sanitize nonfinite values and bound half-float stores to ±65,504. Check additive overflows again before blur and presentation.
3. Add bloom in scene space. Apply exposure with a scalar gain of `2 ** exposureEV` in manual mode. Positive values brighten. Zero means unity. This is relative compensation, independent of field of view, aperture and the R3 light calibration.
4. Apply white balance in linear space. Derive a chromatic adaptation matrix from the selected illuminant and tint to D65. Require an exact identity at the neutral defaults. A 3000 K setting should neutralize a matching warm gray reference. Never change the light itself.
5. Apply the selected tone curve in linear working space, convert to linear Display P3, constrain to the display gamut and apply the existing piecewise transfer once. With tone mapping off, skip the curve and clip only at display conversion. Keep output alpha opaque. Compare neutral ramps, saturated colors, highlight hue and shadow detail before choosing a filmic curve in R4.3.
6. Keep overlays and diagnostics in display space. Scene-only range circles, cascade colors, checkerboards and standalone asset previews retain their own paths. Verify outline colors, picking and preview isolation.

Probe capture remains scene-linear and independent of camera processing. Keep its existing orientation, legacy conversion, range safeguards and sky lighting intensity. Never feed camera-adjusted pixels back into reflections, environment preprocessing or light calibration.

### Camera properties and ownership

Use the shared [Camera schema](../src/Properties/Components.ts), [CameraRuntime](../src/Renderer/CameraRuntime.ts) and [RenderView](../src/Renderer/RenderView.ts). Proposed field names and initial validation limits follow. Add each field with the milestone that implements it.

| Milestone | Camera field | Default | Meaning |
| --- | --- | --- | --- |
| R4.1 | `colorPipeline` | Legacy | Legacy or Linear HDR. Independent of each light's mode and each material's shading model. |
| R4.2 | `exposureEV` | 0 | Finite −16 to +16 stops. Manual gain or compensation for automatic exposure. |
| R4.3 | `toneMapping` | None | None or a named, tested highlight compression curve. |
| R4.4 | `whiteBalanceK` | 6500 | Finite 2000–12000 K, calibrated to D65 at the default. |
| R4.4 | `tint` | 0 | Finite −100 to +100. Positive moves the image toward magenta, negative toward green. |
| R4.5 | `exposureMode` | Manual | Manual or Automatic. Define metering limits and adaptation times with the R4.5 measurements. |

- **Output** uses the resolved camera placement, including runtime camera changes. Camera preview and piloting use the viewed camera. Keep existing differences in scene content such as probe availability. Free Scene navigation and standalone material, shader and environment previews retain independent settings. Clearing a camera or entering a fallback must never reuse the previous camera's gain.
- **Persistence** follows existing property defaults, sparse prefab overrides, blue labels, apply/revert, grouped undo and redo. Missing fields produce defaults without a migration or write. Reject invalid explicit values through normal validation. Switching pipelines preserves inactive values and tracks. Reopening the scene restores each camera's choices.
- **Runtime** resolves inherited settings outside the draw loop. Cache gain and matrix per effective settings revision. Upload changed values once per view, with independent resources for concurrent views. A camera edit must leave pose, projection, shadow validity, probe freshness, materials and scene history alone during Play. Stop restores authored state. No per-object property lookups, notifications or allocations for camera processing.
- **Animation** uses the existing binding model for numeric fields. Reserve discrete choices for stepped channels. Coordinate recording with [C7](camera-system.md#c7--animate-and-record-cameras). Keep live script writes separate from persistence, undo and authored overrides.
- **Automatic exposure** meters pre-exposure scene luminance on the GPU, excluding editor overlays. Bound the gain, handle black frames and use elapsed time for adaptation. Keep history per view and camera placement. Define deterministic initialization on cuts, seek, stop and device recovery. Hold adaptation when paused. Never serialize a metered value or read pixels back to the CPU each frame.

### Verification and budgets

Use the [R3.7 measurements](../tests/performance/rendering-r3.7.json) and [reproduction procedure](rendering-r3.md#reproduce-r37). Run `node tests/performance/lighting-review-results.mjs` to validate the archived control without a database. Collect fresh paired measurements on the same device for each change.

| Check | Acceptance |
| --- | --- |
| Calibration | Compare GPU readbacks with an independent CPU reference at black, 0.0031308, 0.18, 1, 4 and 16, plus RGB primaries. Test ±2 stops, neutral balance, both bloom paths, alpha at 0.5 and additive overlap. Target linear error ≤ max(0.0001, 0.2% of reference magnitude) and displayed error ≤ one 8-bit code per channel. Require finite output at extreme settings. |
| Compatibility | On the reference setup match all nine R3.7 Legacy pipeline center hashes across saved, physical and prepared-probe lighting. Compare old prefab and clip loads, Scene and asset previews, camera switches, undo, apply/revert and Play/Stop. No automatic saves. Verify identical probe texels and shadow owners when switching exposure. |
| Visual review | Repeat piano, map and entrance views with fixed settings before trying automatic exposure. Record pre-display ranges and clipped channels. The physical entrance control clipped at least one channel in all 12,350 mirror-wall sample pixels. Recover visible gradation there while retaining blind slats, sheet music, shaded cabinet and carpet detail. Use IMG_6756, IMG_6757 and IMG_6763 as visual references. Keep the hall and window dark. Leave indirect illumination to R6. |
| Playback | At 1400 × 1050 run both camera orders with 21 GPU samples, 30 warmups and 180 and 360 overlapping intervals. Target GPU frame p95 ≤ 16.67 ms, host p95 ≤ 5 ms, callback p95 ≤ 17 ms, ≤ 1% over 25 ms and no sustained queue growth. Investigate any new miss or repeated paired GPU increase over 0.50 ms. Separate first use and prepared probe costs. R3.7 reached 15.99 ms GPU p95. |
| Work and memory | Preserve the Legacy room's 251 batches, 253 draws and 755 writes totaling 198,964 bytes. Manual processing should reuse the final composite with no extra full-screen pass, persistent image or unchanged-frame upload. Repeat the 15 cm table move against five layers and 1,166 draws. Retain 16 MiB local shadow depth and 24 MiB resident / 64 MiB peak environment budgets. Measure automatic metering separately, including resize, release and device recovery. |

### Implementation sequence

- [x] **R4.0 — Camera processing contract.** Establish ownership, compatibility, color order, reference images and budgets.
- [x] **R4.1 — [Linear HDR pipeline](#r41--linear-hdr-pipeline).** Preserve scene-linear color through deferred, background, forward, transparency and bloom paths.
- [ ] **R4.2 — Manual exposure.** Add relative stops, live controls and calibration tests.
- [ ] **R4.3 — Tone mapping.** Compare highlight compression curves and ship a named opt-in choice.
- [ ] **R4.4 — White balance.** Add temperature, tint and neutral reference tests.
- [ ] **R4.5 — Automatic exposure.** Measure GPU metering and adaptation across motion and camera cuts.
- [ ] **R4.6 — Room review.** Repeat the visual, compatibility, performance and lifetime checks.
- [ ] **R4.7 — Optional effects assessment.** Evaluate depth of field and grading independently after exposure is repeatable.

## R4.1 — Linear HDR pipeline

### Using the camera

Select a scene camera and change **Camera → Color Pipeline** from **Legacy** to **Linear HDR**. View it through camera preview or make it the default and select Output. The free Scene view retains its own appearance. Switch back to Legacy to compare. Missing values and new cameras use Legacy. The companion server's `app/services/Cameras.ts` accepts both values on cameras and prefab overrides. Deploy that validator with the editor. No database migration is needed.

A useful comparison is a half-transparent black surface over a white background. Legacy blends the display values to about 128 on an 8-bit scale. Linear HDR blends the light to 0.5 and then encodes it to about 188. Opaque PBR can look almost identical. Bright sky and lighting values now reach the final composite, where values above display white still clip. R4.2 and R4.3 will add the controls for recovering that detail. This milestone does not enable HDR monitor output.

### Implementation

- The [camera property](../src/Renderer/Properties/CameraProps.ts) uses the existing schema, Inspector, sparse overrides and live reset paths. [CameraRuntime](../src/Renderer/CameraRuntime.ts) supplies the pipeline on every view preparation, including stationary switches. Pose-only operations such as aligning the editor camera do not copy it.
- [RenderView](../src/Renderer/RenderView.ts) packs the choice with camera XYZ in the existing 16-byte binding. A change touches one uniform without invalidating matrices or lighting. A uniform branch in shared material and deferred shaders avoids duplicating every material, probe and coat pipeline. Only the [final composite](../src/Renderer/RenderPasses/BloomPass.ts) specializes on the camera setting and bloom presence. These variants are cached on demand.
- [Deferred lighting](../src/Renderer/shaders/deferredCombine.ts) retains the PBR sum and visible sky in linear sRGB. Legacy Lit uses the same inverse Display P3 conversion as probe capture. The existing material inputs, decal mixing, normal and coat encodings, light units and probe capture remain unchanged.
- Existing unlit Shader Graph outputs, particles, lines and trajectories carry display-referred RGB. The [forward conversion](../src/Renderer/shaders/functions/color.ts) decodes that RGB before alpha or additive blending and bloom extraction. Alpha and blend factors stay unchanged. The graph has no separate declaration for scene-linear unlit outputs. A custom graph that already computes linear radiance may need a future explicit output convention.
- The [composite shader](../src/Renderer/shaders/bloom.ts) adds bloom before converting to Display P3. Finite half-float bounds preserve signed primary conversions. The screen, blur scratch and bloom attachments are reused. No new render pass or persistent texture is required.

### Reproduce

Run the existing camera, scene-history, HDR and WebGPU tests. The environment integration suite now exercises the production linear path directly, replacing its test-only shader rewrite.

```sh
npm run test:scene-history
npm run test:inspector
npm run test:hdr
npm run test:environments
node tests/rendering/run.mjs
node tests/performance/camera-color-results.mjs
```

For fresh measurements use the local R3.7 project and API described in the [room review](rendering-r3.md#reproduce-r37). The benchmark applies camera settings in an isolated browser and checks project fingerprints. The physical and linear trial groups run the same three lighting conditions with Legacy and Linear HDR cameras respectively.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r41-review --camera
node tests/performance/run-night-edits.mjs /tmp/r41-review --shadows
node tests/performance/run-night-edits.mjs /tmp/r41-review --linear
node tests/performance/camera-color-results.mjs /tmp/r41-review
```

### R4.1 results

The [paired measurements](../tests/performance/rendering-r4.1.json) cover the three R3.7 cameras, saved and physical lighting, and physical lighting with a prepared probe. Each combination ran for 180 and 360 intervals in both orders at 1400 × 1050. Chrome 159 used the same Metal adapter for both pipelines.

| Camera pipeline | GPU frame p95 | Host p95 | Callback p95 | Intervals over 25 ms | Final drain |
| --- | ---: | ---: | ---: | ---: | ---: |
| Legacy | 12.85–15.99 ms | 1.7–4.6 ms | 16.7–16.8 ms | 1 of 9,720 | 6.5–13.4 ms |
| Linear HDR | 12.26–15.86 ms | 1.9–3.1 ms | 16.7–16.8 ms | 0 of 9,720 | 7.2–14.2 ms |

All 72 cases met budget. The one long interval occurred in the saved piano view. All nine Legacy images matched R3.7 in every trial. Each Linear HDR view repeated its own image hash across runs. Both modes retained 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes per steady frame. No static local shadow layer rebuilt. Environment residency matched the control.

The largest paired Linear HDR increase was 2.56 ms in the physical piano view. It fell to −0.13 ms in the reverse run. The saved piano view exceeded the 0.50 ms investigation threshold in both 360-frame runs. Legacy also exceeded earlier R3.7 timings in both 180-frame map runs without the probe and both 360-frame physical entrance runs without the probe.

**Timing investigation.** The archive's `investigation` records 21 samples per variant interleaved within a session, then repeated with the starting order reversed. For each camera with saved and physical lighting, compare the production Legacy path against the same deferred shader with both `cameraFrame.linearHDR != 0.0` checks compiled to false. Each image matched its control. The saved piano view was 1.18 and 1.11 ms slower at GPU frame p95. Neither the map nor the entrance repeated a penalty above 0.50 ms in both orders. The two entries marked `linear` alternate the actual camera modes for the saved piano view. Linear HDR changed p95 by −1.25 and +1.11 ms, so its longer-run difference was sensitive to order.

Keep the shared shader for now. The complete frame met budget in both modes, and the saved piano Legacy timings were below the R3.7 archive in three of four runs. The controlled comparison still indicates a potential cost. Before adding more deferred processing, compare a specialized Legacy pipeline on a second device and measure first-use compilation and pipeline retention. Keep manual exposure in the final composite.

**Moving table.** Both pipelines matched all 16 full redraw controls and the R3.7 five-layer, 1,166-draw update. Stationary and moving GPU p95 were 15.14 and 15.01 ms for Legacy, 13.70 and 15.73 ms for Linear HDR. Neither motion trial had a callback interval over 25 ms. The read-only checks confirmed unchanged fingerprints for all seven room projects.
