# R8.0 — Lighting calibration baseline

December 22, 2026 · [Plan](rendering-r8.md) · [Measurements](../tests/performance/rendering-r8.0.json) · [Matched renders](rendering-r6.8.md#controls) · [Interactive comparison](rendering-comparisons/bounce/index.html)

**The comparison separates exposure and color changes.** On the 18% neutral PBR card, +1 EV multiplied displayed luminance by 2.024 while both color ratios stayed at 1. A change to the light's color moved R/G to 1.518 and B/G to 0.603 while displayed luminance changed by 0.6%. The next experiment is [R8.1](rendering-r8.md#r81--isolate-the-orange-entrance). Keep exposure fixed while investigating the orange entrance.

## Controlled scene

The [chart fixture](../tests/performance/calibration-chart.mjs) renders two rows of five cards, one row at a time in identical positions. The cards have neutral linear inputs of 2%, 9%, 18%, 36% and 72%. Standard PBR uses metallic 0 and roughness 1. Legacy Lit receives the corresponding transfer-encoded gray. Its shading includes the existing ambient term and specular response. Matching the input gray does not make the shading models equivalent.

The camera looks down −Z from the origin at 60° vertical FOV, 320 × 240, Manual 0 EV, 6500 K (identity), zero tint and Reinhard Shoulder. The card fronts lie at Z = −3 m with centers 0.4 m apart. Each measurement averages 4 × 4 pixels at a projected card center. Only the middle card lies on the optical axis. Use it for numerical checks because the other cards see different distances and angles.

One isotropic white point source emits 400π lm with a 5 cm source radius and temperature modulation off. Measure 1 m and 2 m normal incidence and 1 m at 60° from the normal. The dark control sets flux to zero. The tint control uses linear RGB (1.5, 0.90185, 0.5) with the same linear luminance as white. The exposure control changes only the camera.

| Middle card | PBR scene G | PBR display Y | Lit scene G | Lit display Y |
| --- | ---: | ---: | ---: | ---: |
| Zero flux | 0 | 0 | 0.012558 | 0.012286 |
| White, 1 m | 0.058105 | 0.057805 | 0.614624 | 0.590619 |
| White, 2 m | 0.014534 | 0.014444 | 0.067505 | 0.066626 |
| White, 60° | 0.029621 | 0.029708 | 0.157028 | 0.157631 |
| White, +1 EV | 0.058105 | 0.116971 | 0.614624 | 0.799103 |
| Tint, 1 m | 0.052399 | 0.057463 | 0.467957 | 0.363633 |

The [diffuse reference](../tests/rendering/lighting-reference.mjs) separates the diffuse and specular terms at 1, 2, 4 and 8 m. At 1 m the expected 100 lux gives (0.18 × 0.96 + 0.01) / π for the combined PBR response. At 60° the check includes the change in specular visibility. [Numerical gates](../tests/performance/calibration-checks.mjs) allow 0.000001 per isolated term, 0.0005 for rendered central radiance and 0.002 for the expected 0.25 distance ratio. For +1 EV allow 2 ± 0.04 in display Y gain and 0.01 in neutral ratios. For tint allow 0.001 in Y and 0.04 around ratios 1.52 and 0.60. These gates apply to the controlled fixture only.

## Music Room

The [fixed night controls](rendering-r8.md#fixed-controls) use project 21, scene 260, on Apple M1 with Chrome 159.0.8154.113. The GET-only browser sessions preserved the saved project. The fixture uses 1,800 lm at 3000 K. The two live spill proxies retain legacy RGB (0.69, 0.65274, 0.60927) and (0.46, 0.43516, 0.40618), with temperature modulation off. The hallway and window remain dark. No room tuning or renderer changes were made.

All nine WebPs reproduced their archived hashes. The forward and reverse [R7.7 runs](rendering-r7.7.md#reproduction) also matched all six neutral PNGs and the API input fingerprint. The original control reopened unchanged. These runs verify appearance and repeatability. The chart ran during part of the final control run, so retain R7.7 as the performance reference.

| Region | Photo Y | Original Y | Neutral direct Y | Neutral Full Y |
| --- | ---: | ---: | ---: | ---: |
| IMG_6756 · piano wall | 0.3812 | 0.2229 | 0.1063 | 0.1063 |
| IMG_6756 · score | 0.7969 | 0.3050 | 0.3050 | 0.3050 |
| IMG_6757 · California map | 0.7250 | 0.0945 | 0.0945 | 0.0945 |
| IMG_6757 · music stand | 0.7446 | 0.1177 | 0.1177 | 0.1177 |
| IMG_6763 · mirror wall | 0.5771 | 0.3965 | 0.4082 | 0.4082 |
| IMG_6763 · blinds | 0.3594 | 0.2050 | 0.2050 | 0.2050 |
| IMG_6763 · under table | 0.0139 | 0.0040 | 0.0239 | 0.0355 |

- **Entrance.** The original mirror-wall scene RGB averaged (7.791, 1.168, −0.044). Neutral finishes changed it to (2.971, 0.571, 0.050). Full bounce made no further change. Display R/G went from 2.83 to 2.31, compared with 1.12 in IMG_6763. The new interior rectangle differs from R6.8's larger patch.
- **Shaded surfaces.** The blinds had scene RGB (0.300, 0.177, 0.112) but display B/G of 1.72, compared with 0.88 in the photograph. Trace the display transform as well as the light and material inputs. The under-table increase of 0.0116 exceeds the 0.005 comparison floor and confirms that bounce was active.
- **Highlights.** The table highlight region exceeded Y = 0.5 over 76.9% of IMG_6762, 0.8% of IMG_6763 and 0% of the renders. Only 0.19% of the IMG_6762 region hit a channel maximum. Treat this as a view-dependent reflection observation. IMG_6762 uses its own photo coordinates and has no matching fourth render.

## Measurement contract

1. [Capture Output](../tests/performance/capture-frame.mjs) twice at each stopped pose. Require equal PNG hashes, metadata and six-decimal patch records. The [frame check](../tests/performance/calibration-checks.mjs) compares the scene revision, camera reference, pose, lens, time, size, scale, exposure, white balance, tone curve, enabled lights, environment, reflections and expected bake state to R7.7. Reject a mismatch. Future experiments should declare the single changed input and keep the other checks.
2. Read the signed scene texture before presentation in linear sRGB primaries. Archive means and channel extrema, including negatives and values above one. Keep the display measurements separate. Decode the tagged Output PNGs and Display P3 JPEGs through Chrome into a Display P3 canvas, honoring file orientation. The four local conversions were upright 4032 × 3024. Resize the entire frame to 1400 × 1050 with high-quality smoothing, without cropping or stretching. Invert the P3 transfer curve per 8-bit channel before averaging. The linked WebPs serve visual review only.
3. Use the [region definitions](../tests/performance/calibration-metrics.mjs). Each pair gives independent render and photo rectangles in top-left x, y, width, height on a 420 × 315 inspection grid. Multiply each coordinate and extent by 10/3 and round. Use interior wall and door samples for diffuse comparisons, avoiding trim, occluders and reflections. Treat printed pages, textured furniture, slats, floor contact and highlighted areas as appearance checks. Phone exposure and local processing are unknown. Absolute light output cannot be inferred from these photos.
4. Display Y uses linear P3 weights (0.228975, 0.691739, 0.079286). Divide mean red and blue by mean green only when both Y and green reach 0.01. Omit ratios if any boundary variant falls below the cutoff. Black and white fractions count pixels with any channel at 0 or 255. Bright area counts pixels with Y ≥ 0.5. Bright diffuse paper can exceed that threshold too.
5. Recompute after moving all four boundaries inward and outward by two output pixels. Record the largest absolute departure per metric as its spread. Repeated unchanged captures showed zero variation at stored precision. For a pair, require a difference strictly greater than the larger of the summed spreads and the following absolute floors. These are proposed review thresholds for future tuning.

| Metric | Minimum difference |
| --- | ---: |
| Display Y | 0.005 |
| R/G or B/G | 0.03 |
| Black or white pixel fraction | 0.005 |
| Bright area fraction | 0.01 |

For example, the map photograph's Y spread was 0.0182, so a change of 0.01 there is inconclusive. Use the same rectangles throughout a comparison and recheck correspondence after any framing or geometry change.

## Reproduction

Run `npm run test:calibration` offline to verify the archive, saved image hashes, comparison math and rejection cases. For live reproduction start with `npm run test:workflow-review`, then follow the [R7.7 live commands](rendering-r7.7.md#reproduction) in a new temporary directory. Continue in the same shell with the same `D` variable. The four converted JPEGs and `results.json` must be present.

```sh
node tests/performance/run-calibration-chart.mjs "$D/chart.json"
node tests/performance/run-calibration-room.mjs "$D" original
node tests/performance/run-calibration-room.mjs "$D" neutral
node tests/performance/calibration-results.mjs "$D" "$D/calibration.json"
```

Use fresh output paths. The live run requires the local API, WebGPU and the same scene assets. The [room sampler](../tests/performance/calibration-room.mjs) uses temporary profiles and reopens the Full bake before sampling. Keep the photos local. The archive contains derived measurements, hashes and settings.
