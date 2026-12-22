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
| `sourceRadius` | 0.05 m, finite and nonnegative | Local near-field regularization. R3.4 evaluates finite shapes separately. |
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
- [x] **R3.4 — Finite emitters.** Compare the current point, a finite approximation and an area source at equal emitted flux. Evaluate shape, orientation, near-field behavior, sampling cost and reflected highlights before choosing a representation.
- [x] **R3.5 — Soft shadows.** Evaluate filtering and contact hardening per light type. Check grounding at the stand and stool, softening behind the piano, bias, leaks and motion at the blinds.
- [x] **R3.6 — Contact and occlusion.** Compare no AO, SSAO and GTAO on clean surfaces. Isolate contact shadows. Inspect thin edges, halos, double darkening and temporal stability. Keep ceiling bounce and adjoining-room spill separate.
- [x] **R3.7 — Room review.** Repeat three views, camera sweeps, moving table, runtime edits and resource checks. Record quality defaults, regressions, deferred decisions and remaining R4 and R6 work.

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

### Future work — Static scene objects

Implemented in [R6.1](rendering-r6.md#r61--static-scene-objects) and [R6.2](rendering-r6.md#r62--static-shadow-caching). The original proposal called for an opt-in **Static** setting for objects such as walls that are expected to stay fixed in world space during playback. Keep existing objects movable by default. Evaluate two savings independently.

- **CPU checks.** Track changes when they occur so fixed casters can skip repeated transform comparisons for unchanged lights.
- **GPU draws.** R3.3 still redraws every caster in each affected layer. For a fixed local light, test caching static depth per layer. When the table moves, restore that depth in the affected layers and draw all movable casters there. This should remove the previous table shadow while retaining the walls.

Invalidate affected data on edits, ancestor motion, reparenting, geometry or casting changes and light projection changes. If animation or a script moves a static object, fall back to movable handling and clear stale coverage. Compare CPU time, shadow draws, GPU time, extra memory and depth copy cost against the R3.7 moving-table and stationary controls. Require first-frame agreement with full redraws.

Consider reusing the mobility information for spatial indexing, batching and R6 bake eligibility. Keep bake participation independently selectable.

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

## R3.4 — Finite emitters

### Comparison design

The [comparison shaders](../tests/performance/finite-emitter.mjs) run only in the isolated benchmark. The shipping point path is the control. Both trial shapes use a 0.1651 m radius from the measured 13-inch bowl. This is a size assumption. The diffuser's effective luminous area and angular distribution are unknown.

| Model | Distribution and distance | Material response |
| --- | --- | --- |
| Physical point | Isotropic Φ/(4π), inverse square with the existing 5 cm floor | Current Lit and PBR |
| Sphere approximation | Same intensity, center cosine, inverse square limited at the bowl radius | Add min(1, R²/d²)/4 to each GGX squared width, capped at one. Retain the broad Lit lobe. |
| Two-sided disk | Uniform Lambertian emission, half the flux per face. Each sample has intensity Φ × abs(cos θ)/(2πN) towards the receiver. | Evaluate the existing Lit or PBR response separately for each direction, including the receiver cosine. |

The sphere broadening is a heuristic. It cannot illuminate a receiver whose horizon hides the center but exposes the rim. The disk uses paired opposite offsets in equal-area rings with a fixed world orientation. Evaluate 8 and 32 samples with the disk horizontal. Rotate the 32-sample disk 90° as an orientation control. All models share one center shadow lookup and the existing point map. This isolates source shape from the R3.5 visibility comparison.

### Linear checks

The [GPU scan](../tests/performance/emitter-scan.mjs) uses a neutral 4π lm source. Summing the measured far-field intensity over 160 equal solid angles at 100 m recovered 12.5664 lm for all four models. For an axial receiver normal to the disk, integrating the two cosine factors gives 2/(d² + R²) lux. The following values are before display conversion.

| Distance | Point | Sphere approximation | Disk 8 | Disk 32 | Analytic disk |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 cm | 400 | 36.69 | 4.79 | 17.36 | 73.10 |
| 5 cm | 400 | 36.69 | 48.62 | 64.72 | 67.21 |
| 16.51 cm | 36.69 | 36.69 | 36.36 | 36.67 | 36.69 |
| 1 m | 1 | 1 | 1.947 | 1.947 | 1.947 |

At close range even the innermost samples miss the bright area directly over the receiver. At 1 m the disk is nearly twice as bright on axis and dark edge-on. The sphere is orientation independent. Matching flux does not match wall or floor illuminance.

The [independent reference](../tests/performance/emitter-results.mjs) integrates a white metallic GGX receiver with 1,024 radial strata and 128 azimuths. Halving the rings and using 96 azimuths changed each sample by less than 0.1%. The scan sweeps ±20° in 0.25° steps at 1 m. Values below are linear specular response.

| Model | Peak at roughness 0.12 | Absolute peak angle | Peak at roughness 0.40 |
| --- | ---: | ---: | ---: |
| Point | 383.75 | 0° | 3.11 |
| Sphere approximation | 11.33 | 0° | 2.46 |
| Disk 8 | 98.14 | 3.25° | 4.85 |
| Disk 32 | 33.58 | 1.75° | 4.86 |
| Integrated disk | 22.65 | 0° | 4.86 |

The smooth disk develops separate peaks. Its 32-sample center falls to 18.38 while its brightest sample overshoots the reference peak by 48%. The rough disk is much more forgiving. At 32 samples its summed absolute error divided by the summed reference is 0.51%, compared with 26.06% on the smooth receiver. The point and sphere have different directional distributions, so the disk curve is a shape comparison for them.

### R3.4 room measurements

The [room run](../tests/performance/emitter-room.mjs) used the calibration copy at 1400 × 1050 with the same 1,800 lm, 3000 K fixture, both spill lights, dark hall and window, zero HDR intensity and no probe. All three point images matched R3.3. All seven project fingerprints were unchanged. The [archive](../tests/performance/rendering-r3.4.json) includes image hashes, patch differences, timing samples summarized by pass and the linear scans.

The horizontal disk concentrated light on the floor and darkened the wall behind the piano. Turning the disk vertical brightened the wall and music dramatically. Compared with the point, the mean absolute difference in the largest RGB channel in the score patch was 26.63 levels for the horizontal disk and 52.86 for the vertical one on a 0–255 scale. The piano shadow patch stayed unchanged. The horizontal 8- and 32-sample disks differed by only 0.02, 0.04 and 0.17 levels on average across the three frames. Those averages hide the smooth-metal failure. The sphere changed just 60, 7 and 339 pixels respectively by at least eight levels.

Each view used 32 warmup frames followed by 21 interleaved GPU samples per variant. Both camera and pipeline order reversed on the second pass. No local shadow map rebuilt during timing. These are comparative GPU frame measurements on Chrome 159, Metal 3. They do not measure overlapping playback, motion or queue drain.

| GPU frame p95 in ms | Piano | Map | Entrance | Runs over 16.67 ms |
| --- | ---: | ---: | ---: | ---: |
| Point | 12.32 / 15.01 | 13.37 / 16.58 | 13.44 / 15.20 | 0 of 6 |
| Sphere approximation | 13.04 / 15.53 | 14.81 / 14.75 | 14.03 / 14.62 | 0 of 6 |
| Disk 8 | 19.14 / 18.68 | 19.60 / 16.71 | 18.22 / 18.09 | 6 of 6 |
| Disk 32 | 27.53 / 27.39 | 27.26 / 26.87 | 27.33 / 27.00 | 6 of 6 |

### Representation decision

**Keep the existing physical point for R3.5.** Both sampled disks exceeded the frame budget in every trial before adding soft visibility. The sphere fit the budget but added 0.72 and 0.52 ms at the piano across orders for little visible gain. The comparison includes the extra shader branch and visibility work at the horizon. The prototypes add no production shader variants, bindings, textures or serialized fields.

For future finite fixtures, keep emitter geometry separate from the existing near-field clamp. Use an explicit shape, physical dimensions, transform orientation and a documented front/back flux split. The measured bowl does not establish a 50/50 split. Revisit analytic disk integration or a precomputed approximation against the same smooth-metal and close-range controls before exposing an area light. R3.5 should vary shadow softness independently while holding direct light fixed. Check moving contacts, thin edges and the blinds there.

### Reproduce R3.4

Run the [offline checks](../tests/performance/emitter-results.mjs) with `node tests/performance/emitter-results.mjs`. For fresh measurements use the [R3.2 setup](#reproduce-r32) and run the following sequentially.

```sh
node tests/performance/run-emitter-scan.mjs /tmp/r34-review
node tests/performance/run-emitters.mjs /tmp/r34-review
node tests/performance/emitter-results.mjs /tmp/r34-review
```

Open `/tmp/r34-review/index.html` to compare the fifteen local captures with a split slider and inspect the two highlight curves. The review page uses local files and needs no running server.

## R3.5 — Soft shadows

### Filter comparison

The [trial shaders](../tests/performance/soft-shadow.mjs) change visibility only. The R3.4 physical point, material response, projection matrices, caster selection, depth bias, range fade and cascade blending stay in place. The test build declares the existing nearest sampler as non-filtering so WebGPU permits raw depth reads from a cube. The shipping renderer and saved Light properties are unchanged.

- **Control.** Point lights use five bilinear depth comparisons with receiver-plane correction. Spot and directional lights use one bilinear comparison per map.
- **Fixed.** Nine bilinear comparisons sample a three-texel radius, including the center. The four inner diagonal taps and four outer axial taps remain fixed in shadow space. No frame jitter or history.
- **Contact hardening.** Five raw depth reads estimate the mean blocker depth. Nine comparisons filter the result. Local lights use a world-space radius R × (receiver distance − blocker distance) / blocker distance. Test R = 5 cm and 16.51 cm independently of the photometric clamp. The larger value uses the measured bowl as a proxy. Applying it to both adjoining-room sources is a stress test. Their actual dimensions are unknown.
- **Projection.** Convert cube depth from face distance to radial distance. Compare offset rays against the receiver plane. The point filter keeps a one-texel floor. Spot uses the perspective projection and active range. Directional uses orthographic depth per cascade with an assumed angular radius of 0.00465 radians. The projected spread there is blocker separation times the tangent of that angle, approximated by the angle. Projected taps correct for the surface slope. All three filters shrink at grazing incidence and cap the adaptive search and filtering radii at four texels. Beyond that limit the result cannot represent further growth of the penumbra.

### Controlled WebGPU edges

The [edge scan](../tests/performance/shadow-edge.mjs) supplies known depths in a 512² cube, 1024² spot and 1024² cascade. The receiver is two metres away, normal to the light. Local projections span 90° and the cascade spans four metres. Sample 129 positions one millimetre apart across a straight boundary. Width is the distance between the first samples reaching 10% and 90% visibility.

| Light | Control | Fixed | Adaptive at 1 cm gap | At 10 cm | At 1 m | At 1.5 m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Point, 16.51 cm | 15 mm | 41 mm | 13 mm | 13 mm | 57 mm | 57 mm |
| Spot, 16.51 cm | 3 mm | 21 mm | 3 mm | 15 mm | 29 mm | 29 mm |
| Directional | 3 mm | 21 mm | 3 mm | 3 mm | 7 mm | 11 mm |

The 5 cm spot measures 5 mm at a 10 cm gap. At 1 m both local radii hit the four-texel cap. All edge profiles were monotone, centered at 50% visibility and fully lit on the clear side. Coplanar surfaces stayed lit.

**Bias and thin edges.** At 2 m, the comparison bias alone corresponds to approximately 0.079 mm for point, 0.159 mm for spot and 0.8 mm for directional in these projections. A 0.1 mm gap registered only for point, 0.5 mm also registered for spot and 1 mm registered for all three. These preprojected depths exclude raster slope bias and do not predict the exact contact gap on oblique geometry.

With a two-texel strip 1 cm above the receiver, fixed filtering admitted 53.3% light at its center on all three maps. Adaptive visibility was 11.1% for point and zero for spot and directional. Control visibility was 20%, zero and zero respectively. At a 1 m gap the adaptive center admitted 66.7% for both local maps and 15.4% for directional. A distant thin blocker covers less of an extended source. These measurements characterize the filters. A ray-traced comparison remains open.

### R3.5 room measurements

The [room comparison](../tests/performance/soft-room.mjs) holds the physical fixture at 1,800 lm and 3000 K with both adjoining-room sources, the hallway and window dark, zero HDR intensity and no probe. The three control images matched R3.3 byte for byte. Use the paired control for timing because the GPU clock varies across sessions.

The following GPU frame p95 ranges cover all three 1400 × 1050 cameras in both orders on Chrome 159, Metal 3. Each view had 30 warmups followed by 21 interleaved samples per variant. No static local shadow map rebuilt during timing. These are isolated GPU samples. No candidate was promoted to playback testing.

| Night rig | GPU frame p95 | Runs above 16.67 ms |
| --- | ---: | ---: |
| Current | 13.89–15.47 ms | 0 of 6 |
| Fixed | 17.96–19.40 ms | 6 of 6 |
| Adaptive, 5 cm | 22.68–25.49 ms | 6 of 6 |
| Adaptive, 16.51 cm | 24.12–26.28 ms | 6 of 6 |
| Adaptive, both points only | 22.74–23.86 ms | 6 of 6 |
| Adaptive, spot only | 15.14–16.65 ms | 0 of 6 |

**Piano and contacts.** Fixed filtering diffused the outline behind the piano most strongly but also washed out parts of the stand's thin shadow. Adaptive filtering retained a more distinct upper outline and softened the lower diagonal shadow. In the piano-wall crop, 1,391 pixels changed by at least eight levels in one or more channels under fixed filtering, compared with 57 under 16.51 cm adaptive. This crop includes several surfaces. The counts measure change, not quality.

In the stand crop, 2,247 pixels brightened by at least eight levels in average RGB with the fixed kernel, 1,882 with the large adaptive kernel and 1,019 with the small one. The adaptive result retained visible contacts but still brightened the shadow between the legs. The stool shadow stayed attached in the map view. Its small-radius adaptive crop changed by an average of 0.59 levels in the largest channel, versus 1.93 for fixed. Spot-only adaptive filtering changed just six stand pixels and zero stool pixels by eight or more levels in any channel.

**Blinds and clipping.** Move the piano camera horizontally from −6 to +6 cm in 2 cm steps, then return to center. In the night rig, every tested filter matched its corresponding control crop exactly at each pose. The sweep shows no added instability there. That crop contains no changed shadow boundary, so it cannot establish stability at a moving penumbra. The mirror-wall patch still clipped at least one channel in all 12,350 pixels under every local filter. Retain the R4 exposure review.

**Directional diagnostic.** An isolated browser substituted a single white directional light with direction to the light (0.36, 0.48, 0.8). This exercises the actual cascade fitter and blend in the piano view. It is a diagnostic with no spill lights and makes no claim about the nighttime room. Forward / reverse GPU frame p95 was 8.00 / 9.63 ms for control, 12.26 / 13.96 ms for fixed and 15.20 / 14.94 ms for adaptive. The adaptive filter preserved a sharper outline on the wall than the fixed kernel. It cost 5.31–7.21 ms extra in this single-light case. The blinds crop again matched control throughout. Both rigs reproduced every repeated pose and the return to center exactly in that crop.

### Filter decision

**Keep the existing filters for R3.6.** Fixed filtering weakens contacts. Adaptive filtering preserves more contact detail, but the point-light cost alone exceeds the frame budget. The spot-only trial stayed inside the budget with as little as 0.024 ms to spare and changed little of the target areas. The directional result leaves little room for additional lights. These measurements do not justify new Light properties, a default quality change or an extra production shader variant.

If revisited, first reduce point blocker searches in fully lit and fully shadowed areas. Test narrow blockers at the search boundary before relying on early exits. Compare temporal stability across moving shadow boundaries, cascade transitions and cube seams. Retain the moving-table test before shipping a quality mode. Keep contact occlusion and indirect fill separate from source softness.

### Reproduce R3.5

The [archive](../tests/performance/rendering-r3.5.json) contains measured profiles, patch changes, timing summaries and image hashes. All seven project fingerprints matched before and after each room run. Verify the archive with `node tests/performance/soft-shadow-results.mjs`. For fresh measurements use the [R3.2 setup](#reproduce-r32) and run sequentially.

```sh
node tests/performance/run-shadow-edge.mjs /tmp/r35-review
node tests/performance/run-soft-shadows.mjs /tmp/r35-review
node tests/performance/run-soft-shadows.mjs /tmp/r35-review --directional
node tests/performance/soft-shadow-results.mjs /tmp/r35-review
```

Open `/tmp/r35-review/index.html` to compare the filters, step through the blinds crops and inspect the visibility profiles for each light and blocker gap. The room captures are local review files. The numerical profiles use linear GPU readback before display conversion.

## R3.6 — Contact and occlusion

### Lighting controls

The [room trials](../tests/performance/occlusion-room.mjs) use the same physical entrance point at 1,800 lm and 3000 K, existing shadow filters and both adjoining-room lights. The window and hall stay dark. The trials add no ceiling bounce or probe. The saved HDR stays at zero in the night control. A separate 0.12 HDR diagnostic supplies measurable indirect light to PBR surfaces. This environment is a test input and does not model ceiling bounce.

Use the [R3.1 texture substitutions](../tests/performance/clean-surfaces.mjs) for both carpets, the piano and window walls and hall plaster. Compare against the unchanged textures in a separate browser. Each comparison uses its own control. Replacing albedo changes reflectance, so cross-surface differences cannot isolate baked occlusion.

The [test shaders](../tests/performance/occlusion-shader.mjs) read existing view-space positions at full resolution. They add no history buffers, blur or random jitter. They are experimental variants of the deferred combine pass.

- **Control** retains material AO and shadow maps, with no additional screen-space effect.
- **SSAO** samples a 12-tap spiral and estimates obscurance from the receiver cosine, weighted by distance.
- **GTAO** integrates visible cosine-weighted arcs on three view-aligned slices, searching both sides twice. The 24-tap version uses four slices and three steps per side. Both normalize by the unobstructed arcs.
- **AO composition** uses a 16 cm reach, a 64-pixel radius limit and 3 mm bias. Missing and off-screen samples leave visibility open. The lower of material and screen visibility affects diffuse environment light. Legacy Lit uses the estimate on its constant ambient term. Direct light, specular and spill gains stay unchanged.
- **Contact only** takes eight steps over at most 12 cm toward the physical point. A hit must sit above the receiver plane and 3–25 mm in front of the ray in view depth. Fade the last 40% of the ray. Take the lower of map and ray visibility to avoid multiplying two estimates of the same shadow. Neither spill light receives this extra shadow. No trial stacks contact shadows with screen AO.

### R3.6 results

The [archive](../tests/performance/rendering-r3.6.json) contains the image hashes, patch measurements, camera sweep, edge profiles and timings. The three original night controls matched R3.3. Both timing orders reproduced all 15 clean HDR images. All seven project fingerprints remained unchanged.

**Grounding and double darkening.** In the map camera's table-foot patch, every AO variant left the night image identical to its control. PBR had no environment light to occlude. Legacy Lit surfaces elsewhere still responded through their ambient term. With the diagnostic HDR, the table-foot patch averaged 66.01 on clean surfaces and 54.63 on original surfaces before adding screen effects. The table gives decreases in mean display RGB on a 0–255 scale, relative to each variant's own control.

| Technique | Clean foot | Original foot | Clean stool | Clean stand, piano view |
| --- | ---: | ---: | ---: | ---: |
| SSAO 12 | 0.446 | 0.392 | 0.636 | 0.338 |
| GTAO 12 | 0.206 | 0.174 | 0.370 | 0.319 |
| GTAO 24 | 0.324 | 0.267 | 0.563 | 0.400 |
| Contact 8 | 0.072 | 0.072 | 0.003 | 0.046 |

The AO variants darken already shaded photographic surfaces as well as clean ones. Taking the lower visibility prevents compounding the material AO channel but cannot remove shadows in albedo. The clean piano-view wall control stayed unchanged. The contact pass made little difference at the feet, yet produced a dark border along the entrance mirror frame. Its largest channel difference in the clean night entrance view reached 208 levels. The wall patch beside the mirror stayed unchanged. Treat the border as a risk of excessive darkening around depth discontinuities.

**Thin edges and halos.** The [synthetic WebGPU scan](../tests/performance/occlusion-edge.mjs) used the same shader functions on a plane at 1 m with 256 pixels per metre. Flat, missing and 50 cm nearer samples caused no darkening. A 2 cm step reduced visibility to a minimum of 0.759 for SSAO, 0.957 for GTAO 12 and 0.862 for GTAO 24. SSAO spread darkening out to 26 pixels from the edge, compared with 9 and 17 pixels for the two GTAO variants. These widths describe the measured footprint at a visibility threshold of 0.999. They do not establish a physically correct halo width.

A two-pixel strip exposed gaps. GTAO 12 missed the first three adjacent pixels and GTAO 24 missed the first. The eight-step contact ray alternated between open and fully shadowed samples as the ray stepped over the strip. This predicts aliasing on thin geometry even though repeated frames are deterministic.

**Motion.** Under the clean HDR control, shift the piano camera horizontally from −6 to +6 mm in 2 mm steps, then return to center. All 40 full-frame repeats were identical and all five center crops returned exactly. Mean darkening at the stand ranged from 0.319 to 0.355 for SSAO, 0.309 to 0.327 for GTAO 12, 0.387 to 0.410 for GTAO 24 and 0.045 to 0.046 for contact. Contact left the blinds patch unchanged. The changing crop includes different surface points, so these averages do not rule out shimmer in motion.

### GPU cost and decision

Chrome 159 on Metal 3, clean surfaces, 1400 × 1050, HDR intensity 0.12. Each view used 30 warmups and 21 interleaved GPU samples per variant. Reverse camera and pipeline order for the second run. No static local shadow maps rebuilt. These are isolated GPU frame timings with a matched control. They do not measure overlapping playback or the zero-HDR fast path.

| Technique | GPU frame p95 across all views | Over 16.67 ms |
| --- | ---: | ---: |
| Control | 13.89–14.94 ms | 0 of 6 |
| SSAO 12 | 16.58–17.89 ms | 5 of 6 |
| GTAO 12 | 17.89–19.79 ms | 6 of 6 |
| GTAO 24 | 20.71–22.22 ms | 6 of 6 |
| Contact 8 | 15.07–18.29 ms | 5 of 6 |

**Keep the existing renderer for R3.7.** The gains at the feet were small, all four prototypes repeatedly exceeded budget and the contact pass broke up at thin edges. No production shader, Inspector setting or saved project changed. Before reconsidering screen AO, establish the indirect lighting it should affect. Evaluate reduced resolution with depth-aware reconstruction, denser near-field sampling and motion tests at disocclusions. Revisit ray thickness and missed thin blockers before combining contact shadows with any AO solution.

### Reproduce R3.6

Run `node tests/performance/occlusion-results.mjs` for offline verification. For new measurements use the [R3.2 setup](#reproduce-r32) and run sequentially.

```sh
node tests/performance/run-occlusion-edge.mjs /tmp/r36-review
node tests/performance/run-occlusion.mjs /tmp/r36-review
node tests/performance/occlusion-results.mjs /tmp/r36-review
```

Open `/tmp/r36-review/index.html` to compare the 60 local captures, step through the stand crops and inspect linear visibility near the synthetic edges.

## R3.7 — Room review

### Playback and motion

The [final measurements](../tests/performance/rendering-r3.7.json) cover project 21, scene 260 at 1400 × 1050 on Chrome 159 and Metal 3. Three Output cameras, three lighting conditions, 21 GPU samples per view and 30 warmups preceded 180 and 360 overlapping intervals in each order. The physical trial changes the entrance fixture only, to a white 1,800 lm point at 3000 K with a 5 cm clamp. Both adjoining-room lights retain their saved settings. The hall and window stay dark. The probe trial adds a prepared piano probe. All nine center images matched R3.3 in every run.

| Condition | GPU frame p95 | Host p95 | Callback p95 | Final drain |
| --- | ---: | ---: | ---: | ---: |
| Saved Legacy | 13.57–15.53 ms | 1.5–2.9 ms | 16.7–16.8 ms | 6.9–13.1 ms |
| Physical | 12.45–15.34 ms | 1.5–4.0 ms | 16.7–16.8 ms | 6.8–10.2 ms |
| Physical with probe | 13.70–15.99 ms | 1.5–2.5 ms | 16.7–16.8 ms | 7.5–16.0 ms |

All 36 cases met the frame budgets. None of 9,720 intervals exceeded 25 ms. Every steady frame retained 251 batches, 253 draws and 755 buffer writes totaling 198,964 bytes. No static local shadows rebuilt.

**Timing investigation.** Relative to the archived R3.3 timings, both 180-frame runs were slower across all conditions, including the unchanged saved path. The largest increase was 3.34 ms. The 360-frame changes went in both directions. The production source tree was identical across these milestones. Image hashes, draws and uploads matched. The cause of the session variation remains unconfirmed. Within the new runs, switching from saved to physical lighting never increased GPU p95 by more than 0.27 ms.

The prepared probe increased GPU p95 over physical alone by 1.31–2.36 ms at the map and 0.59–2.95 ms at the entrance. At the map, deferred lighting p95 increased by 1.38–3.54 ms in every trial. With the probe prepared before timing and no shadow rebuilds, sampling cost warrants further investigation. The narrowest GPU margin was 0.68 ms. Retain the earlier R2 probe misses as an open performance risk.

**Moving table.** In the 15 cm excursion test, stationary versus moving GPU p95 was 14.16 versus 14.55 ms. Host p95 was 2.3 versus 2.5 ms and drain was 8.6 versus 9.6 ms. The return to the start retained the R3.3 five-layer update, 913 shadow draws, 1,166 total draws and unchanged upload volume. All 16 first-frame comparisons against full redraws passed, including removal, restoration and retry after an abandoned encoder.

### Night photographs and motion

Compare the three center poses to IMG_6756, IMG_6757 and IMG_6763 respectively. The photographs have their own exposure and processing. Use them to judge relative brightness, color and detail. The numbers below describe rendered pixels only.

- **Piano.** The saved view retains the white score but casts a much sharper silhouette on the wall than the photograph. Physical darkens the score and leaves the stand and carpet in deep shadow. The probe introduces orange rectangles on the instrument case and bright edges on the sofa.
- **Map.** The map, stool and floor are easier to read in the photograph. Physical deepens the shadows near the bench. The probe brightens the stool but makes the case look illuminated from within.
- **Entrance.** The photograph retains detail around the mirror, door and blinds. Physical saturates at least one channel in all 12,350 pixels of the mirror-wall sample, up from 10,957 in Legacy. The probe adds a blown highlight across the tabletop. The photographic mirror cannot reproduce changing reflections.

Replacing five wall and carpet textures with neutral gray left the mirror-wall clipping intact. The clean control also isolates the moving shadow from darkness painted into the carpet. With 118 table casters toggled together, the center of the visible shadow mask moved left by 59 pixels on gray and 51 pixels on the original surfaces. The mask compares casting on and off at each pose in a fixed crop, so its area varies with visibility. Every seven-pose camera sweep (±18 cm along world X) returned to the exact center image without rebuilding local shadows or replacing the probe. This checks sampled poses only. The probe still needs a manual refresh after scene edits.

### Live changes and resource lifetime

During Play, 900 lm, 5000 K and a 1 m source radius were tested independently. The large radius exercises near-source attenuation and does not soften shadows. Each edit changed the image with zero shadow layers redrawn and the same draw and upload counts as a stationary frame. Each reset restored the control. Stop after zero flux restored the image and left history unchanged. All seven project fingerprints matched before and after review.

The two 512² depth cubes and one 1024² spot map used 16 MiB combined. Growing the point pool from two to four and shrinking it retained all three light owners and released 14 temporary GPU objects. Environment allocations were tracked separately. Three probe refreshes took 81.6, 31.8 and 23.3 ms including queue completion. Resident usage held at 20.30 MiB with the probe and returned to 16.30 MiB after clearing it. Peak usage was 32.48 MiB. Only the 256 KiB BRDF lookup remained after release.

### Decisions

Keep Legacy as the default and Physical opt-in. Preserve the saved room, including zero environment intensity and no local probe. The 1,800 lm setup is a diagnostic. Retain cached local shadows with existing filtering. The finite emitter, adaptive filtering, screen-space occlusion and contact prototypes remain deferred given their measured costs and visual artifacts.

**R4** should preserve linear HDR values through lighting, apply exposure and white balance before display mapping and keep existing projects visually compatible. Check the mirror wall, score, blinds and shaded cabinet together. **R6** should evaluate indirect light from the fixture and adjoining room with clean albedo, separate static receivers from moving furniture and avoid baking duplicate shadows into the floor. Keep the window and hall dark.

### Reproduce R3.7

Run the offline checks with `node tests/performance/lighting-review-results.mjs`. To regenerate the comparison page with Node 24, WebGPU Chrome and the local room API on port 3000, run from the repository root with the original project data.

```sh
node --test tests/rendering/photometry.test.mjs tests/rendering/shadow-cache.test.mjs
node tests/performance/run-environment-playback.mjs /tmp/r37-review --physical
node tests/performance/run-night-edits.mjs /tmp/r37-review --shadows
node tests/performance/physical-light-results.mjs /tmp/r37-review
node tests/performance/run-lighting-review.mjs /tmp/r37-review
node tests/performance/lighting-review-results.mjs /tmp/r37-review
```

Open `/tmp/r37-review/index.html`. For optional photograph comparisons place oriented JPEG copies of the three night photographs beside the page as `photo-1.jpg`, `photo-2.jpg` and `photo-3.jpg` in camera order. Images stay local. The archive contains measurements and hashes.
