# R1.5 — Clear coat and layered finishes

December 18, 2026 · [Rendering plan](rendering-system.md) · [R1.4 measurements](rendering-r1.4.md)

## R1.5.0 decision

Keep the existing 32-byte deferred layout. For opaque PBR pixels with a visible coat, encode two additional scalars in the same three half-float channels that currently hold metallic, roughness and occlusion. A zero coat uses the R1.4 representation and lighting exactly. The [WebGPU prototype](../tests/rendering/coat-layout.mjs) exercises the storage decision in tests only. Production integration starts in R1.5.1.

The initial use cases are a smooth dielectric finish on piano lacquer and a varnish mask over walnut. Both need a second highlight that can vary independently of the base roughness. R1.5 covers direct lights. Reflections of other objects in the room depend on the later environment and reflection work.

## Material contract

| Inspector and PBR Display label | Stable property ID and port | Type | Default | Meaning |
| --- | --- | --- | ---: | --- |
| Clear Coat | `clearCoat` | float | 0 | Fraction covered by a colorless dielectric layer |
| Coat Roughness | `coatRoughness` | float | 0.1 | Perceptual roughness of the layer, from smooth to rough |

- Both inputs accept finite values from 0 to 1. Clamp in the Inspector and saturate shader inputs after evaluating expressions. Retain full authored and runtime precision until the final fragment write. Missing properties on older assets resolve to defaults without a save. Zero coverage preserves the authored roughness for the next edit.
- Append both ports after Normal. Preserve existing IDs, port order, wires and hidden defaults across model changes and undo. Both ports accept scalars, exposed properties and graph expressions. Standard PBR uses the same inputs and equations. Start with two numeric controls in Standard PBR. Use Linear Data samples for graph masks, with red for coverage and green for roughness when sharing an image. Dedicated Inspector texture slots can follow evidence from the reference materials.
- Use ordinary material uniforms for exposed values, including both Standard PBR fields on Mesh and Cube. Changing either scalar, including crossing zero, must reuse the pipeline and material bindings. Keep the runtime dirty-write path, track validation and per-placement override semantics. Runtime and animation changes never save the asset or touch history. Inspector gestures retain the existing commit behavior.
- A custom graph with an unconnected constant zero coat can omit the coat branch and unused roughness dependencies in a compiled runtime variant. Never infer that optimization from the current value of an editable uniform. No per-frame graph traversal, texture resolution or CPU material classification.
- Use the existing face-oriented shading normal, including any normal map, for both layers. Keep the base metallic, roughness and occlusion semantics. Defer independent coat normals, tint, absorption, configurable index of refraction, transparency and emission. A shared normal means grain relief also perturbs the varnish highlight. Check that limitation on the walnut reference.

## Lighting contract for R1.5.2

Use the existing GGX distribution, correlated Smith visibility, roughness floor and Schlick Fresnel for a specular-only dielectric layer. Fix the index of refraction at 1.5, giving normal-incidence reflectance 0.04. Evaluate the base with its existing material parameters. For each light, let `B` be the base response and `C` the coat specular response, both before incident lighting and display conversion. Use the following single-scattering approximation.

```text
F(x) = 0.04 + 0.96 (1 − clamp(x, 0, 1))⁵
T    = (1 − F(N·L)) (1 − F(N·V))
BRDF = (1 − coverage) B + coverage (T B + C)
```

The coat specular term includes its own Fresnel evaluated at V·H. The transmission term attenuates both base diffuse and specular on the covered fraction. Preserve the diffuse and specular outputs for the existing lighting accumulator. Apply incident color, N·L, attenuation, cone weight and shadow visibility once. Keep the existing horizon and coincident-light guards. Decals modify the base color before lighting. Occlusion remains available for indirect light. Convert the accumulated linear result to the display space once.

This is an approximation without refraction or multiple scattering. R1.5.2 must compare against an independent numerical reference, integrate reflected energy under uniform illumination for dielectric and metallic bases, and investigate excess energy before acceptance. Include near-grazing directions, opposite vectors, both roughness endpoints, partial coverage and a moving directional, point and spot light. Compare floating-point results before display clipping. Zero coverage must bypass coat arithmetic.

## Storage decision for R1.5.1

At 1400 × 1050 the existing targets use 47,040,000 logical color bytes. The measured device limit is 32 bytes per sample. Another RGBA8 target would exceed it. Reconstructing position from depth could free space but would change both projection paths and the consumers of position in decals and directional shadow fitting. An extra geometry pass would repeat work and need depth and visibility agreement. The selected layout adds some arithmetic and leaves those paths intact.

