# R3 — Lighting and shadows

December 20, 2026 · [Rendering plan](rendering-system.md#r3--lighting-and-shadows) · [R2 assessment](rendering-r2.8.md#r283--final-assessment) · [Measured room](rendering-r2.6.8.md#room-measurements)

## R3.0 — Architecture and calibration contract

**Decision.** Add an opt-in Physical mode to each Light. Keep Legacy as the default for missing fields and newly added lights. A single scene can contain both modes. Start with calibrated point, spot and directional lighting. Measure shadow update cost before adding softer shadows. This milestone defines the design and tests. The editor still uses its existing lighting model.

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

### Proposed Light schema

Use the shared schema, serialization and component bindings. The following names and starting values are R3.2 design choices. Validate defaults against the R3.1 fixture before shipping.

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
- [ ] **R3.1 — Room copy and calibration baseline.** Create a separate working project from Environment Review 20/259. Audit independent IDs, files and all three Output views before edits. Preserve the six existing projects. Add clean albedo controls without baked shadows and a neutral reference fixture. Record the existing rig before testing the proposed scale.
- [ ] **R3.2 — Physical direct lights.** Verify the equations in isolated fixtures. Then implement schema, runtime, GPU packing, shared lighting, Inspector, animation and script access. Require the compatibility and numerical checks above.
- [ ] **R3.3 — Shadow update cost.** Profile and reduce redundant caster submission and invalidation. Test motion, removal and unchanged lights before increasing quality.
- [ ] **R3.4 — Finite emitters.** Compare the current point, a finite approximation and an area source at equal emitted flux. Evaluate shape, orientation, near-field behavior, sampling cost and reflected highlights before choosing a representation.
- [ ] **R3.5 — Soft shadows.** Evaluate filtering and contact hardening per light type. Check grounding at the stand and stool, softening behind the piano, bias, leaks and motion at the blinds.
- [ ] **R3.6 — Contact and occlusion.** Compare no AO, SSAO and GTAO on clean surfaces. Isolate contact shadows. Inspect thin edges, halos, double darkening and temporal stability. Keep ceiling bounce and adjoining-room spill separate.
- [ ] **R3.7 — Room review.** Repeat three views, camera sweeps, moving table, runtime edits and resource checks. Record quality defaults, regressions, deferred decisions and remaining R4 and R6 work.

### R3.1 room controls

Use the [measured fixture](rendering-r2.6.8.md#entrance-fixture) at 3000 K. The two nominal 1,500 lm bulbs share a 3,000 lm input budget at full power. Sweep plausible fixture transmission as a labeled assumption. Divide transmitted flux among upward and downward components without counting either twice. Use the 13-inch bowl as a geometry reference. The effective optical radius and actual dimmer setting are unknown.

Compare fixture alone, then add each 3000 K adjoining-room spill path independently and together. Leave the hallway and window dark. Use IMG_6756, IMG_6757 and IMG_6763 as the camera references and IMG_6762 for supplementary detail. Hold lens, material gains and display settings fixed within each comparison. Preserve the photographic mirror and assigned HDR at zero intensity. Record wall brightness, bowl clipping, score detail, piano shadow and carpet contacts. Keep the clean controls separate from the unchanged photographic baseline.
