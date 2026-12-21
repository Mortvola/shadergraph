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
| R4.3 | `toneMapping` | None | None or Reinhard Shoulder. |
| R4.4 | `whiteBalanceK` | 6500 | Finite 2000–12000 K, calibrated to D65 at the default. |
| R4.4 | `tint` | 0 | Finite −100 to +100. Positive moves the image toward magenta, negative toward green. |
| R4.5 | `exposureMode` | Manual | Manual or Automatic. Meter from −6 to +6 EV before compensation. |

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
- [x] **R4.2 — [Manual exposure](#r42--manual-exposure).** Added relative stops, live controls, animation and calibration tests.
- [x] **R4.3 — [Tone mapping](#r43--tone-mapping).** Compared highlight curves and added Reinhard Shoulder.
- [x] **R4.4 — [White balance](#r44--white-balance).** Added animated temperature and tint with a neutral bypass and calibrated reference patches.
- [x] **R4.5 — [Automatic exposure](#r45--automatic-exposure).** Added metering, temporal adaptation, compensation and cut handling.
- [x] **R4.6 — [Room review](#r46--room-review).** Completed the visual, compatibility, performance and lifetime checks. Timing targets remain open.
- [x] **R4.7 — [Optional effects assessment](#r47--optional-effects-assessment).** Defer depth of field to close-up work and revisit grading after the lighting review.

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

## R4.2 — Manual exposure

### Using exposure

Choose **Camera → Color Pipeline → Linear HDR** and adjust **Exposure (EV)** in the camera preview or Output view. Zero preserves the R4.1 image. A value of +1 doubles linear brightness. A value of −2 reduces it to a quarter. Fractional stops are supported from −16 to +16. In the entrance view, try −2 to inspect the bright wall beside the mirror, then check the carpet and cabinet. Exposure scales the whole frame. R4.3 will address highlight compression.

Each camera stores its own setting. The Scene navigation camera stays independent. Switching to Legacy hides exposure and suspends its effect while preserving the value and clip keys. Camera alignment and lens edits leave exposure alone. Existing data defaults to zero without migration. Deploy the matching camera and clip validators in the companion server together with the editor.

### Runtime and animation

- The shared [Camera schema](../src/Properties/Components.ts) validates authored settings and supplies the standard Inspector field, prefab overrides, apply/revert and history behavior. The [exposure channel](../src/Properties/Animation.ts) uses the same limits. Key values interpolate in stops. A transition from −2 to +2 EV reaches unity gain halfway through a linear segment.
- A live write such as `node.cameraRuntime.exposureEV = -1` affects that placement during playback. An active animation supplies a temporary value over the live setting. Releasing the track reveals the live value, and Stop restores the authored value. Runtime changes do not save, create overrides or add undo entries.
- [CameraRuntime](../src/Renderer/CameraRuntime.ts) recomputes the float32 gain only when the effective EV changes. [RenderView](../src/Renderer/RenderView.ts) packs that gain in the existing camera position binding. Zero remains the Legacy flag. All valid HDR gains are positive, including at −16 EV. A stationary change invalidates only that binding.
- The Linear HDR [final composite](../src/Renderer/RenderPasses/BloomPass.ts) reuses the frame bind group. Exposure follows linear bloom addition and precedes clipping and transfer encoding. No EV value enters a pipeline cache key. No extra render pass, texture or buffer is needed. Legacy keeps its two original texture groups. Lighting, reflection capture and shadow maps are independent of exposure.

### Calibration

The [WebGPU tests](../tests/rendering/background-composition.mjs) compare Display P3 readbacks against an independent CPU reference. At −2 EV the neutral 1 and 4 patches become 0.25 and 1 before encoding, approximately 137 and 255 in eight-bit output. The tests also cover +2, a fractional negative stop, both limits, the unsaturated bloom halo, camera preview, Legacy isolation and probe capture.

**Zero-EV compatibility.** On Metal, multiplying by the gain before the linear primary conversion changed two archived entrance images at zero EV. Even an explicit unity check reproduced this difference. A scalar gain commutes with the linear matrix, so [the shader](../src/Renderer/shaders/functions/color.ts) applies it to linear P3 before clipping. Preserve the neutral control when introducing tone mapping. A nonlinear curve cannot be reordered the same way.

### Reproduce R4.2

Use the R4.1 test commands above plus `node --test tests/animation-components.test.mjs` and `npm run test:properties`. Validate the [archived results](../tests/performance/rendering-r4.2.json) with `node tests/performance/exposure-results.mjs`. To collect fresh measurements with the local R3.7 project, run the following commands from the editor repository.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r42-review --exposure
node tests/performance/run-night-edits.mjs /tmp/r42-review --linear
node tests/performance/exposure-results.mjs /tmp/r42-review
```

The playback fixture checks Legacy and 0 EV against the R4.1 image hashes, counts the writes for a change to −2 EV, and times steady playback at −2 EV. The motion fixture reads the trial group to use the same exposure.

### R4.2 results

On Metal at 1400 × 1050, all nine Legacy and all nine neutral Linear HDR center images matched R4.1 in both orders and both run lengths. All nine changed at −2 EV and stayed consistent through playback. The persisted room project fingerprints were unchanged.

- **Playback at −2 EV.** All 36 cases met the targets. GPU frame p95 ranged from 13.30 to 16.32 ms, host p95 from 1.5 to 2.7 ms and callback p95 from 16.7 to 16.8 ms. One of 9,720 intervals exceeded 25 ms. Final queue drains took 6.6–13.4 ms.
- **Work.** A stationary exposure edit added one 16-byte upload and kept the probe binding and local shadow maps intact. Unchanged frames retained 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes. Resident environment bytes matched R4.1. The 15 cm table move required five layers and 1,166 draws. All 16 shadow comparisons matched the control.
- **Timing investigation.** Two views exceeded the 0.50 ms increase threshold twice against archived R4.1 measurements. The archive's `investigation` alternates 21 samples each of −2 EV and a shader with the gain fixed at unity in the same browser session, then reverses the starting order. Both variants use the same bindings. GPU frame p95 differences were −1.38 and −0.85 ms for the physical map view and −0.26 and +0.07 ms for the piano with a prepared probe. The increases did not repeat in this comparison. These measurements cover steady rendering and exclude first-use compilation and probe generation.

**Environment test follow-up.** One separate asset-swap run peaked at 38,305,760 bytes against the exact 34,062,320-byte expectation. The difference equals a 256-pixel radiance cube plus its diffuse map, consistent with deferred release while the GPU queue drains. Only the shared BRDF table remained after release. All 19 environment tests passed on an unchanged rerun. Check completion timing if this recurs. The exact assertion and 64 MiB budget remain unchanged.

## R4.3 — Tone mapping

### Using tone mapping

Select a Camera and choose **Color Pipeline → Linear HDR**. Start with **Exposure (EV) → 0**. In Output or camera preview, switch **Tone Mapping** between **None** and **Reinhard Shoulder**. Compare the bright wall beside the mirror with the shaded piano and carpet. Adjust exposure to place the midtones. The curve acts on highlights after exposure, so high positive EV settings can push most of the picture into the compressed range.

**None** preserves the R4.2 conversion. Missing settings default to None. Legacy ignores and hides the choice while retaining it. The camera field follows prefab inheritance, overrides and history. A live write to `node.cameraRuntime.toneMapping` lasts until the runtime resets. The discrete choice has no animation track. Exposure remains animatable. Deploy the corresponding Camera validator in the companion server with the editor.

### Curve selection

The following neutral inputs show the 8-bit code after display encoding at 0 EV.

| Linear gray | None | Reinhard | Reinhard Shoulder |
| ---: | ---: | ---: | ---: |
| 0.0031308 | 10 | 10 | 10 |
| 0.18 | 118 | 109 | 118 |
| 0.5 | 188 | 156 | 188 |
| 1 | 255 | 188 | 225 |
| 2 | 255 | 213 | 240 |
| 4 | 255 | 231 | 248 |
| 16 | 255 | 248 | 253 |

Ordinary Reinhard maps a peak of `x` to `x / (1 + x)`. It offers more highlight separation but darkens midtones. The selected curve leaves peaks up to 0.5 alone. Above 0.5 it applies Reinhard to the excess scaled to the remaining half of the range. This gives `1 − 0.25 / x`, with matching value and slope at 0.5. It approaches white gradually. Very bright values can still round to the same 8-bit code.

The [shader](../src/Renderer/shaders/bloom.ts) uses the largest linear RGB channel as the peak. It scales all three channels together to preserve hue before gamut conversion. For example, a warm highlight of (4, 1, 0.25) becomes (0.9375, 0.234375, 0.058594). Applying the same shoulder independently to each channel would give (0.9375, 0.75, 0.25), shifting the hue. A saturated peak can compress less intense channels in the same pixel, and bright colors stay saturated as they approach the display limit.

The [final composite](../src/Renderer/RenderPasses/BloomPass.ts) adds bloom, bounds nonfinite values, applies exposure, maps the result in linear sRGB, then converts to Display P3 and encodes once. None keeps the R4.2 order for compatibility. The pass caches a plain and a bloom pipeline per mode on demand. Switching modes does not change the camera uniform, add a pass or allocate a render target. First use can compile a new shader. Reflection captures remain scene-linear.

### Reproduce R4.3

Run the [R4.1 checks](#reproduce) plus `npm run test:properties`. The [WebGPU fixture](../tests/rendering/background-composition.mjs) compares neutral, primary and warm patches to an independent reference with a one-code tolerance, including fractional values around the join, the maximum half-float value and +16 EV. It also verifies preview, Scene, bloom and probe isolation.

Validate the [archive](../tests/performance/rendering-r4.3.json) with `node tests/performance/exposure-results.mjs --tone`. For a fresh measurement with the R3.7 local projects, use the following commands.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r43-review --tone
node tests/performance/run-night-edits.mjs /tmp/r43-review --linear
node tests/performance/exposure-results.mjs /tmp/r43-review --tone
```

### R4.3 results

At 1400 × 1050 on Metal, all nine Legacy images and all nine Linear HDR images at both 0 and −2 EV matched the archived controls with tone mapping disabled. Enabling Reinhard Shoulder at 0 EV changed all nine views. The images remained stable through playback. The seven room project fingerprints were unchanged.

- **Playback.** All 36 cases met the targets. GPU frame p95 ranged from 12.98 to 16.65 ms, host p95 from 1.5 to 3.8 ms and callback p95 from 16.7 to 16.8 ms. No interval exceeded 25 ms across 9,720 intervals. Queue drains ranged from 6.8 to 15.1 ms. The slowest GPU measurement leaves little margin at 60 Hz.
- **Work.** Switching the curve at fixed exposure retained 253 draws and 755 buffer writes totaling 198,964 bytes. The probe binding, environment memory and local shadow maps were unchanged. All 16 shadow comparisons matched. Moving the table 15 cm updated five layers with 1,166 draws. Stationary and moving GPU frame p95 were 15.07 and 15.40 ms.

**Timing investigation.** Five views exceeded the archived R4.1 neutral GPU frame p95 by more than 0.50 ms at least twice. These were the saved map and entrance, physical entrance, and piano and entrance with a prepared probe. The archive's `investigation` alternates None and Reinhard Shoulder at 0 EV with 21 samples per mode and repeats in reverse order. Probe cases ran in a separate browser session. The differences ranged from −0.065 to +0.131 ms for the whole frame and 0 to +0.131 ms for the final composite. The larger differences did not repeat in the direct comparisons.

### Room comparison at 0 EV

The archive's `patches` section compares the three Output cameras with the 1,800 lm, 3000 K physical fixture, no window or hall light and no local probe. For the comparison only, a test shader replaced the shoulder with ordinary peak Reinhard, dividing the RGB vector by one plus its maximum channel. Each number below is the mean of the three eight-bit channels in the [R3.7 inspection regions](../tests/performance/lighting-review.mjs) and the [calibration carpet patch](../tests/performance/lighting-calibration.mjs), read from the sRGB copy before WebP compression.

| Region | None | Reinhard | Reinhard Shoulder |
| --- | ---: | ---: | ---: |
| Piano cabinet | 78.19 | 72.29 | 78.19 |
| Sheet music | 137.77 | 115.32 | 137.53 |
| Carpet | 71.78 | 67.64 | 71.78 |
| Blinds | 110.73 | 99.68 | 110.73 |
| Mirror wall | 200.51 | 115.01 | 119.74 |

With None, every one of the 12,350 mirror-wall pixels had at least one channel at 255. Both curves eliminated clipping there. The shoulder retained more variation across the wall than ordinary Reinhard (standard deviation 1.84 versus 0.82 codes) and preserved the contrast of the darker inspection regions. The wall still looks strongly orange. Preserving RGB ratios retains the warm light, and compressing a large red peak lowers green and blue along with it. Recheck this area after R4.4 white balance, including whether it needs more highlight separation.

## R4.4 — White balance

### Using white balance

Select a Camera and set **Color Pipeline** to **Linear HDR**. In Output or camera preview, start at 0 EV with Reinhard Shoulder and compare **White Balance (K)** at 6500 and 3000. Leave **Tint** at zero for the first comparison.

- White Balance describes the light that should make a gray surface look neutral. Set it to 3000 K for a 3000 K fixture. Lower values cool the image and higher values warm it. The range is 2000–12000 K.
- Tint corrects a remaining green or magenta cast. Move toward +100 to add magenta or −100 to add green. It is independent of exposure.
- Both settings affect the whole view. A single white point cannot independently correct mixed lights, baked colors or colored surfaces. The camera leaves light, material and probe data alone.

Existing cameras default to 6500 K and zero tint. Legacy hides both controls and ignores their values. The normal prefab, undo, save and reload mechanisms preserve the settings and clip keys. Both fields support numeric animation, including fractional values. Clips sample in kelvin and tint units. A sampled track overrides the live value until released. During Play, writes to `node.cameraRuntime.whiteBalanceK` and `node.cameraRuntime.tint` affect only that placement. Stop restores the authored settings. Deploy the companion server's Camera and AnimationClips validators with the editor.

### Color transform

[WhiteBalance](../src/Renderer/WhiteBalance.ts) uses the [physical light model](../src/Renderer/Photometry.ts) for a unit-luminance source white. A 6500 K blackbody differs slightly from D65. To keep warm fixture calibration while giving the editor an exact neutral default, the camera adds the difference between D65 and the 6500 K blackbody in linear RGB. The weight is zero through 4000 K, rises with a smoothstep to one at 6500 K and stays at one above it. Tint scales the source green by `2 ** (tint / 200)` before normalizing luminance. The range and scale are editor controls.

The CPU converts the source and D65 to Bradford cone responses through XYZ. The matrix scales each response by the destination-to-source ratio and transforms back to linear sRGB. The [composite](../src/Renderer/shaders/bloom.ts) applies it after adding bloom and applying exposure, before the tone curve and display conversion. Signed excursions survive until gamut clipping. At 6500 K with zero tint the shader skips the matrix entirely, retaining the R4.2 rounding behavior for None.

Each [BloomPass](../src/Renderer/RenderPasses/BloomPass.ts) creates a 48-byte uniform and its binding on first use of a non-neutral setting. It caches the last temperature and tint, including across a temporary neutral bypass. A changed pair requires one matrix calculation and upload. Separate views own their resources. Resize and canvas release retire the buffer. Only the presence of a correction affects shader selection. Temperature and tint values never create new pipeline variants.

### Reproduce R4.4

Run the [R4.1 checks](#reproduce) and the following commands. The [CPU tests](../tests/rendering/white-balance.test.mjs) sweep the controls and check warm gray references. The [WebGPU fixture](../tests/rendering/background-composition.mjs) checks a fixed 3000 K gray patch with both tone mapping settings, a tolerance of one eight-bit code, tint direction, camera preview, extreme settings, bloom and probe isolation.

```sh
npm run test:properties
node --test tests/animation*.test.mjs tests/rendering/white-balance.test.mjs
node tests/performance/exposure-results.mjs --balance
```

The last command checks the [archive](../tests/performance/rendering-r4.4.json). To collect new measurements using the local R3.7 projects, run the following commands.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r44-review --balance
node tests/performance/run-night-edits.mjs /tmp/r44-review --linear
node tests/performance/exposure-results.mjs /tmp/r44-review --balance
```

### R4.4 results

The 1400 × 1050 Metal runs used 3000 K, zero tint, 0 EV and Reinhard Shoulder. Across the nine views, the defaults reproduced all archived Legacy, neutral Linear HDR, −2 EV and Reinhard Shoulder images. All nine changed with white balance enabled and stayed stable through playback. The seven persisted room projects retained their original fingerprints.

- **Work.** A 3100 to 3000 K edit added one 48-byte upload. Unchanged frames retained 253 draws and 755 writes totaling 198,964 bytes. Local shadow layers, environment residency and probe bindings were unchanged. All 16 shadow comparisons matched. The 15 cm table move retained five updated layers and 1,166 draws.
- **Playback.** 34 of 36 cases met every timing target. GPU frame p95 ranged from 13.04 to 17.04 ms, host p95 from 2.2 to 4.7 ms and callback p95 from 16.7 to 16.8 ms. Queue drains ranged from 7.3 to 31.6 ms. Both misses were in the forward saved piano view. The shorter run had two intervals over 25 ms out of 180 (1.11%). These were the only two across all 9,720 intervals. The longer run reached 17.04 ms GPU frame p95.
- **Timing investigation.** The archive's `investigation` alternates 21 samples per setting at 3000 K and 6500 K with Reinhard Shoulder and repeats with the order reversed. On the piano view the 3000 K frame p95 was 16.19 and 15.99 ms, up 0.92 and 0.46 ms. Final composite p95 increased 0.59 and 0.46 ms. All four additional 180-interval piano playback runs had zero intervals over 25 ms. The map view changed by −2.16 and +0.72 ms, depending on order. Retain the piano view as a performance check for R4.5.
- **Motion fixture.** The separate stationary test measured 6.1 ms host p95, above the 5 ms target. An isolated repeat measured 2.3 ms stationary and 3.6 ms moving with no callback intervals above 25 ms. Both runs are archived under `linearEdits` and `repeat`.

**Environment swap follow-up.** The R4.2 peak of 38,305,760 bytes recurred in the separate environment suite. [EnvironmentMemory](../src/Environment/EnvironmentMemory.ts) retires buffers and textures asynchronously and permits a replacement build when both fit. The difference from 34,062,320 bytes equals one retired 256-pixel cube and diffuse map. The [fixture](../tests/performance/scene-environments.mjs) now records outstanding bytes before each synchronous allocation sequence. The [test](../tests/scene-history/environments.test.mjs) permits only the immediately preceding cube during a swap, checks the exact peak including measured overlap, checks the 64 MiB limit and still requires full release. All 19 tests passed with zero overlap in the instrumented run. The larger peak remains consistent with this timing explanation, pending direct observation.

### White balance in the Music Room

For the physical 1,800 lm, 3000 K fixture with the probe off, compare the same regions as [R4.3](#room-comparison-at-0-ev). The table reports mean eight-bit RGB codes from the sRGB inspection copy. All three cameras used Reinhard Shoulder, 0 EV and zero tint.

| Region | 6500 K | 4000 K | 3000 K |
| --- | ---: | ---: | ---: |
| Piano cabinet | 78.19 | 81.58 | 85.99 |
| Sheet music | 137.53 | 143.76 | 150.92 |
| Carpet | 71.78 | 74.87 | 78.92 |
| Blinds | 110.73 | 115.65 | 121.93 |
| Mirror wall | 119.74 | 137.15 | 154.37 |

The archive labels these settings Warm, Intermediate and Balanced. Neutral records the 3000 K comparison with tone mapping off. With the shoulder, no sampled mirror-wall pixel clipped at any of the three temperatures. Variation across the patch increased from 1.84 codes at 6500 K to 4.39 at 4000 K and 4.13 at 3000 K. With tone mapping off all 12,350 pixels still clipped a channel at 3000 K.

**Review recommendation.** Start at 4000 K for this study. The blinds, carpet and sheet music appear less blue than at 3000 K. The mirror wall and door remain orange even when the calibration gray appears neutral. Review their materials, direct illumination and ambient fill together before adjusting the global curve. Keep the window and hall dark. No authored project settings changed during this comparison.

## R4.5 — Automatic exposure

### Using automatic exposure

Select a Camera and choose **Color Pipeline → Linear HDR → Exposure Mode → Automatic**. Start at 0 EV. Look at the camera preview or Output, then pilot the camera between brighter and darker parts of the room. The image adapts gradually. **Exposure (EV)** offsets the metered value, including while a clip animates that field. Setting −1 EV halves the metered gain. Switch back to Manual for a fixed exposure across shots.

Manual remains the default. Legacy hides the mode and preserves the selection. The discrete choice follows normal prefab, undo and persistence behavior. Use `node.cameraRuntime.exposureMode = 'Automatic'` during Play for a temporary override. Stop restores the authored mode. Only the mode and existing EV setting belong to the project. The metered result never enters scene history, animation keys or saved camera data. Deploy the matching Camera validator in the companion server.

### Metering and adaptation

The [GPU meter](../src/Renderer/shaders/exposure.ts) samples linear sRGB after opaque, transparent, additive and unlit draws. It measures the background and visible emission before bloom blur, exposure, white balance, tone mapping and selection outlines. Free Scene navigation, reflection capture and standalone asset previews remain independent. Material brightness is measured as rendered, including any limitations of legacy shading.

- One 256-thread compute workgroup samples the centers of a 64 × 64 grid. This fixes the work at 4,096 samples across viewport sizes. Small bright features may fall between samples. The meter uses the whole frame with no center weighting or face detection.
- Luminance uses linear RGB weights (0.2126, 0.7152, 0.0722). Exclude nonpositive samples and limit positive values to [1/1024, 64] before averaging their logarithms. This limits the influence of extreme pixels. The target in stops is `log2(0.18) − mean(log2(luminance))`, clamped to [−6, +6]. Entirely black frames hold the previous gain, starting at unity on a black cut.
- Adapt in stops. Each frame closes a fraction `1 − 2 ** (−elapsed / halfLife)` of the gap. A brighter scene reduces gain with a 0.25 s half-life. A darker scene raises gain with a 1 s half-life. These are fixed starting values for testing. The [composite](../src/Renderer/shaders/bloom.ts) multiplies this gain by the existing EV compensation and bounds the combined gain to ±16 stops. Compensation takes effect immediately and never feeds back into the meter.

### History and resources

A [meter](../src/Renderer/RenderPasses/ExposureMeter.ts) belongs to one renderer's active camera view. Independent renderers have separate resources. A cut initializes from the destination image immediately, including returning to a previously viewed placement. Changing transforms within a shot keeps the history. Entering Automatic, switching views, replacing the camera, resizing, reattaching the canvas and rebuilding the renderer after device loss each start a fresh measurement.

Playback uses timeline seconds, including playback speed. Pause skips metering while retaining the last gain. A cut or explicit seek still initializes a new sample. Play, restart, Stop and seek advance a [timeline revision](../src/Animation/Playback.ts) so even a forward seek or a restart at the same instant resets reliably. Pinned clip previews meter each sampled pose independently for reproducible scrubbing. Outside playback the editor uses frame timestamps.

The first automatic frame allocates one four-byte time uniform and an eight-byte GPU buffer containing gain and stops. The reduction uses 2 KiB of workgroup memory. The frame writes the four-byte interval only when its float32 value changes. The final pass reads the gain directly. No histogram image, extra full-screen draw or CPU luminance readback is required. Manual frames skip the compute dispatch. Returning to Manual keeps the small buffers and pipelines available until resize or canvas release. The next automatic shot ignores the previous contents.

### Reproduce R4.5

Use the [R4.1 checks](#reproduce) plus `npm run test:properties`. The [automatic exposure fixture](../tests/rendering/automatic-exposure.mjs) compares uniform sky output against known gray values. It checks both half-lives, subdivided time steps, black frames, compensation while paused, bounds, cuts, preview, resize and release. The [background suite](../tests/rendering/background-acceptance.mjs) repeats the checks after replacing the GPU device.

Run `node tests/performance/exposure-results.mjs --automatic` to check the [archived measurements](../tests/performance/rendering-r4.5.json). For fresh measurements with the local room projects, use the following commands.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r45-review --automatic
node tests/performance/run-night-edits.mjs /tmp/r45-review --linear
node tests/performance/exposure-results.mjs /tmp/r45-review --automatic
```

The benchmark starts with the R4.4 physical, saved and prepared-probe settings, 3000 K white balance, zero tint, Reinhard Shoulder and 0 EV. It first checks manual images from all four preceding milestones, then measures Automatic. The **Exposure meter** timing entry includes the GPU compute pass. GPU samples and submission intervals are collected separately.

### R4.5 results

At 1400 × 1050 on Metal, all nine views reproduced the five sets of earlier control images. Automatic changed each view and remained stable through playback. All seven room fingerprints stayed unchanged during the runs. Before testing, Lighting Calibration (project 21) already differed from the R4.1–R4.4 fingerprint. The checker accepts both recorded snapshots and requires the same rendered controls for both.

- **Playback.** 33 of 36 runs met every target. GPU frame p95 ranged from 14.09 to 16.32 ms. The meter median was 0.066 ms in every run. Callback interval p95 was 16.7–16.8 ms with four of 9,720 intervals above 25 ms. Host p95 ranged from 2.3 to 5.6 ms. Only the forward 360-frame run exceeded 5 ms, on physicalProbe-1 (5.3), physicalProbe-2 (5.6) and saved-3 (5.2).
- **GPU comparison.** For seven views with repeated increases above 0.50 ms or a missed target, we alternated 21 samples per mode and reversed the order. No view exceeded a 0.50 ms increase in both orders. These switches measure the first frame after a mode change. The playback trials measure continuous adaptation.
- **Host comparison.** We repeated the three misses in isolation for 180 intervals per mode in both orders. Automatic measured 1.9–2.4 ms host p95 and Manual measured 1.9–2.6 ms. No interval exceeded 25 ms. The misses did not recur in these shorter trials. Keep the 360-frame runs in R4.6.
- **Motion.** The moving table matched all 16 full redraw controls. The stationary and moving cases used 253 and 1,166 draws, refreshed zero and five shadow layers and measured 15.14 and 15.73 ms GPU p95 respectively. Host p95 was 3.6 and 4.5 ms.

### Automatic exposure in the Music Room

The same regions as the [white balance review](#white-balance-in-the-music-room) show how much the meter lifts darker surfaces. These are mean eight-bit RGB codes with the physical fixture, no probe, 3000 K white balance and Reinhard Shoulder.

| Region | Manual 0 EV | Automatic 0 EV | Automatic −1 EV |
| --- | ---: | ---: | ---: |
| Piano cabinet | 85.99 | 163.14 | 126.78 |
| Sheet music | 150.92 | 199.51 | 185.99 |
| Carpet | 78.92 | 160.27 | 120.83 |
| Blinds | 121.93 | 175.08 | 142.93 |
| Mirror wall | 154.37 | 156.59 | 155.40 |

Automatic at 0 EV reveals detail in the sofa and piano but makes the room look brighter than the nighttime reference. For this scene, try −1 EV compensation or keep Manual for matching a fixed photograph. None of the sampled regions clipped. These settings were temporary.

## R4.6 — Room review

### Reproduce R4.6

Run `node tests/performance/camera-review-results.mjs` for the [archived review](../tests/performance/rendering-r4.6.json). It checks the captured image hashes against earlier milestones, shadow and buffer counts, camera transitions, memory and timing samples. It reports timing misses separately from correctness failures.

For a fresh run, use the R3.7 local API and Lighting Calibration scene. Run the [compatibility checks](#reproduce), `npm run test:properties` and `node --test tests/rendering/white-balance.test.mjs`. Run the following commands sequentially on an idle machine. Use new directories to keep earlier results.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r46-balance --balance
node tests/performance/run-night-edits.mjs /tmp/r46-balance --linear
node tests/performance/run-environment-playback.mjs /tmp/r46-automatic --automatic
node tests/performance/run-night-edits.mjs /tmp/r46-automatic --linear
node tests/performance/run-camera-review.mjs /tmp/r46-visual /tmp/r46-balance
node tests/performance/run-camera-pairs.mjs /tmp/r46-visual /tmp/r46-balance /tmp/r46-automatic
node tests/performance/camera-review-results.mjs /tmp/r46-visual /tmp/r46-balance /tmp/r46-automatic
```

Open `/tmp/r46-visual/index.html` for the standalone comparison. Choose the view and two modes, then drag the divider or choose **Side by side**. The [capture fixture](../tests/performance/camera-review.mjs) uses the physical 1,800 lm, 3000 K entrance fixture, no local probe and no light from the window or hall. The fixed and automatic Linear HDR cameras use Reinhard Shoulder, 3000 K white balance and zero tint. The three references are IMG_6756, IMG_6757 and IMG_6763.

The [paired runner](../tests/performance/run-camera-pairs.mjs) selects views that miss any playback target or show an Automatic GPU p95 increase over 0.50 ms in at least two matched runs. It alternates 21 GPU samples per mode in each order. Mode changes reset adaptation, so these samples test the first frame of a cut. Views with CPU or cadence misses also repeat continuous playback for 180 intervals per mode in each order. A motion miss triggers a separate repeat of the table test.

### Photo comparison

**Use Manual for fixed photo comparisons.** For an interactive walkthrough, Automatic at −1 EV strikes a useful balance across the three viewpoints. Keep both choices opt-in. All measurements below use the same lighting. The sRGB inspection copy is sampled before WebP compression. Each pair is the mean and standard deviation of the average eight-bit RGB code per pixel. The archive also contains channel ranges from the linear scene texture before camera processing.

| Region | Legacy | Manual 0 EV | Automatic 0 EV | Automatic −1 EV |
| --- | ---: | ---: | ---: | ---: |
| Piano cabinet | 78.2 / 25.1 | 86.0 / 27.2 | 163.1 / 41.3 | 126.8 / 38.3 |
| Sheet music | 137.8 / 24.0 | 150.9 / 25.8 | 199.5 / 22.5 | 186.0 / 24.9 |
| Carpet | 71.8 / 16.2 | 78.9 / 17.4 | 160.3 / 26.8 | 120.8 / 25.0 |
| Blinds | 110.7 / 11.8 | 121.9 / 12.9 | 175.1 / 10.3 | 142.9 / 14.4 |
| Shaded cabinet at entrance | 28.7 / 7.5 | 32.4 / 8.4 | 57.6 / 13.3 | 39.7 / 9.8 |
| Mirror wall | 169.4 / 1.4 | 154.4 / 4.1 | 156.6 / 5.2 | 155.4 / 4.6 |

- **Piano, IMG_6756.** The score remains readable. Automatic lifts the carpet and wood but at 0 EV the wall and book are brighter and cooler than the reference. Compensation brings back contrast in the sheet music.
- **Map, IMG_6757.** The music stand, map and case separate more clearly with Automatic. The left wall still looks gray and the base of the instrument case remains dark. The photograph has warmer, more even illumination.
- **Entrance, IMG_6763.** The mirror wall spans R 2.990–23.641, G 0.573–2.965 and B −0.312–0.031 before display processing. Legacy clipped all 12,350 red samples and 8,847 green samples. The three HDR settings clipped zero channels in the measured regions, restored a gradient near the mirror and retained the slats and shaded wood grain. The signed blue values and strong orange highlight warrant a color and lighting review. The doorway remains too orange and shadows on the blinds and sofa too blue. Keep the hall and window dark. Revisit room bounce in R6.
- **Transitions.** The first image on returning to each camera matched its original automatic image after removing compensation. In the entrance shot, reducing the fixture from 1,800 to 450 lm yielded mirror-wall means of 189.03, 193.37 and 196.28 at 0, 1 and 4 seconds. Restoring the fixture yielded 157.03, 156.84 and 156.63 at 0, 0.25 and 1 second. The last value is within 0.04 of the initial 156.59. These display codes track adaptation within each step. They are sensitive to the wall's hue and highlight compression and do not measure incident light.

### Compatibility and resource use

The Lighting Calibration fingerprint differed from R4.5 before capture. All seven room projects stayed unchanged during the review. Both orders and both run lengths reproduced every archived control, including all nine R3.7 Legacy views. All earlier camera settings remained opt-in. The scene-history, inspector, HDR, animation, white balance, property, shadow, environment and WebGPU checks passed.

- Camera edits retained the shadow owners and prepared probe without shadow redraws. The WebGPU fixture compared all six probe faces byte for byte across exposure modes with bloom active. Manual restored the original image. Resize and device replacement repeated the meter checks, including release of its 12 bytes of buffer storage.
- The Legacy and steady HDR checks retained 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes. Changing the Automatic time step adds one four-byte write. Both modes matched 16 full redraw comparisons and retained five updated layers and 1,166 draws during the 15 cm table move.
- Local shadow depth occupied 16 MiB. Environment memory rose from 16.30 MiB to 20.30 MiB with a prepared probe and peaked at 32.48 MiB. Clearing the probe returned to the initial allocation. Releasing the room left only the 256 KiB shared BRDF table.

### Playback results

**The timing targets remain open.** Chrome 159 on Metal at 1400 × 1050 met all targets in 27 of 36 cases for each mode. The ranges below span nine camera and lighting combinations per row. Each case used 21 GPU samples, then 30 playback warmups and the indicated number of overlapping frame intervals. A miss means at least one target failed for that case.

| Mode | Intervals | Order | GPU p95 (ms) | Host p95 (ms) | Misses |
| --- | ---: | --- | ---: | ---: | ---: |
| Manual | 180 | Forward | 7.60–10.68 | 2.5–5.3 | 1 |
| Manual | 180 | Reverse | 7.80–10.95 | 2.8–5.5 | 2 |
| Manual | 360 | Forward | 7.86–19.73 | 2.8–4.9 | 2 |
| Manual | 360 | Reverse | 15.14–18.29 | 2.7–3.4 | 4 |
| Automatic | 180 | Forward | 16.19–24.38 | 2.6–3.6 | 8 |
| Automatic | 180 | Reverse | 12.32–15.14 | 1.7–2.7 | 0 |
| Automatic | 360 | Forward | 8.19–14.48 | 3.0–4.7 | 0 |
| Automatic | 360 | Reverse | 10.29–13.63 | 2.4–5.6 | 1 |

- Callback p95 stayed at 16.7–16.8 ms. Two of 19,440 intervals exceeded 25 ms, both in Automatic. The final queue drain ranged from 8.2 to 21.2 ms for Manual and 7.2 to 26.9 ms for Automatic. The longer trials showed no sustained increase in drain time.
- Six Manual and eight Automatic cases exceeded 16.67 ms GPU p95. Three Manual and one Automatic case exceeded 5 ms host p95. The meter alone measured 0.066–0.262 ms median and 0.131–2.097 ms p95. GPU pass timings can overlap.
- Automatic was slower by more than 0.50 ms in every view in both short runs. It was faster in every view in the reverse 360-frame run. Run order and workload variability limit what we can infer about the incremental cost from those groups.

### Timing investigation and remaining work

Alternating the modes in both orders reduced the number of repeated GPU p95 increases above 0.50 ms from nine views to three. The table shows Automatic minus Manual in milliseconds.

| View | Frame, forward | Frame, reverse | Composite, forward | Composite, reverse |
| --- | ---: | ---: | ---: | ---: |
| Piano, saved | +3.74 | +1.90 | +2.95 | +2.36 |
| Piano, physical | +3.41 | +0.98 | +4.59 | −0.13 |
| Entrance, physical | +2.36 | +0.85 | +3.93 | +1.38 |

The composite timing moved in the same direction in five of the six comparisons. Profile the dependency between the scene texture, meter and final pass on Metal. Compare an unchanged camera with repeated cuts before deciding whether to change the renderer. These timings alone cannot distinguish scheduling stalls from shader cost. In the separate continuous repeats, 11 of 12 host measurements met the target. Automatic in the physical entrance view still reached 5.3 ms in reverse order.

| Table test | Initial GPU / host p95 (ms) | Isolated repeat GPU / host p95 (ms) |
| --- | ---: | ---: |
| Manual, stationary | 13.70 / 3.1 | 13.11 / 3.4 |
| Manual, moving | 21.50 / 6.9 | 17.37 / 3.7 |
| Automatic, stationary | 15.34 / 6.9 | 10.09 / 3.5 |
| Automatic, moving | 21.17 / 8.7 | 18.02 / 6.4 |

The first motion measurements overlapped other checks. Both isolated stationary repeats passed. Both moving GPU repeats exceeded 16.67 ms and Automatic exceeded the host budget. Keep the moving table in the shadow performance work. Check static caster reuse and measure the cost of submitting the five changing layers independently of camera processing.

### First use

The initial visual capture overlapped environment and motion tests. The first Manual and Automatic draws took 50.4 and 633.4 ms, and the first probe refresh took 6,368.4 ms. A fresh isolated Chrome session reproduced all 12 image hashes and the same patch measurements. Manual took 17.1 ms, Automatic 44.7 ms and the probe refresh 137.4 ms. These are single wall-clock observations through queue completion, including lazy setup. The room and Legacy pipeline were already warm. Keep the first Automatic frame and probe refresh separate from steady playback measurements. Investigate pipeline preparation before adding more camera effects.

## R4.7 — Optional effects assessment

**Decision.** Keep the R4.6 camera controls unchanged. The three room references benefit from readable detail across the frame. The remaining differences are concentrated around the entrance and shaded surfaces. Neither effect is required to begin R5. This assessment adds no camera fields, shaders, assets or project migrations.

| Effect | Where it would help | When to reconsider |
| --- | --- | --- |
| Depth of field | Direct attention to the score or keys during a focus pull | The [C10 shot sequence](camera-system.md#c10--sequence-shots-and-add-advanced-controls) includes a close-up that needs selective focus |
| Color grading | Match a deliberate look across shots after neutral calibration | The [R6 lighting comparison](rendering-system.md#r6--baked-lighting) leaves a consistent color adjustment across all three views, or a production calls for a creative look |

### Depth of field

Keep the piano, map and entrance references in deep focus. Blurring the foreground cabinet or the distant blinds would remove evidence used to judge geometry, shading and lighting. For a close-up, compare a focus pull from the keys to the score with a sharp control at identical framing.

The [current lens](../src/Renderer/RenderView.ts) specifies a vertical field of view for perspective. That alone leaves the blur diameter ambiguous. For example, consider a 1050-pixel-high image at the piano camera's 52.3° vertical field of view and a hypothetical f/2.8 aperture.

| Assumed sensor height | Equivalent lens focal length for this framing | Focus 2.5 m, object 1 m | Focus 0.6 m, object 3 m |
| --- | ---: | ---: | ---: |
| 4.8 mm | 4.89 mm | 1.12 px | 2.51 px |
| 24 mm | 24.44 mm | 5.66 px | 12.97 px |

These are illustrative thin-lens estimates. The photographs supply no lens calibration for this calculation. For sensor height H, vertical angle θ, focus distance s, positive camera-axis depth z and f-number N, use consistent length units. Focal length is `f = H / (2 tan(θ / 2))`. Blur diameter in pixels is `1050 f² |s − z| / (H N z (s − f))` for s greater than f. If physical controls are needed, preserve vertical framing and derive focal length from a declared sensor height. Keep focus separate from the orbit pivot and aperture independent of the existing EV control.

- Start with an opt-in perspective-only prototype. Keep orthographic views sharp. Meter the unblurred scene, then resolve near and far blur in linear HDR before exposure and tone mapping. Test emissive objects with bloom so their halos remain aligned.
- The [renderer](../src/Renderer/Renderer.ts) creates a render-only depth attachment. A prototype needs sampleable depth or a separate depth source. Deferred positions miss later forward draws, and [forward shaders](../src/Renderer/Pipelines/PipelineManager.ts) can disable depth writes. Test glass, particles, thin music stands, foreground silhouettes and sky explicitly. One depth value cannot describe every layer of a blended pixel.
- At 1400 × 1050, two half-resolution RGBA16F blur targets and a full-resolution R16F signed blur mask would consume about 8.41 MiB before any extra depth or scratch storage. This is an allocation estimate. Measure the actual pass cost and release behavior before accepting a design.

### Color grading

The [R4.6 comparison](#photo-comparison) recovered the mirror-wall gradient while the doorway remained orange and the blinds and sofa looked too blue. A global temperature shift that warms those shadows also warms the doorway. The wall already spans signed blue values before display conversion. Check the fixture, material inputs, gamut conversion and indirect light before using a grade to match the photographs. Preserve the night setup with the hall and window dark.

If grading becomes useful, start with a neutral-by-default saturation control. Apply it in linear sRGB after exposure and white balance, before the shoulder and Display P3 conversion. Blend from luminance gray to the balanced RGB value and preserve signed values through that step. Test gray ramps, primaries, skin-tone swatches, warm highlights and the room patches. Compare all three views with Manual exposure locked, then repeat with Automatic to check that grading cannot influence the meter.

The [final composite](../src/Renderer/shaders/bloom.ts) can apply this operation without another image or full-screen pass. The [balanced automatic variant](../src/Renderer/RenderPasses/BloomPass.ts) already uses four bind groups. Reuse per-view parameters and bypass neutral settings exactly. Defer lookup-table assets until a specific workflow justifies import, color-space metadata, interpolation, HDR range handling and GPU lifetime management.

### Conditions for adding an effect

1. Demonstrate a visible benefit in the relevant comparison above. Preserve all nine Legacy controls and the archived neutral HDR results with the effect off. Require zero additional passes, uploads and persistent targets when disabled.
2. Follow the existing Camera property and runtime rules. Verify inheritance, undo, animation, temporary Play edits, Stop, cuts, seek and reopening. Keep free Scene navigation, picking, overlays, asset previews and probe capture independent.
3. Resolve the [timing issues](#timing-investigation-and-remaining-work) or establish a measured budget for the intended use. Only 27 of 36 playback cases per mode met all targets. Repeat cold starts, paired playback, table motion, resize, release and device replacement. Report any repeated increase above 0.50 ms separately from the 16.67 ms frame target.
