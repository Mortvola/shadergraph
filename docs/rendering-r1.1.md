# R1.1 — Direct lighting for opaque PBR surfaces

December 18, 2026 · [Rendering plan](rendering-system.md) · [Baseline](rendering-r1.0.md) · [Measurements](../tests/performance/rendering-r1.1.json)

## Visual comparison

| Lighting | Legacy Blinn–Phong | PBR |
| --- | --- | --- |
| Left | ![Legacy left](rendering-comparisons/lab-left.webp) | ![PBR left](rendering-comparisons/pbr-left.webp) |
| Right | ![Legacy right](rendering-comparisons/lab-right.webp) | ![PBR right](rendering-comparisons/pbr-right.webp) |

The lab keeps the same input triples, camera and key light. From left to right, roughness is 0.16 for lacquer, 0.55 for leather, 0.27 for brass and 0.92 for paper. Only brass has metallic 1. The gray cards below remain legacy lit and unlit. Watch how the lacquer highlight travels and how much of the brass goes dark away from the key. R1.1 has no environment reflections or indirect light. Polished metals need R2 to reflect their surroundings.

Run `npm run bench:rendering -- --frames 3 --capture /tmp/pbr` for a quick comparison. Omit the frame option and append the local project and scene IDs (14 252 here) for the full comparison with a running editor. The room remains a legacy control. The new model is available internally through Display settings with `model: 'pbr'`. R1.2 adds interactive graph authoring and R1.3 adds the standard material Inspector.

## Surface and lighting

- Opaque depth-writing meshes use the existing RGB input for linear sRGB base color (default white), metallic (default 0) and perceptual roughness (default 0.5). The shader saturates all three. Alpha has no effect on opaque coverage. Transparent surfaces, billboards and disabled depth writes are unsupported. Numeric edits use the existing uniform bindings.
- [Packing](../src/Renderer/shaders/functions/pbr.ts) follows the [R1.0 layout](rendering-r1.0.md#deferred-layout-decision). Apply facing before folding the view normal. Store metallic in Z and −(1 + roughness) in W. A single unfiltered load identifies the model before background and cascade checks. Position and ID remain intact. Occlusion is neutral and emission is zero.
- [Deferred combine](../src/Renderer/shaders/deferredCombine.ts) chooses the model once per pixel. Both light loops come from the same source, sharing shadow visibility, point falloff and spot cones. Orthographic PBR uses a constant direction toward the camera. In perspective it uses the view-space position. Light RGB is treated as linear. The current decal mix supplies base color before lighting. Tagged image sampling is due in R1.4.
- GGX uses α = max(roughness², 0.0025), equivalent to a perceptual floor of 0.05. The floor bounds the peak at normal incidence. Height-correlated Smith visibility and a guarded half vector keep grazing results finite. Reject illumination below the horizon. Coincident point lights contribute zero.
- Schlick Fresnel starts at 4% reflectance for a dielectric and approaches the base color for a metal. Lambert diffuse is base × (1 − metallic) × (1 − Fresnel) / π. This partitions energy between diffuse and specular and removes metal diffuse. The single-scattering approximation loses energy on rough surfaces. No multiple-scattering compensation is applied.
- Convert the accumulated linear result to Display P3, clamp to SDR and apply the transfer once before legacy compositing. Bright highlights can clip. Legacy pixels retain their existing ambient term and presentation.

## Verification

The [GPU probe](../tests/rendering/pbr.mjs) reads 32 combinations of metallic and roughness endpoints, front and back orientation, normal and grazing views, and incident or opposing light. It checks finite raw values, energy splitting and highlight tint. The mixed lab checks legacy cards, point attenuation, spot range and cone, live uniform edits, picking and outline submission. The decal check injects a known attachment color to isolate blending. It does not exercise projector placement.

## Performance and compatibility

Same Apple M1, Chrome 159, 1400 × 1050, 41 frames per series and [R1.0 timing method](rendering-r1.0.md#measurements). Figures are median / p95 milliseconds.

| Workload | Host submission | Queue completed | GPU timestamps |
| --- | ---: | ---: | ---: |
| Legacy lab | 0.2 / 0.4 | 4.4 / 6.4 | 9.503 / 11.993 |
| Mixed PBR lab | 0.2 / 0.4 | 4.1 / 6.0 | 9.437 / 11.665 |
| Mixed lab with live tint edits | 0.2 / 0.4 | 4.2 / 5.9 | 9.175 / 11.010 |
| Legacy room, R1.0 | 1.6 / 2.4 | 8.4 / 10.5 | 8.913 / 13.894 |
| Legacy room, R1.1 | 1.5 / 2.2 | 8.1 / 10.5 | 9.437 / 14.287 |

The room input digest and all five legacy WebP hashes matched R1.0. Both labs used six mesh draws. The room retained 230 draws for 1,159 placements and 692 steady buffer writes totaling 191,604 bytes. Deferred color storage stayed at 47,040,000 bytes. The first PBR tint override wrote the material buffer once. The following unchanged frame wrote it zero times. No geometry rebuilds occurred.

The sampled room GPU median increased by 0.524 ms (5.9%) while continuous queue completion fell by 0.3 ms. These series run separately. Repeat matched runs before attributing the difference to the shader or introducing a separate legacy pipeline. An earlier version branched per light and produced small room image differences. The final implementation branches once per pixel and preserves the original legacy arithmetic.
