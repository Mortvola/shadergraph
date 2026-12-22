# R8.3 — Diffuse lighting and camera calibration

**December 22, 2026.** [Compare all three cameras](rendering-comparisons/diffuse/index.html) · [Measurements](../tests/performance/rendering-r8.3.json) · [R8 plan](rendering-r8.md)

## Shared settings

The [working copy](../tests/performance/diffuse.mjs) exists in isolated browser profiles. It reads project 21, scene 260 at revision `04ec88f0` through a GET-only proxy. It overrides six material responses in memory, keeps their textures and UVs, and uses the editor's existing PBR Interior finishes graph 53. The [source hashes](../tests/performance/rendering-r8.0.json), camera poses, lens settings, geometry, shadows and fixture remain fixed. R8.5 will create the named, persistent review copy.

| Surface | Material | Texture | Linear gain |
| --- | ---: | ---: | ---: |
| Mirror image | 767 | 651 | 1.30 |
| Window wall | 775 | 659 | 1.80 |
| Ash trim | 776 | 660 | 1.30 |
| Hall plaster | 827 | 711 | 2.00 |
| Paneled door | 830 | 714 | 1.95 |
| Door relief | 831 | 715 | 1.95 |

Use sRGB texture decoding, metallic 0 and roughness .95 throughout this group. Changing just the plaster and door left a conspicuous orange return beside the blinds, trim and mirror image. These shared material changes also affect their other uses. The gain recovers brightness lost when removing the legacy ambient and nonlinear light response. Values above one can saturate bright albedo texels. Revisit that tradeoff when replacing embedded lighting. The mirror is still a static picture.

[The entrance study](rendering-r8.1.md) reproduced the warm bias on legacy Lit and confirmed the physical light and camera controls. [The shade study](rendering-r8.2.md) isolated the effect of nearly white spill under 3000 K adaptation. Both findings point to material and light authoring. Preserve existing renderer math and legacy compatibility.

- Keep the physical fixture at 1,800 lm, 3000 K and .05 m radius. Keep window and hallway lights off, environment intensity zero and local reflections disabled.
- Change upper spill RGB from (.690, .653, .609) to (.970, .700, .320), then passage spill from (.460, .435, .406) to (.620, .470, .240). These are fitted legacy multipliers. They approximate warm indirect light for a mixture of legacy and linear materials. They are not measured lamp chromaticities.
- Use Linear HDR, Manual +0.5 EV, 3000 K, zero tint and Reinhard Shoulder across all three views. Compare each lighting change at 0 EV and 3000 K first. Check Full bounce in a separate fresh profile with a rebuilt bake and live spill lights.

## Results

**Carry direct lighting at +0.5 EV and 3000 K into R8.4.** The three original PNGs match R8.0 exactly. Both fresh runs produced identical direct images at the revised light settings and 0 EV. All measurements below use linear Display P3 from tagged Output PNGs. The viewer uses WebP for inspection. The phone images provide relative targets.

| Region | Metric | Original | Revised direct | Night photo |
| --- | --- | ---: | ---: | ---: |
| Mirror wall | R/G | 2.834 | 1.059 | 1.121 |
| Door | R/G | 4.562 | 1.764 | 1.877 |
| Sofa back | B/G | 1.487 | .991 | .451 |
| Score | B/G | 1.662 | .921 | .961 |
| Partition | B/G | 1.317 | .649 | .579 |
| Blinds | B/G | 1.719 | .985 | .884 |
| Bench | B/G | 1.180 | .845 | .382 |
| Door | Y | .232 | .080 | .087 |
| Mirror wall | Y | .397 | .434 | .577 |
| Score | Y | .305 | .465 | .797 |
| Blinds | Y | .205 | .318 | .359 |

Each row improved beyond the larger of the [R8.0 metric floor and combined border variation](rendering-r8.0.md). The [checks](../tests/performance/diffuse-results.mjs) measure reduction in absolute error, so an overshoot counts against the improvement.

1. **Fixture alone.** At 0 EV the six material changes reduced door R/G from 5.33 to 1.90 and mirror-wall R/G from 3.22 to 1.12. Signed scene blue changed from a negative mean to a positive minimum in both regions. Keep the measured fixture position and existing flux estimate.
2. **Spill.** Restore the two original lights. On the revised surfaces, changing the upper light alone then the passage light moved blinds B/G from 1.719 to 1.116 to .985. Score B/G moved from 1.662 to 1.17 to .92. Most of the partition correction came from the upper light.
3. **Full bounce.** At 0 EV, Full raised mirror-wall Y from .311 to .386. At +0.5 EV it reached .512, but door Y overshot to .132. The Full view shows localized bright spots on the door, return wall and carpet. The peak scene red in the door patch rose from .226 to .883. Reproduce with the Full comparison in camera 3 before investigating lightmap sampling, transport and field fallback. The cause remains open. Keep bounce optional.
4. **Camera.** Half a stop raises mirror-wall Y from .311 to .434 and score Y from .34 to .465. An exploratory +1 EV trial with the initial three entrance substitutions reduced the score detail measurement to 6.68. The final half-stop setting preserved it. All five PBR ramp steps remained neutral at 3000 K. At 3300 K the center card changed from (.082, .082, .082) to (.091, .080, .068) and score B/G fell to .78. Keep the fixture-matched balance.

## Detail and limitations

- The score's mean absolute horizontal and vertical green-channel difference increased from 7.64 to 8.62 PNG code values. This is a local contrast check. The score, door, mirror-wall, doorway and return-wall samples had zero white clipping. The additional doorway and return rectangles on the R8.0 grid are (246, 2, 35, 92) and (201, 10, 23, 43).
- Floor contact is the luminance difference between exposed carpet (355, 260, 24, 15) and the under-table control in camera 3. Separation grew from .0340 to .0525. Under-table Y remains below the ratio cutoff.
- The map is still dark (.134 versus .725), the sofa and bench retain excess blue, and the door B/G moved from .421 to .772 against .538. The mirror frame and switch plate still look orange. The partition is slightly too bright and some walls retain painted shading. Keep these issues separate from the R8.4 reflection study.

## Reproduction

Run `npm run test:calibration` for offline checks. For live verification, start the local editor API on port 3000 and use Chrome with WebGPU. The capture takes several minutes including a fresh Full bake.

```sh
D=$(mktemp -d)
node tests/performance/run-diffuse.mjs "$D/raw.json"
node tests/performance/diffuse-results.mjs "$D/raw.json" "$D/results.json" "$D"
cmp "$D/results.json" tests/performance/rendering-r8.3.json
```

The [settings](../tests/performance/diffuse-settings.mjs) apply identically across all views. The collector verifies the recorded cameras, enabled lights, environment, bake state and source fingerprints before reducing the data. Exact image hashes depend on the recorded browser and GPU environment.
