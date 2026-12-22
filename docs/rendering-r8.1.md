# R8.1 — Isolate the orange entrance

**December 22, 2026.** [R8 plan](rendering-r8.md) · [Controls](rendering-r8.0.md) · [Measurements](../tests/performance/rendering-r8.1.json)

**The 3000 K fixture exposes a mismatch in legacy Lit shading.** The renderer multiplies a display-encoded texture by physical light values and then decodes the entire lit result. The nonlinear decode amplifies the red advantage of a warm source. The entrance finishes compound it. On a gray card under the fixture color, matched camera white balance yielded a display red/green ratio of 2.69 for legacy Lit and 1.00 for PBR. The first negative blue appears during conversion from linear Display P3 to linear sRGB primaries. Retain signed values there. Clamping would discard color information and leave the earlier error intact.

## Lighting isolation

Read-only project 21, scene 260 at revision `554909bb`. Each finish used a fresh browser profile and the [R8.0 camera and input fingerprints](../tests/performance/rendering-r8.0.json). The only switches within each view were the physical fixture and the pair of live adjoining-room lights. Bounce, environment, window and hallway light stayed off. The four night PNG hashes matched R8.0 exactly. These are the R8.0 rectangles, which differ from the earlier R6.8 samples.

Mean **signed scene-linear RGB** at 0 EV before camera processing

| Patch | All off | Fixture | Spill | Night |
| --- | --- | --- | --- | --- |
| Mirror wall | .031, .026, .017 | 6.710, .868, −.078 | .098, .076, .044 | 7.791, 1.168, −.044 |
| Mirror wall, neutral | .014, .014, .014 | 2.565, .429, .009 | .042, .040, .037 | 2.971, .571, .050 |
| Door, both runs | .010, .005, .003 | 1.017, .067, −.011 | .039, .017, .009 | 1.312, .109, −.009 |
| Score, both runs | .036, .034, .032 | .179, .076, .039 | .191, .167, .144 | .487, .261, .160 |

With all lights disabled, [legacy lighting](../src/Renderer/shaders/deferredCombine.ts) still multiplies the sampled color by 0.25. After removing that common term, the two contributions add within 0.001 per channel **before** decoding. Adding the signed scene values would give the wrong answer. Spill alone produced no negative blue. With the fixture alone 100% of door pixels and 97.8% of original mirror-wall pixels had negative blue. Even the neutral wall had 19.7% despite its positive mean.

## Night trace

| Stage | Mirror wall | Neutral wall | Door | Score |
| --- | --- | --- | --- | --- |
| Texture sample / material RGB | .755, .699, .565 | .502, .502, .502 | .376, .265, .189 | .825, .810, .788 |
| Lit, encoded P3 | 2.185, 1.125, .454 | 1.452, .807, .403 | 1.023, .417, .161 | .692, .550, .449 |
| Decoded linear P3 | 6.615, 1.388, .178 | 2.545, .650, .138 | 1.098, .149, .022 | .447, .269, .173 |
| Scene, linear sRGB | 7.791, 1.168, −.044 | 2.971, .571, .050 | 1.312, .109, −.009 | .487, .261, .160 |
| Bradford 3000 K | 5.590, 1.501, .406 | 2.073, .715, .368 | .978, .152, .050 | .256, .305, .525 |
| Reinhard Shoulder | .940, .267, .082 | .839, .304, .172 | .704, .112, .039 | .252, .300, .516 |
| Output PNG, linear P3 | .820, .289, .110 | .744, .322, .192 | .598, .131, .055 | .260, .298, .495 |

In a separate profile the runner replaced texture payloads with constant ID colors and read the material attachment. Hall plaster (material 827, texture 711) covered all 17,120 wall pixels. Paneled door (830, 714) covered all 4,700 door pixels. The score included 2,584 reverse page pixels (751, 635), 2,713 left score pixels (752, 636) and three unclassified pixels (0.057%). Keep those three in the matched region. Treat its reconstructed intermediates as estimates. All four identified materials use graph 51, Lit • Interior surfaces, with the legacy unorm sample feeding Display RGB directly. Of these textures only 711 participates in the five neutral substitutions. Its measured .502 matches 128/255.

The [trace](../tests/performance/entrance.mjs) reads the material and signed scene attachments and the tagged PNG. Intermediate columns are reconstructions per pixel before averaging. Invert the [primary conversion and extended transfer](../src/Renderer/shaders/functions/color.ts) from the half-float scene, then separately replay the camera matrix and [shoulder](../src/Renderer/shaders/bloom.ts) on scene RGB. Half-float rounding limits precision near zero. The shoulder scales all channels together per pixel. White balance recovers positive mean blue here, but the neutral wall still has display R/G 2.31 against 1.12 in IMG_6763. The score shifts toward blue under the same camera. A global cooling adjustment would aggravate that difference.

## Independent checks and next step

- The R8.0 neutral 18% card at 1 and 2 m, outside the 0.05 m source, gave PBR .058105 and .014534. The ratio is .2501. Legacy Lit gave .614624 and .067505 with a .012558 dark floor. Undo the transfer and subtract the encoded floor to recover .2502. Both light contributions follow inverse square in their respective shading spaces.
- The 3000 K source produced unit-luminance RGB (1.7667, .8455, .2726). With camera adaptation disabled the warm PBR card measured (.102661, .049133, .015839), matching neutral times source within .002 in channel gain. Applying the Bradford matrix to the source returns white within .001. Switching only camera balance from 6500 to 3000 K preserved scene RGB on both cards. PBR returned to (.057805, .057805, .057805) in linear P3. Legacy returned (.737910, .274677, .122139).
- R8.2 should isolate spill and the fixed ambient term on the shaded surfaces. For R8.3 test an opt-in linear material path on a copy before tuning the fixture or camera. Preserve legacy appearance for existing projects. These tests establish a compatibility limitation and leave the artistic choice of reflectance and fixture losses open.

## Reproduction

Run `npm run test:calibration` offline. For live verification use the local editor API on port 3000 and Chrome with WebGPU. The runner forwards GET requests only. It needs no photographs or saved bake.

```sh
D=$(mktemp -d)
node tests/performance/run-entrance.mjs "$D/raw.json"
node tests/performance/entrance-results.mjs "$D/raw.json" "$D/results.json"
cmp "$D/results.json" tests/performance/rendering-r8.1.json
```

The collector checks active light identities, poses, settings, bake state, chart and control hashes before reducing the archive. Exact comparisons depend on the recorded browser and GPU environment.
