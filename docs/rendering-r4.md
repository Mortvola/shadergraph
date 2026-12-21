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
- [ ] **R4.1 — Linear HDR pipeline.** Start with reference patches and Legacy image checks. Carry scene-linear color through deferred, background, forward, transparency and bloom paths. Enable the camera switch after final composite and isolation tests pass.
- [ ] **R4.2 — Manual exposure.** Add relative stops, live controls and calibration tests.
- [ ] **R4.3 — Tone mapping.** Compare highlight compression curves and ship a named opt-in choice.
- [ ] **R4.4 — White balance.** Add temperature, tint and neutral reference tests.
- [ ] **R4.5 — Automatic exposure.** Measure GPU metering and adaptation across motion and camera cuts.
- [ ] **R4.6 — Room review.** Repeat the visual, compatibility, performance and lifetime checks.
- [ ] **R4.7 — Optional effects assessment.** Evaluate depth of field and grading independently after exposure is repeatable.
