# R6.4.0 — Indirect receiver feasibility

[Project plan](rendering-r6.md#r64--uvs-and-atlas) · [Paired reports](../tests/performance/rendering-r6.4.0.json) · [Analytical comparison](rendering-r6.md#r63--technique-selection)

**Decision.** Proceed to R6.4.1 with selective receivers and one page. Keep fine probes as the fallback. Reject the two-page full replay for this room. The one-page experiment justifies testing real charts. Production acceptance still depends on actual coverage, visibility, memory and repeated full-frame measurements.

## Experiment

The [browser study](../tests/performance/receiver-study.mjs) runs the production frame in an isolated browser. It checks all three original Manual camera hashes before enabling a local reflection capture. The paired control uses Reference Photo 3, 1400 × 1050, the night environment at zero intensity, local reflections, the physical fixture and the R6.2 static shadow cache. All 1,083 placements outside the coffee table are marked static in memory. The table travels 15 cm along X. The saved project is unchanged.

The [test shaders](../tests/performance/receiver-shaders.mjs) inject a synthetic diffuse source into the existing PBR indirect response before albedo, Fresnel, AO and coating. The same deferred shader retains direct light, shadow sampling, global environment and local specular reflections. The [test pass](../tests/performance/receiver-pass.mjs) extends the global and local bind group only for enabled cases. It leaves the three G-buffer attachments intact.

| Case | Deferred sampled textures | Irradiance grid | Receiver geometry |
| --- | ---: | --- | --- |
| Disabled | 14 | None | None |
| Probes | 15 | 48 × 64 × 17 | None |
| Selective | 16 | 12 × 16 × 9 | Fixed placements with a world bounding box face of at least 0.5 m², one 1024² page |
| Hybrid | 16 | 12 × 16 × 9 | All fixed placements, two 1024² pages |

- Each probe stores four first-order coefficients per color channel in three adjacent RGBA16F volumes packed along Z. Three filtered reads use world position and normal. Clamp each volume to its own texel centers.
- Both map variants replay contiguous fixed ranges against read-only depth with an equal comparison. They use the original transform buffers, winding and index ranges, a separate float2 UV stream, a 16-byte instance tile record, and a mipmapped RGBA16F array. A separate RGBA16F target holds diffuse RGB and coverage in alpha. Uncovered PBR pixels use probes.
- The test captures batch membership once. The translate-only workload preserves ordering and winding. Production would have to rebuild affected ranges after visibility, membership, winding or geometry changes. The synthetic tiles simulate lookup costs. They cannot validate chart quality, seam splits, thin-wall visibility, probe placement, real light transport or animated geometry.
- Each case uses 21 GPU timestamp samples and a separate playback run with 30 warmup and 180 measured intervals. Whole-frame timestamps include the extra pass between geometry and deferred lighting. Individual geometry timestamps exclude it. Draw and upload counters run separately. The second trial reverses the case order. Setup includes test data generation, upload, pipeline creation, and for map cases a frame to collect slots.

## Frame measurements

Chrome 159. Each pair gives the first and reverse-order measurements in milliseconds. GPU columns show whole-frame median and p95. Host columns show playback p95.

| Case | Stationary median | Stationary p95 | Host | Moving median | Moving p95 | Host |
| --- | --- | --- | --- | --- | --- | --- |
| Disabled | 12.517 / 11.796 | 15.663 / 13.894 | 2.4 / 1.8 | 13.500 / 11.796 | 16.712 / 16.712 | 3.0 / 2.2 |
| Probes | 11.272 / 11.010 | 15.663 / 15.335 | 2.0 / 2.1 | 13.828 / 12.780 | 16.646 / 16.318 | 2.3 / 2.2 |
| Selective | 11.665 / 12.124 | 13.894 / 14.746 | 2.1 / 2.5 | 10.945 / 12.780 | 15.663 / 16.384 | 2.4 / 2.4 |
| Hybrid | 12.386 / 12.452 | 15.204 / 15.860 | 2.1 / 2.7 | 13.238 / 14.418 | 16.450 / 16.908 | 2.6 / 3.5 |

The moving control exceeded 16.67 ms in both orders. Full replay exceeded it once. Both alternatives stayed below it. All host tails stayed below 5 ms. Frame interval p95 was 16.7–16.8 ms with no intervals above 25 ms. Final queue drains ranged from 7.2 to 14.6 ms. Setup took 45.9 / 69.6 ms for probes, 147.5 / 113.3 ms for selective and 161.0 / 190.6 ms for full replay.

Timing varied with order. In reverse order selective stationary GPU p95 rose 0.852 ms and host p95 rose 39% against the control. In forward order both decreased. No enabled path repeatedly increased GPU p95 by over 0.50 ms. The selective run touched fewer triangles and used fewer draws than full replay, but the timings do not establish a speedup over disabled. Repeat these comparisons with real charts and visibility-aware probes before enabling the feature. Keep the existing frame-tail investigation open.

## Draws, bandwidth and memory

| Case | Receivers | Triangles replayed | Extra draws | Static data MiB | With screen target MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Disabled | 0 | 0 | 0 | 0 | 0 |
| Probes | 0 | 0 | 0 | 1.20 | 1.20 |
| Selective | 50 | 4,312 | 37 | 10.72 | 21.94 |
| Hybrid | 1,083 | 142,384 | 231 | 21.59 | 32.81 |

The control submitted 253 draws stationary and 373 moving. Of 251 mesh batches, the full pass used 230 with four mixed batches. The selective pass used 30 with nine mixed batches. Gaps and winding changes created one and seven additional ranges respectively. Layer selection uses instance data, so a page change does not split the batch. Warm frames retained 755 buffer writes (198,964 bytes) and zero texture uploads. The disabled case allocates no receiver resources. Removing either path restored the original image and counters.

At 1400 × 1050 the target costs 11,760,000 bytes. A full store plus full read represents 22.43 MiB/frame, about 1.31 GiB/s at 60 Hz, before depth, geometry and atlas traffic. Actual reads depend on PBR coverage and cache behavior. This estimates logical bandwidth. Hardware memory traffic was not measured. GPU payload estimates exclude driver alignment, internal staging, pipeline objects and the separate shadow pool.

The two-page stress test resized to 1600 × 1200 while retaining the old target (47.46 MiB), then drew a replacement while retaining the previous resources (72.48 MiB). This exceeds the 64 MiB peak. Sharing one resized target would reduce that estimate to 57.83 MiB before staging. The largest individual source arrays were 16 MiB for two pages and 8 MiB for one. The one-page alternative would use 61.45 MiB even with two resized targets, two data sets and one entire texture upload staged. Enforce the budget again after actual chart splits and padding. Serialize resize and replacement, reuse the target and upload in bounded chunks. Fall back to probes when the viewport or atlas would exceed the budget.

## Reproduce

The first command checks the archive offline. For new trials use fresh filenames, Chrome with WebGPU timestamps and the original project on localhost port 3000. The [runner](../tests/performance/run-receiver-study.mjs) proxies API reads only. Add `--smoke` to exercise pipelines, pixel restoration and resource changes without collecting timings.

```sh
node tests/performance/receiver-results.mjs
node tests/performance/run-receiver-study.mjs /tmp/receivers-first.json
node tests/performance/run-receiver-study.mjs /tmp/receivers-second.json --reverse
node tests/performance/receiver-results.mjs /tmp/receivers-first.json /tmp/receivers-second.json
```
