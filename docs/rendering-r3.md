# R3 — Lighting and shadows

December 20, 2026 · [Rendering plan](rendering-system.md#r3--lighting-and-shadows) · [R2 assessment](rendering-r2.8.md#r283--final-assessment) · [Measured room](rendering-r2.6.8.md#room-measurements)

## R3.0 — Architecture and calibration contract

**Decision.** Add an opt-in Physical mode to each Light. Keep Legacy as the default for missing fields and newly added lights. A single scene can contain both modes. Start with calibrated point, spot and directional lighting. Measure shadow update cost before adding softer shadows. R3.0 defined the design and tests. [R3.2](#r32--physical-direct-lights) implements the opt-in model.

### Engine review

| Question | Unity | Godot | Decision for this editor |
| --- | --- | --- | --- |
| What does an artist enter? | [HDRP 17.0 physical units](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Physical-Light-Units.html) assume a metre per world unit and distinguish flux, intensity, illuminance and luminance. | [Physical light units](https://docs.godotengine.org/en/stable/tutorials/3d/physical_light_and_camera_units.html) use lumens for local lights and lux for directional lights. Energy remains a multiplier. [Light3D](https://docs.godotengine.org/en/stable/classes/class_light3d.html#class-light3d-property-light-temperature) combines temperature with light color. | Use metres, lumens and lux. Convert local flux to candela internally. Keep tint and the existing animation multiplier independent. |
| Where is exposure controlled? | [HDRP exposure](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Override-Exposure.html) uses EV100 and a Volume override affecting cameras. | [Camera attributes](https://docs.godotengine.org/en/stable/tutorials/3d/physical_light_and_camera_units.html#configure-the-camera) control exposure. Physical light and physical camera units can be enabled separately. | Fix the reference scale for R3 measurements. R4 owns camera exposure, white balance and tone mapping. Avoid coupling brightness to field of view. |
| How do existing projects transition? | Unity's [pipeline migration guidance](https://docs.unity3d.com/es/2021.1/Manual/BestPracticeMakingBelievableVisuals0.html) describes manual lighting adjustments between pipelines. HDRP conventions are specific to that pipeline. | Godot defaults to arbitrary units. Its [project setting](https://docs.godotengine.org/en/stable/tutorials/3d/physical_light_and_camera_units.html#enable-the-project-setting) enables physical units across the project and requires attention to camera and environment brightness. | Choose per-light adoption. It lets a user calibrate one fixture, compare against the original and undo the change without reinterpreting an entire project. |

### Existing path and compatibility

- [Light properties](../src/Properties/Components.ts), [Inspector](../src/Inspector/Light.tsx) and [LightRuntime](../src/Renderer/LightRuntime.ts) already separate authored data from live values. Keep the existing Light component, type names, property IDs and defaults. Decode absent mode as Legacy without a migration, save, prefab override or history entry. Reject unknown modes on validation.
- Preserve the [deferred equations](../src/Renderer/shaders/deferredCombine.ts) for every Legacy light. Points use reciprocal constant, linear and quadratic attenuation. Spots use cone smoothing and range fade. Directionals have no distance loss. Preserve legacy Lit ambient, PBR, coat, environment, probe, shadow and preview behavior. Neither light mode selects a material model.
- [Intensity](../src/Properties/Animation.ts) already scales sampled RGB in [LightSample](../src/Renderer/Drawables/Light.ts). Keep its ID and unitless default of 1. Preserve partial-channel masks, HDR color values, the active channel and every existing attenuation track. Do not infer lumens from RGB or polynomial coefficients. No single conversion can match arbitrary old falloff at all distances.
- Switching mode changes one property. Preserve inactive fields, curves and inherited values across changes of mode or type. Hide irrelevant controls and identify inactive tracks without deleting them. Switching back restores the original equation at the current sample. Use normal prefab labels, apply/revert, grouped edits, undo and redo. An explicit conversion assistant, if ever needed, requires a separate design.

### Light schema

Use the shared schema, serialization and component bindings. The following names and starting values apply to R3.2. See the [implemented limits and measurements](#r32--physical-direct-lights).

| Field | Default and domain | Behavior |
| --- | --- | --- |
| `lightingMode` | `Legacy` or `Physical`, default `Legacy` | Authored selector. Keep it out of animation and live scripting initially. |
| `luminousFlux` | 800 lm, finite and nonnegative | Point and spot share total emitted flux. |
| `illuminance` | 100 lx, finite and nonnegative | Directional illuminance on a perpendicular surface. Independent of distance. |
| `useTemperature`, `temperatureK` | false, 6500 K, range 1000–40000 K | Optional color temperature multiplied by existing RGB tint. With temperature off use a neutral multiplier. |
| `sourceRadius` | 0.05 m, finite and nonnegative | Local near-field regularization. R3.4 will evaluate finite shapes separately. |
| Existing fields | Keep current defaults | Spot range and full cone angles remain meaningful. Point shadow distance limits shadow coverage only. Legacy point coefficients stay stored. |

Expose the new continuous values as distinct numeric animation and live script channels. Keep the temperature toggle discrete. Validate finite float32 values at authoring and runtime boundaries, including derived products, narrow cones and inverse-square peaks. Reject invalid writes before replacing the last valid sample. Define and test representable upper bounds in R3.2 before enabling the fields. Preserve zero flux as exact darkness. Script and playback changes must never enqueue persistence, notifications to the authoring UI, or undo operations.

### Photometric contract

One world unit is one metre. Evaluate direct light in linear space. Let Φ be emitted lumens after fixture losses, d the world distance in metres and r the source radius. Compute the incoming value for a perpendicular surface before material response, cosine or shadow visibility.

1. **Point.** Use isotropic intensity I = Φ / (4π) candela and E = I / max(d², r², 0.01²) lux. Skip the coincident sample before normalizing the direction. There is no implicit light cutoff at the point shadow distance.
2. **Spot.** Compute a and b as the cosines of the effective inner and outer half-angles, clamping the inner angle to the outer as today. Use the current smoothstep cone in cosine space. Its integrated solid angle is Ω = 2π × (1 − (a + b)/2). This follows because the transition averages one half between b and a. Use Φ / Ω as the on-axis candela. Equal angles give a hard cone. Apply the point distance rule and taper smoothly from 90% of spot range to zero at range. Normalize before that artistic cutoff. Test narrow cones for precision and finite output.
3. **Directional.** Use the authored lux directly. Apply no distance, range or cone term.
4. **Color.** Compute the temperature multiplier on the CPU only when inputs change. Use a documented blackbody approximation or table, transform to linear sRGB, gamut-limit negative channels and normalize to unit luminance using weights (0.2126, 0.7152, 0.0722). Require neutral RGB tint for calibrated tests. Artistic tint and the legacy animation multiplier may alter effective output. Apply each once. Preserve alpha.
5. **Shading.** Apply the reference scale below to physical light contributions only. Each material evaluates its own cosine and visibility once. [PBR](../src/Renderer/shaders/functions/pbr.ts) already includes the diffuse 1/π term. Legacy Lit can receive the new lights but retains its artistic response. Use a neutral PBR fixture or instrumented linear input for numerical comparisons.

### Exposure boundary

For R3.1 use a **provisional reference of 100 lx per unit of linear incident light**. A neutral perpendicular receiver under 100 lx gets a scalar input of 1 before the BRDF. This scale connects the test fixture to the existing renderer. Camera EV and absolute display brightness remain uncalibrated. Test physical values before this scale and record the scale with every capture. Freeze it across all three cameras and both comparison orders. Keep white balance neutral, automatic exposure off and the current display conversion unchanged. Revisit the single scale against reference patches before shipping R3.2.

Do not scale existing lights, global HDR, emission or the completed image to compensate for a physical light. Apply the same direct-light conversion to Scene, Output and linear probe capture. Probe sampling must never repeat it. Keep display conversion out of captured radiance. Validate bright values before display clipping. R4 must account for this reference once when mapping scene radiance to camera exposure and preserve existing images at its default setting.

### Runtime and shadows

- Cache derived photometric values per placement from the effective live or animated inputs. Animation samples reuse storage, so compare values or revisions. Recompute cone normalization only when angles change. No temperature conversions, property lookups, observer subscriptions or new allocations per frame for unchanged lights.
- Keep [view transforms and slot assignment](../src/Renderer/Renderer.ts) separate from photometric conversion. Preserve [LightBuffer](../src/Renderer/LightBuffer.ts) comparison of final packed words per view and GPU target. Keep the [current caps](../src/Renderer/shaders/lights.ts) of 4 directional, 16 point and 16 spot lights. Prototype an explicit mode flag in existing point and spot struct padding. Verify offsets, stride and zeroed reused slots before relying on it. Pre-scale directional color on the CPU. Avoid per-material pipeline variants and new bindings. Compare the cost of a uniform light-mode branch with the original shader.
- Separate shading changes from depth changes. Flux, tint, temperature and receiver-only filtering leave cached shadow depth intact. They can make a manual probe stale. Invalidate depth for changed owners, relevant geometry, caster visibility or projection changes. Test old and new caster bounds so vacated shadows disappear. Keep a conservative fallback for uncertain bounds. Respect per-view cascades and existing point and spot ownership. A probe capture must not evict the main view's shadow owners.
- No automatic probe refresh, planar mirrors, SSR, global illumination or camera redesign in this scope. Preserve the [R2 reflection decisions](rendering-r2.7.md#r276--integration-decision).

### Verification and budgets

| Check | Required evidence |
| --- | --- |
| Numerical reference | For 4π lm, a white point gives 1, 0.25 and 0.0625 lx at 1, 2 and 4 m. A 60° full hard cone gives Ω ≈ 0.841787 sr. Integrate soft cones numerically against Φ. Check zero, radius, range, grazing incidence, shadows and extreme inputs. Compare CPU and linear GPU results within 0.1% or 0.0001 absolute, whichever is larger, before display conversion. |
| Compatibility | Reopen old scenes, prefab instances and clips. Compare all three reference images, active shadow owners, batch and upload counts with the [R2 controls](rendering-r2.8.md#controls). Require identical disabled-path pixels on the reference setup and no automatic writes. Test mixed modes, changing types, undo, redo, apply, revert, stop and script reset. |
| Steady rendering | At 1400 × 1050 repeat both orders, 21 GPU samples, 30 warmups and 180 and 360 overlapping intervals per camera. Target GPU frame p95 ≤ 16.67 ms, host p95 ≤ 5 ms, callback p95 ≤ 17 ms, ≤ 1% over 25 ms and no sustained queue growth. Report existing misses separately. Investigate repeated paired increases over 0.50 ms GPU p95 or any new baseline miss. |
| Uploads and shadows | No new steady light-buffer uploads or static shadow rebuilds. The saved room has 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes. Compare the [15 cm move](rendering-r2.6.8.md#performance-and-integrity) with its 3,594 draws and 16.06 ms GPU p95. Record affected faces, caster runs, upload bytes and queue drain. |
| Ownership | Preserve the 24 MiB resident and 64 MiB peak environment budgets. Account for shadows separately against the room's 16 MiB depth baseline. No additional persistent targets for physical point, spot or directional lighting. Before adopting a costlier quality mode, document its incremental memory, preparation, resize, release and device recovery costs. |

The [R2 piano probe](rendering-r2.8.md#playback-results) already exceeded GPU budget in three of four runs. Compare physical lights first with the probe off. Repeat with a prepared probe separately. Do not treat uncontrolled timing variation as spare capacity.

## Implementation sequence

- [x] **R3.0 — Architecture and calibration contract.** Document current behavior, alternatives, unit conventions, exposure boundary and budgets.
- [x] **R3.1 — Room copy and calibration baseline.** Create a separate working project from Environment Review 20/259. Audit independent IDs, files and all three Output views before edits. Preserve the six existing projects. Add clean albedo controls without baked shadows and a neutral reference fixture. Record the existing rig before testing the proposed scale.
- [x] **R3.2 — Physical direct lights.** Verify the equations in isolated fixtures. Then implement schema, runtime, GPU packing, shared lighting, Inspector, animation and script access. Require the compatibility and numerical checks above.
- [x] **R3.3 — Shadow update cost.** Profile and reduce redundant caster submission and invalidation. Test motion, removal and unchanged lights before increasing quality.
- [ ] **R3.4 — Finite emitters.** Compare the current point, a finite approximation and an area source at equal emitted flux. Evaluate shape, orientation, near-field behavior, sampling cost and reflected highlights before choosing a representation.
- [ ] **R3.5 — Soft shadows.** Evaluate filtering and contact hardening per light type. Check grounding at the stand and stool, softening behind the piano, bias, leaks and motion at the blinds.
- [ ] **R3.6 — Contact and occlusion.** Compare no AO, SSAO and GTAO on clean surfaces. Isolate contact shadows. Inspect thin edges, halos, double darkening and temporal stability. Keep ceiling bounce and adjoining-room spill separate.
- [ ] **R3.7 — Room review.** Repeat three views, camera sweeps, moving table, runtime edits and resource checks. Record quality defaults, regressions, deferred decisions and remaining R4 and R6 work.

### R3.1 room controls

Use the [measured fixture](rendering-r2.6.8.md#entrance-fixture) at 3000 K. The two nominal 1,500 lm bulbs share a 3,000 lm input budget at full power. Sweep plausible fixture transmission as a labeled assumption. Divide transmitted flux among upward and downward components without counting either twice. Use the 13-inch bowl as a geometry reference. The effective optical radius and actual dimmer setting are unknown.

Compare fixture alone, then add each 3000 K adjoining-room spill path independently and together. Leave the hallway and window dark. Use IMG_6756, IMG_6757 and IMG_6763 as the camera references and IMG_6762 for supplementary detail. Hold lens, material gains and display settings fixed within each comparison. Preserve the photographic mirror and assigned HDR at zero intensity. Record wall brightness, bowl clipping, score detail, piano shadow and carpet contacts. Keep the clean controls separate from the unchanged photographic baseline.

## R3.1 — Room copy and calibration baseline

**Keep 100 lx per unit as the numerical reference for R3.2.** The neutral card passes. The room still needs a separate display and white balance decision. At 1,800 lm with both spill lights, half the bowl reaches the channel limit while the sheet music remains substantially darker than in the saved rig. Changing the scale alone cannot correct both.

### Saved control

Open **The Music Room — Lighting Calibration** (project 21, scene 260). It is an independent copy of Environment Review (20/259). The copy audit verified remapped references, independent IDs and separate files with matching contents. Each project has 1,301 nodes, 2,531 components, 1,205 drawable placements, 132 materials, three shaders, 101 textures and one HDR. All six previous room fingerprints matched R2.8.0. Four Chrome runs checked both projects in forward and reverse camera order. All three 1400 × 1050 Output views matched the archived baseline byte for byte. All seven fingerprints remained unchanged after the trials.

The saved scene keeps the photographic mirror, assigned HDR at zero lighting intensity, no probe and the original cameras. Of 22 lights, 19 remain disabled. There is no hall or window source. All three active lights cast shadows and use RGB (1, 0.946, 0.883) times the gain below. The [archive](../tests/performance/rendering-r3.1.json) includes every light and transform.

| Saved source | Position in metres | Gain | Falloff or cone |
| --- | --- | ---: | --- |
| Entrance point | 0.889, 2.083, 2.2905 | 0.96 | 1 + 0.08d + 0.084d² |
| Above partition point | −1.895, 2.733, 0.26 | 0.69 | 1 + 0.08d + 0.22d² |
| Passage spot | −2.145, 1.593, 2.49 | 0.46 | 6 m range, 65° inner and 115° outer |

### Calibration trials

The [neutral WebGPU reference](../tests/rendering/lighting-reference.mjs) uses a white 400π lm point and a front-facing, 18% gray, roughness 1, nonmetallic PBR surface. Linear float readback gave 100, 25, 6.25 and 1.5625 lx at 1, 2, 4 and 8 m. At 1 m the shared direct lighting function returned 0.055004 diffuse and 0.003183 specular. Both followed inverse square within 0.000001 absolute error. This checks the proposed input and existing BRDF. R3.2 still needs end-to-end light packing and shader tests.

The room trials replace only the entrance light's response in memory. Assume full power and 40%, 60% or 80% transmission of two 1,500 lm bulbs. One isotropic point divides transmitted lumens equally between hemispheres, giving 600, 900 or 1,200 lm each. Incident input before visibility and cosine is transmitted lumens divided by 4π × max(d², 0.05²) × reference lux. The [test build](../tests/performance/run-lighting-calibration.mjs) adds the near-field clamp. The 3000 K [Kang 2002 approximation](https://colour.readthedocs.io/en/latest/_modules/colour/temperature/kang2002.html) uses xy (0.43658, 0.40417), converted to linear sRGB at unit luminance. Lens, display conversion, neutral white balance and material gains stay fixed. Both 3000 K adjoining-room proxies retain their saved artistic colors and strengths. Their actual flux is unknown.

The saved point sits about 13 cm below the fixture bottom. The measured 13-inch bowl remains opaque. Its diameter does not establish the optical radius, transmission or distribution. The tilted fourth camera looks up from the entrance solely to inspect the bowl. A fixed 3,190-pixel mask comes from hiding the bowl once under saved lighting. Reusing it keeps saturated pixels in the sample even when they match the ceiling.

### Results

Values are mean 8-bit RGB channel levels before WebP compression. Score detail uses spatial standard deviation in parentheses. The foot patch includes surrounding carpet. Clipping means at least one channel reached 255. The [capture script](../tests/performance/lighting-calibration.mjs) defines the rectangles. These are display comparisons, with no conversion from photographs to lux.

| Original textures | Piano wall | Piano shadow | Score (detail) | Carpet / foot | Bowl clipped |
| --- | ---: | ---: | ---: | ---: | ---: |
| Saved rig | 158.5 | 59.9 | 216.8 (37.1) | 89.9 / 46.2 | 14.9% |
| Saved fixture alone | 103.1 | 31.4 | 161.5 (27.6) | 68.5 / 32.8 | 9.2% |
| 1,200 lm alone | 52.5 | 31.4 | 71.6 (11.9) | 30.3 / 16.1 | 49.4% |
| 1,800 lm alone | 57.3 | 31.4 | 81.9 (13.7) | 38.4 / 20.5 | 50.2% |
| 2,400 lm alone | 62.1 | 31.4 | 92.1 (15.4) | 45.0 / 24.2 | 50.5% |
| 1,800 lm + upper | 107.6 | 53.5 | 114.8 (19.5) | 63.3 / 28.7 | 50.4% |
| 1,800 lm + passage | 62.5 | 37.9 | 104.9 (17.8) | 51.0 / 30.8 | 50.5% |
| 1,800 lm + both | 112.7 | 59.9 | 137.8 (24.0) | 71.8 / 37.2 | 50.8% |

- **Piano and map (IMG_6756 and IMG_6757).** Upper spill contributes most to the piano wall. Passage spill helps the table foot. The hard piano silhouette and dark carpet under the table remain more pronounced than in the photographs.
- **Entrance (IMG_6763 and supplementary IMG_6762).** The orange hotspot at the mirror and door is much stronger than in either photograph. At 1,800 lm alone, changing the reference from 50 to 100 to 200 lx/unit reduces score brightness from 112.2 to 81.9 to 66.3. The mirror-wall patch still clips in 100%, 100% and 88.8% of pixels respectively. Keep the numerical scale fixed while testing white balance, fixture distribution and indirect fill separately.
- **Clean control.** A separate browser substitutes flat #808080 for the piano wall, window wall, hall plaster and two carpet textures. Under saved lighting, disabling shadows raises the clean piano shadow from 60.8 to 108.5 and the table foot from 56.3 to 65.9. The hard shadow persists without photographic shading when shadows are enabled. Changing albedo also changes reflectance, so the original versus clean difference cannot quantify baked shadow strength. All direct lights off retains legacy ambient where applicable.

### Repeat the review

With the original local projects, editor API on port 3000 and Chrome WebGPU available, run the following from the repository root. Use an empty output directory for a new review.

```sh
node tests/performance/run-environment-baseline.mjs /tmp/r31-review/base --calibration
node tests/performance/run-lighting-calibration.mjs /tmp/r31-review
node tests/performance/lighting-calibration-results.mjs /tmp/r31-review
```

Open the generated index.html to compare 14 settings across two texture sets and four views. The optional Photo selection reads local photo-1.jpg, photo-2.jpg and photo-3.jpg in camera order. Private photos and captures stay outside Git. All trials are temporary and the harness verifies that restoring the rig reproduces all four saved frames. Run `node tests/performance/lighting-calibration-results.mjs` without arguments to check the archived metrics offline.

## R3.2 — Physical direct lights

### Authoring and compatibility

Select a Light in the Inspector and set **Lighting Mode** to **Physical**. Point and spot lights use **Luminous Flux (lm)** and **Source Radius (m)**. Directional lights use **Illuminance (lx)**. Enable **Use Temperature** for the Kelvin field. Start with white Color for a calibrated light. Tint and the existing Intensity animation each multiply the output once. Alpha is preserved.

New and older lights default to Legacy. Default physical fields are omitted from Light descriptors. Switching modes retains attenuation coefficients, cone settings and physical values. The mode is authoring-only. Inactive tracks retain their keys. Switching back to Legacy restores the attenuation controls and their animation channels. The temperature checkbox is a discrete live boolean. The four numeric fields have separate animation tracks and live placement values. The companion game-server clip validator must include these channels before saving new clips. No database migration is needed.

The [field domains](../src/Properties/Animation.ts) cap lumens and lux at 100 million, radius at one million metres, and temperature at 1000–40000 K. These are numerical limits. The maximum absolute physical RGB tint after animation is 10¹². Larger legacy animation products retain the last valid output. Zero flux always gives zero direct light. Even at the 1° minimum outer angle and 1 cm minimum effective radius, peak incident channels stay below 4 × 10²⁶ in renderer units. This leaves float32 headroom for material response. Probe storage retains its existing half-float clamp.

### Rendering and tests

[Photometry](../src/Renderer/Photometry.ts) caches the cone, normalized linear RGB and scaled output on each placement. Temperature uses the [Kang fit](https://colour.readthedocs.io/en/latest/_modules/colour/temperature/kang2002.html) from 1667 to 25000 K with approximate reciprocal-temperature interpolation to the endpoint chromaticities. The scale remains **100 lx per linear incident unit**. The R3.1 card and room sweep support retaining a stable reference while R4 addresses exposure. This does not compensate for the single-point fixture's entrance hotspot.

The 2,224-byte light buffer keeps 64-byte local light records. One former padding word at point byte 52 or spot byte 60 stores the squared effective radius. Zero selects Legacy. Active records overwrite this word on reuse. Directional color is scaled on the CPU. Scene, Output and linear probe capture share the same shader code. The change adds no targets, bindings, shadow textures or material variants. Source radius limits close-range brightness only. It does not soften shadows.

[CPU tests](../tests/rendering/photometry.test.mjs) integrate spot flux and check temperature luminance. [WebGPU tests](../tests/rendering/physical-lights.mjs) feed packed records through both production lighting loops, with controlled visibility and float32 readback. They check 20 cases per model including distance, the near limit, zero, grazing, visibility, tapered range, hard and soft cones, a high-output narrow cone and directional invariance. The tolerance is 0.1% relative or 0.0001 lx absolute. The room copy retains its saved Legacy rig. Physical trials use a temporary white 1,800 lm entrance point at 3000 K plus the two saved spill lights.

### R3.2 room measurements

The [archived results](../tests/performance/rendering-r3.2.json) cover Chrome 159 on Metal 3 at 1400 × 1050. Each camera and lighting condition has 21 GPU samples, 30 playback warmups and 180 or 360 overlapping frame intervals in both orders. One reverse 360 run exceeded the browser harness timeout. Only the completed isolated retry is included. The table gives ranges across the 12 camera runs per condition. Timings are in milliseconds.

| Condition | GPU p95 | Host p95 | Callback p95 | End drain |
| --- | ---: | ---: | ---: | ---: |
| Saved | 13.83–15.60 | 1.5–4.7 | 16.7–16.8 | 8.3–15.1 |
| Physical | 13.30–15.53 | 1.4–4.9 | 16.7–16.8 | 7.5–18.4 |
| Physical with prepared piano probe | 13.89–15.86 | 1.7–2.5 | 16.7–16.8 | 8.5–12.8 |

No steady interval exceeded 25 ms. One physical run drained in 18.4 ms without a consistent increase in the longer runs. The probe met the budget here, though prior R2 runs missed it. The physical versus saved GPU p95 increase exceeded 0.50 ms once each at the map and entrance in the forward 360 run. Neither increase repeated in reverse order.

All nine image hashes repeated across orders. The three saved views matched R3.1. All seven projects retained their fingerprints. Each steady frame had 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes. No steady shadow rebuilds were recorded. Resident environment memory stayed at 17,088,496 bytes without the probe and 21,282,816 bytes with it.

**Mode branch.** The first alternating comparison showed increases above 0.50 ms at the piano and entrance. The archived repeat reverses both camera and pipeline order. It compares the production shader to the same shader with both physical falloff branches removed, using 21 samples per pipeline per view. All saved pixels matched. Forward GPU frame p95 differences were −1.77, +0.98 and −0.20 ms in camera order. Reverse differences in the same camera order were −0.46, −0.92 and +0.79 ms. No increase above 0.50 ms held across both orders. Retain the shared pipeline and monitor the spread.

**Shadow cost.** Changing flux, tint, temperature and radius together left cached depths intact. The 15 cm table test rebuilt both six-face point shadows and the spot shadow. The 3,594 draws include 3,341 additional draws, consistent with 257 caster runs across 13 views. The move required 768 buffer writes totaling 199,796 bytes, matching R2.6.8. GPU p95 was 16.45 ms versus the earlier 16.06 ms, host p95 was 2.8 ms and queue drain was 10.8 ms. This leaves little margin for R3.3. The counter measures the return from the full excursion to the starting pose. The image returned to its original hash after release.

### Reproduce R3.2

Use Node 24 and the sibling game-server checkout with the four Light clip rules. The saved-project comparisons require Chrome WebGPU, the calibration database and the local API on port 3000. The history suite creates a separate disposable test database. Run timing checks without other browser tests competing for the GPU.

```sh
node --test tests/animation*.test.mjs
npm run test:hdr
npm run test:properties
npm run test:scene-history
npm run test:inspector
node tests/rendering/run.mjs
node tests/performance/run-environment-baseline.mjs /tmp/r32-review/base --calibration
node tests/performance/run-environment-playback.mjs /tmp/r32-review --physical
node tests/performance/run-night-edits.mjs /tmp/r32-review --physical
node tests/performance/physical-light-results.mjs /tmp/r32-review
```

For the offline archive check, run `node tests/performance/physical-light-results.mjs` without a directory.

## R3.3 — Shadow update cost

### Local shadow changes

Point shadows used to redraw all six faces whenever any caster changed. The spot map also redrew for changes outside its cone. Both passes rewrote the projection matrices on these redraws. In the R3.2 room, one moving table produced 13 depth passes of 257 caster runs each.

The [caster cache](../src/Renderer/RenderPasses/ShadowCasterCache.ts) tracks a visibility mask per casting instance per local light. It extracts six inward planes from each uploaded projection using WebGPU clip depth 0 to w. Testing against the local mesh bounds after transforming each plane handles rotated, mirrored and sheared placements. The guard band uses the magnitude of the matrix terms before cancellation. Uncertain geometry stays eligible. The spot test uses the shadow map's square frustum, which conservatively contains the cone.

- When a matrix changes, invalidate the union of the old and new masks. A vacated face gets a depth clear even if it has no remaining casters. Removal uses the saved mask. Replacing geometry or changing a batch's caster count conservatively invalidates the old and new coverage of that batch.
- Rebuild each affected layer with all its current casters. Preserve GPU instance indices and split runs at holes. The filtered runs survive motion within the same faces. If a non-caster shifts the GPU indices, rebuild the range list before its next use without invalidating unchanged depth.
- Projection or owner changes rebuild the complete local map. Caster edits reuse the matrix buffers. A failed submission invalidates cached local depths so the retry cannot reuse work that never reached the GPU. Probe capture retains the viewport's slot assignments.
- Directional cascades keep their per-view GPU receiver fitting. Their projections depend on visible depth. The local cache adds no GPU targets or bindings. The room still allocates 16 MiB of local depth. CPU storage includes one mask byte per caster per local light, filtered ranges and 384 bytes of planes per shadow view in addition to the existing float32 matrix snapshots.

[Cache tests](../tests/rendering/shadow-cache.test.mjs) cover boundary crossings, empty layers, geometry replacement, sparse instance ranges and conservative fallback. [Layer checks](../tests/rendering/shadow-layers.mjs) exercise ownership, projection changes and both timestamp endpoints when only one cube face changes.

### R3.3 room measurements

The [recorded trials](../tests/performance/rendering-r3.3.json) use the same Music Room, physical lamp and 15 cm table excursion as [R3.2](#r32-room-measurements). The draw and upload counts measure the return to the starting pose. The timing samples cover motion.

| Moving table | R3.2 | R3.3 |
| --- | ---: | ---: |
| Local shadow layers redrawn | 13 | 5 |
| Shadow draws | 3,341 | 913 |
| Total draws | 3,594 | 1,166 |
| Buffer writes | 768 | 755 |
| Bytes uploaded | 199,796 | 198,964 |
| GPU frame p95 | 16.45 ms | 15.27 ms |
| Host p95 | 2.8 ms | 3.0 ms |
| Queue drain | 10.8 ms | 10.6 ms |

Point light 1 redrew −Y and −Z (90 and 236 runs). Point light 2 redrew +X and −Y (183 and 143 runs). The spot map used 261 runs because filtering can split a batch. Total shadow draws fell 73%. Reusing all 13 projection matrices saved 832 bytes per move. The moving callback p95 was 16.7 ms with no interval above 25 ms. The GPU improvement is a single comparison. Host p95 rose by 0.2 ms and remained below 5 ms.

All 16 first-frame PNG comparisons matched forced, unculled redraws. Each camera covered three offsets, hiding the table and restoring it. Hiding and restoring affected 11 layers because batch counts changed. An interrupted frame forced all 13 layers to rebuild on retry. Unchanged repeats submitted no local shadow draws.

Across forward and reverse 180- and 360-frame runs, all nine image hashes matched R3.2 and all seven project fingerprints stayed unchanged. Steady frames retained 253 draws and 755 writes totaling 198,964 bytes. GPU p95 ranged from 11.27 to 15.99 ms for saved lighting, 10.62 to 15.47 ms for physical lighting and 12.98 to 15.79 ms with the probe. Host p95 peaked at 2.7 ms. Callback p95 was 16.7–16.8 ms with no intervals over 25 ms. Queue drain ranged from 6.7 to 13.6 ms.

Several 360-frame GPU p95 samples exceeded the matching R3.2 result by more than 0.50 ms. None repeated for the same camera and mode in the other order. Both 180-frame runs were faster throughout. With unchanged steady draw counts and no local shadow redraws, these results support the motion optimization but do not establish a steady playback speedup.

### Reproduce R3.3

Use the [R3.2 setup](#reproduce-r32) and a fresh output directory. Run the browser tests sequentially.

```sh
node --test tests/rendering/shadow-cache.test.mjs
node tests/rendering/run.mjs
node tests/performance/run-environment-playback.mjs /tmp/r33-review --physical
node tests/performance/run-night-edits.mjs /tmp/r33-review --shadows
node tests/performance/physical-light-results.mjs /tmp/r33-review
```

Verify the archive offline with `node tests/performance/physical-light-results.mjs --shadows`.
