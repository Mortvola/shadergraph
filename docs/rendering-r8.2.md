# R8.2 — Cool shaded surfaces

**December 22, 2026.** [R8 plan](rendering-r8.md) · [Entrance trace](rendering-r8.1.md) · [Measurements](../tests/performance/rendering-r8.2.json)

**Start R8.3 with the adjoining-room light colors and the legacy ambient term.** Both spill lights have nearly white RGB relative to the 3000 K fixture. White balance amplifies blue from these sources. The upper spill is the largest contributor to shaded brightness. Removing it darkens every region, yet the blinds and score remain cool even with the fixture alone. Switching to PBR alone also leaves a blue cast on neutral surfaces.

## Light isolation

Project 21, scene 260, revision `233b42c0`. The [R8.0 controls](rendering-r8.0.md) apply throughout. The fixture uses 3000 K and 1,800 lm. The upper point uses legacy RGB (.690, .653, .609) and the passage spot (.460, .435, .406). Their blue/green ratio is .933 compared with .322 for the physical fixture. The legacy colors approximate spill from a 3000 K adjoining room. Neither uses temperature conversion. The enabled-light list contained only these three sources or the tested subset. Hall and window lights remained off, environment intensity zero, local reflections off.

**Output luminance Y** from linear Display P3. The first five rows use original finishes. The last uses the five gray substitutions to bring the carpet above the 0.01 ratio cutoff. Direct includes all three lights. Each omission starts from Direct. The last column disables shadow casting on all three lights together. All columns exclude bounce.

| Region | Direct | No upper | No passage | Fixture only | All off | No shadows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sofa back | .01757 | .00914 | .01403 | .00675 | .00460 | .01761 |
| Score | .30504 | .16673 | .20429 | .09588 | .03751 | .30522 |
| Partition | .24102 | .05519 | .22839 | .04968 | .02882 | .24664 |
| Blinds | .20498 | .09017 | .16433 | .06555 | .03587 | .20498 |
| Bench | .01818 | .00758 | .01714 | .00679 | .00434 | .02088 |
| Under table, neutral | .02395 | .00000 | .02395 | .00000 | .00000 | .05278 |

These are changes in the rendered image. The [legacy transfer](rendering-r8.1.md) and camera processing prevent adding these differences as independent light energies. Shadow suppression is strongest under the table. Removing shadows made no difference to the blinds and only a small difference to the score and sofa. The partition change of .00562 just exceeds the R8.0 minimum Y tolerance of .005. This test measures combined shadow impact and cannot assign it to individual casters.

## Color and material controls

**Linear Display P3 blue/green**. Gray Lit and Gray PBR replace the deferred shading calculation on the same geometry with the R8.0 18% card responses. Both retain the same normals, light positions, shadow tests and camera settings. Gray Lit uses encoded .46136. Gray PBR uses linear .18, metallic zero and roughness one. These are diagnostic shader substitutions in a temporary test bundle. The five-texture neutral run retains each authored material.

| Region | Night photo | Original | Five neutral textures | Gray Lit | Gray PBR |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sofa back | .45 | 1.49 | 1.49 | 2.13 | 2.14 |
| Score | .96 | 1.66 | 1.66 | 1.82 | 2.01 |
| Partition | .58 | 1.32 | 2.07 | 2.08 | 2.20 |
| Blinds | .88 | 1.72 | 1.72 | 2.01 | 2.06 |
| Bench | .38 | 1.18 | 1.18 | 2.16 | 2.22 |
| Under table | .46 | Below cutoff | 2.45 | 2.46 | 2.45 |

- **Blinds and score.** Both texture samples are already warm, respectively (.828, .798, .750) and (.825, .810, .788). With lights off, the fixed 0.25 factor in [legacy Lit](../src/Renderer/shaders/deferredCombine.ts) still lights them. Their signed scene B/G is .88 and .94 before camera processing, rising to 2.32 and 2.48 in Output. The [camera matrix](rendering-r8.1.md#independent-checks-and-next-step) strongly boosts blue for near-neutral input. Fixture alone reduces those Output ratios to 1.62 and 1.43. Both spill lights raise brightness and the combined spill increases B/G again. There is no separate authored ambient input on graph 51.
- **Sofa and bench.** Warm leather and seat textures temper the cast seen in both gray controls. Upper spill supplies most of the brightness above the ambient floor. The passage has a smaller effect. Fixture-only and all-off results are too dark to attribute stable color ratios to individual sources.
- **Partition.** Upper spill dominates brightness. The warm wall texture masks part of the bias. Removing it raises B/G by .76. The fixture-only original still reads 1.30, close to the 1.32 direct result.
- **Under table.** Only the upper spill produces measurable direct light here. With the neutral carpet the scene is nearly gray (.02317, .02192, .02046) before white balance. Output B/G reaches 2.45. The original carpet gives Y .004, below the cutoff. Keep the neutral control for diagnostics.

## Receiver coverage

The test bundle records the actual deferred branch and positive alpha from [receiveDiffuse](../src/Renderer/Indirect/ReceiverShader.ts) after atlas lookup or field fallback. Counts are pixels in the matched rectangle. A valid sample can still carry little energy. Texture IDs come from a separate tagged-image run. The ID colors survive graph 51's legacy unorm read. The remaining counts agree with the independent PBR counts. Graph 53 uses an sRGB sample and linear gain, so the ID colors cannot identify its inputs directly.

| Region | Legacy texture IDs | Pixels | PBR | Valid Full | Neutral Y direct → Full |
| --- | --- | ---: | ---: | ---: | ---: |
| Sofa back | 677 back leather | 4,800 | 214 | 214 | .01757 → .01785 |
| Score | 635 reverse page, 636 left score | 5,300 | 3 | 1 | .30504 → .30504 |
| Partition | 658 piano wall | 12,700 | 0 | 0 | .11228 → .11228 |
| Blinds | 661 Roman blind | 59,470 | 0 | 0 | .20498 → .20498 |
| Bench | 673 seat, 667 piano edge | 4,500 | 718 | 0 | .01818 → .01818 |
| Under table | None | 5,529 | 5,529 | 5,529 | .02395 → .03555 |

Legacy pixels cannot receive this bake. The small PBR portion of the sofa is fully covered, yet its contribution across the region falls below tolerance. The bench has PBR pixels with no valid sample. Investigate atlas eligibility and field visibility there before increasing bake strength. Under the table the neutral material output of .4209 matches the main carpet's sRGB gray sample times 1.95. Full bounce raises Y by .01160 and reduces B/G to 1.94. This is the only region here with a luminance increase beyond [R8.0 uncertainty](rendering-r8.0.md). Keep bounce optional.

## Reproduction

Run `npm run test:calibration` offline. For live verification use Chrome with WebGPU and the local editor API on port 3000.

```sh
D=$(mktemp -d)
node tests/performance/run-shade.mjs "$D/raw.json"
node tests/performance/shade-results.mjs "$D/raw.json" "$D/results.json"
cmp "$D/results.json" tests/performance/rendering-r8.2.json
```

The [runner](../tests/performance/run-shade.mjs) uses fresh browser profiles and a GET-only proxy. The Full bake is rebuilt in temporary browser storage with both spill lights live. The [collector](../tests/performance/shade-results.mjs) checks camera, lights, bake state and input fingerprints before reducing the report. All nine original, neutral direct and Full PNG hashes and region readings matched R8.0. Exact comparisons depend on the recorded browser and GPU environment.