| Attachment | Unchanged channels | Coated pixel encoding |
| --- | --- | --- |
| RGBA16Float albedo | Linear base RGB | A carries occlusion and the middle coat digit |
| RGBA32Float position | View XYZ and full object ID W | Unchanged |
| RGBA16Float normal | Octahedral normal XY | Z carries metallic and the low digit. W carries base roughness, the high digit and the coat tag. |

First saturate and round each coat scalar to an unsigned byte. If the coverage byte is zero, use the original [fragment outputs](../src/Renderer/shaders/fragmentStage.ts) unchanged. Otherwise let `P = coverageByte + 256 × roughnessByte`. Store the following digits using integer operations.

| Channel | Digit | Half exponent field |
| --- | --- | --- |
| Normal Z | `P % 56` | `1 + (digit >> 1)` |
| Albedo A | `(P / 56) % 56` | `1 + (digit >> 1)` |
| Normal W | `P / 3136` | `17 + (digit >> 1)` |

Each half uses the low bit of its digit for the sign. The ten fraction bits hold the corresponding base scalar rounded to the nearest integer from 0 through 1023. The first two digits range from 0 to 55 and the last from 0 to 20. All exponent fields are between 1 and 28, so the encoded values are finite and never subnormal. The 56 × 56 × 21 combinations cover all 65,536 byte pairs. Use WGSL `unpack2x16float` to construct the exact output values and `pack2x16float` to recover the bits after loading. Reconstruct `P` from the digits and divide decoded scalars by their respective maxima.

### Consumer rules

1. In [deferred combine](../src/Renderer/shaders/deferredCombine.ts), classify `abs(normal.w) >= 4` as coated first. Otherwise W in [−2, −1] is ordinary PBR, W ±0 is legacy, and W 1 is the clear value. Both PBR forms must bypass the legacy zero-normal background test and participate in cascade visualization. Positive coated tags would be missed by the current negative-only check.
2. Read packed channels with unfiltered `textureLoad` at the same pixel. Albedo alpha on a coated pixel is encoded data. Never filter, blend, clamp or use it directly as opacity or occlusion. Preserve the existing RGB sampling path for legacy and plain PBR. Decode only coated pixels, once before the light loops. Keep the original position and ID reads for decals, range circles, picking and outlines. Preserve the lifetime of the normal target before bloom reuses it.
3. R1.5.1 must ship the writer and reader together. Decode back to the ordinary base material while lighting integration is pending. Use test-only inputs for nonzero coats until R1.5.3. Promote the tested codec into a shared WGSL helper so the test and renderer exercise the same implementation.
4. Quantization applies only to coated pixels. The maximum ideal absolute error is 0.5/1023 for each base scalar and 0.5/255 for each coat scalar. Relative precision near zero can fall, especially for metallic and occlusion. Very small coverage rounds away. Check slow fades and polished highlight motion for visible steps before accepting the lighting path.

## Prototype evidence and remaining checks

Run `npm run test:rendering`. The built-in WebGPU checks render a 256 × 512 target with the actual three formats and read it back through a compute shader. The upper half covers all 65,536 byte pairs, including 65,280 coated cases. The lower half independently uses the R1.4 surface packer on the same base inputs. The test checks front and back normal coordinates, RGB, view positions and IDs as well as the scalar round trip.

| December 18 WebGPU result | Measurement |
| --- | ---: |
| Active coat byte pairs recovered | 65,280 / 65,280 |
| Zero-coverage cases matching R1.4, ignoring inactive coat roughness | 256 / 256 |
| Maximum coated base scalar error | 0.00048877 |
| Maximum uncoated reference error | 0.00097647 |
| Additional logical color attachment storage | 0 bytes |

The original [CPU prototype](rendering-r1.0.md) used half-float rounding in JavaScript. On this GPU the existing uncoated attachment conversion reached nearly one half-float step in the roughness tag. The test therefore measures the actual uncoated reference separately and requires exact agreement at zero coverage. The coated limit stays below 0.0005. No production frame timing or visual improvement is claimed for this prototype.

Before enabling the layout, R1.5.1 must test mixed coated, plain, legacy, billboard and background pixels, both projection modes, shadow fitting, decals, picking, selection, graph previews and unchanged R1.4 captures. Measure disabled cost and coated cost separately on the same adapter. Recheck on another WebGPU backend when available. If the encoding fails to round-trip or has unacceptable cost, revisit depth reconstruction or a dedicated coat pass before exposing the controls.
