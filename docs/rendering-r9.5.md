# R9.5 — Deferred lighting

[Roadmap](rendering-r9.md) · [Measurements](../tests/performance/rendering-r9.5.json) · [Raw samples](../tests/performance/rendering-r9.5.samples.json.gz)

**Completed December 22, 2026.** Direct light evaluation dominates the stationary room test. In the arena, the largest repeatable whole-frame change came from bypassing bloom. Keep the production shader, G-buffer layout and defaults. The room shortcuts visibly alter lighting. The particle replay shows a narrower opportunity to avoid empty bloom work while preserving genuine highlights.

## Method

The test uses the renderer at `46b3b1b7` and the [R9.0 protocol](rendering-r9.0.md). The room runs in one isolated profile and each arena block runs in a fresh profile using headless Chrome 159.0.8154.113 and WebGPU Metal on the Apple M1 with 8 GiB. Power state and thermal history are unknown. The room uses the editor API through a read-only proxy. The arena uses generated assets. The two workloads have different cameras and composition. Compare variants within each workload.

Each case has six trials. Each trial has one priming frame, 120 warmups and 600 measured intervals. For each pair of blocks, rotate the list by two positions and reverse for the second block. The initial combined arena run exceeded the 25-minute browser timeout and supplied no samples. The six independent arena blocks completed. Across both workloads, 96 trials yielded 57,600 intervals and 50,400 complete GPU samples with no losses. Both plain and repeat render the same content as base. Plain disables timestamp collection. The repeat supplies the A/A noise threshold. Setup, compilation, draw counters and captures are outside the measured loop. Four bounded readback buffers drain timestamp batches asynchronously. No queue wait occurs between measured submissions.

Tables use the median of six trial p95s in milliseconds. For each metric the threshold is the largest absolute paired difference between base and repeat. A result requires both order medians to exceed that threshold in the same direction. In the [report](../tests/performance/rendering-r9.5.json), pairs are chronological candidate minus base. Forward means base ran first, reverse means candidate ran first. The per-trial time pairs are median and p95. Host includes playback, simulation and submission. GPU ranges can overlap on this adapter. A pass duration cannot be subtracted from a frame to predict savings.

## Music Room

Calibrated Night uses project 22, scene 261, direct lighting, no probe or bake, and the third Output camera held still. All three camera views are checked against the [R8.5 archive](rendering-r8.5.md) before and after the sequence. The room reuses its two point shadow maps and spot map throughout measured frames. This separates receiver shading from the [R9.4 depth updates](rendering-r9.4.md).

The [test pipelines](../tests/performance/lighting-study.mjs) keep the renderer's vertex shader, layouts, material decoder and frame attachments. One variant bypasses point shadow visibility for both shading models. The other skips all direct light loops. Each restores the original pipeline. Half reduces both dimensions from 1400 × 1050 to 700 × 525 with the same framing. These diagnostics intentionally change output quality.

![Camera 3. Top row shows baseline and half dimensions. Bottom row shows point visibility bypassed and all direct loops skipped.](../tests/performance/rendering-r9.5-room.webp)

| Room mode | Host | Geometry | Deferred | Final composite | GPU frame |
| --- | ---: | ---: | ---: | ---: | ---: |
| Base | 1.650 | 1.409 | 10.191 | 10.683 | 11.338 |
| Repeat | 1.600 | 1.343 | 10.748 | 11.370 | 12.288 |
| Skip point shadow visibility | 1.700 | 1.605 | 7.799 | 8.585 | 9.535 |
| Skip direct loops | 1.550 | 1.704 | 2.228 | 2.982 | 3.736 |
| Half dimensions | 1.800 | 1.016 | 3.506 | 4.686 | 5.440 |

The untimed GPU control had host p95 of 1.850 ms. No measured interval exceeded 25 ms. Each separate still sample submitted 255 draws and a single four-byte clock write. No measured frame regenerated local shadow depth. The GPU frame threshold was 1.311 ms and deferred lighting threshold was 0.852 ms.

| Difference from base | Frame, base first | Frame, variant first | Deferred, base first | Deferred, variant first |
| --- | ---: | ---: | ---: | ---: |
| Skip point shadow visibility | −2.163 | −4.588 | −2.425 | −4.457 |
| Skip direct loops | −7.799 | −8.126 | −8.651 | −7.930 |
| Half dimensions | −6.226 | −5.505 | −7.602 | −5.571 |

All three frame differences exceed noise in both orders. Direct lighting is a major cost in this view. Point visibility is a measurable part of that work. The shader variants also change compiler optimization opportunities. The final composite range tracks deferred lighting even when its code is unchanged, so its large timestamp range alone provides little evidence of independent cost. Geometry and shadow draws alone cannot explain the results.

## Arena

Except for the particle isolation case, the [seeded encounter](rendering-r9.1.md) uses 64 actors, 128 projectiles, 16 particle emitters and five scenery placements. The camera and lights stay still while actors move. Tick 35 captures peak activity. Tick 119 verifies expiry. Each timed trial checks all replay events, actor positions and hit counts.

The PBR baseline uses one shadowed point and seven downward spots with 15 m range, 10° inner and 110° outer angles. Single keeps only the point at the same position. Narrow changes only the outer angle to 18°. Coverage counts pixels whose displayed RGB differs from the single-light capture at tick 35. It measures visible contribution, which can omit occluded, clipped and sub-code-value changes. Legacy changes the cube material to Lit. Mixed uses Lit on the floor and PBR on the remaining cubes, introducing a second batch. Unshadowed disables point shadow generation and sampling together. The bloom diagnostic skips the ten blur draws and final bloom sampling while retaining particle draws. The particle diagnostic removes all emitters and leaves normal postprocessing enabled.

![Top row shows baseline, single light, narrow cones and unshadowed. Bottom row shows legacy, mixed, bloom bypassed and particles removed.](../tests/performance/rendering-r9.5-arena.webp)

| Arena mode | Host | Shadow generation | Deferred | Bloom blur | Final composite | GPU frame | Peak draws |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Base | 0.7 | 0.721 | 6.423 | 10.879 | 10.617 | 11.502 | 112 |
| Repeat | 0.7 | 0.721 | 6.423 | 10.846 | 10.584 | 11.469 | 112 |
| Single light | 0.7 | 0.721 | 3.080 | 9.634 | 9.437 | 10.289 | 112 |
| Narrow cones | 0.7 | 0.721 | 5.112 | 10.715 | 10.486 | 11.370 | 112 |
| Legacy Lit | 0.7 | 0.721 | 5.636 | 10.780 | 10.649 | 11.534 | 112 |
| Mixed | 0.7 | 0.721 | 6.423 | 10.846 | 10.617 | 11.502 | 114 |
| Unshadowed | 0.5 | 0 | 5.505 | 10.617 | 10.551 | 11.272 | 29 |
| Bloom bypassed | 0.7 | 0.721 | 6.423 | — | 6.947 | 7.340 | 102 |
| Particles removed | 0.4 | 0.721 | 6.423 | — | 6.947 | 7.340 | 86 |

Geometry stayed at 0.655 ms across the instrumented arena modes. The point map rebuilt on every measured frame with shadows enabled. In the baseline, 35 buffer writes moved 89,788 bytes at tick 35. Plain host p95 was 0.7 ms. No interval exceeded 25 ms. The frame noise threshold was 0.459 ms. The identical deferred controls had equal rounded p95s throughout. This zero observed spread does not imply exact timing.

- Seven extra spots changed 512,457 pixels (34.9%) with wide cones and 43,114 (2.9%) with narrow cones. Removing the spots reduced frame p95 by 1.442 and 1.180 ms across orders. Narrowing them reduced the deferred range by 1.311 ms in each order. Its frame effect remained inconclusive, as did changes to materials and shadows.
- Bloom ran on 305 of 600 frames in each instrumented baseline trial. Bypassing it reduced frame p95 by 4.063 and 4.194 ms. Removing particles reduced frame p95 by 4.129 and 4.194 ms and host p95 by 0.4 and 0.3 ms. These comparisons overlap because removing all emitters also removes bloom work.
- With the same particles, normal and bypassed display RGBA hashes matched at every tick of a separate 120-frame cycle. The [pipeline](../src/Renderer/Pipelines/PipelineManager.ts) flags potential contributors. The [fragment shader](../src/Renderer/shaders/fragmentStage.ts) emits bright color only above a luminance threshold of 1. An eligible draw can therefore trigger five blur iterations even when no halo is visible.

## Quality checks and follow-up

The [full rendering suite](../package.json) covers the [decal blend and PBR response](../tests/rendering/pbr.mjs), [bright unlit emission and bloom](../tests/rendering/background-composition.mjs), legacy materials and mixed surfaces. The diagnostic compares unlit particle output for this seed and viewport only. Disabling bloom globally would lose visible halos on the bright fixture.

Investigate a conservative way to prove a material cannot contribute bloom, including per-instance color, animated inputs, texture ranges and shader changes. Leave unknown graphs eligible. Require the same bright, dim, mixed and particle tests before shipping a shortcut. For the room, profile point shadow filtering with identical receiver quality and preserve the appearance of contact shadows. The measurements give no reason to repack the G-buffer yet.

## Memory

| Backing size | G-buffer including decal | Screen and bloom | Total color targets | Depth24plus pixels |
| --- | ---: | ---: | ---: | ---: |
| 1400 × 1050 | 58,800,000 B | 23,520,000 B | 82,320,000 B | 1,470,000 |
| 700 × 525 | 14,700,000 B | 5,880,000 B | 20,580,000 B | 367,500 |

The [renderer](../src/Renderer/Renderer.ts) allocates one RGBA32F position target and five RGBA16F targets. Bloom reuses normal storage for scratch. The table gives logical bytes before driver alignment. Depth24plus storage is implementation-dependent. Both renderers reserve 32 MiB for shadow depth including idle directional cascades, two point slots and the spot map. The light storage buffer stays at 2,224 B independent of active count. Changes to shading and light coverage leave the frame targets unchanged at matched resolution. Timing adds a 256 B resolve buffer and four 4 KiB readback buffers. These counts exclude presentation, queries, pipelines, geometry, particles, material assets and driver overhead.

## Reproduction

Run `npm run test:lighting-study` for offline checks and report regeneration in memory. For new browser measurements use separate unused paths and run sequentially. The short smoke runs capture the comparison sheets and resource sizes. The report matches their source frame hashes to the sustained runs before publication.

```sh
npm run bench:lighting-study -- /tmp/room.json --smoke
npm run bench:lighting-arena -- /tmp/arena.json --smoke
npm run bench:lighting-study -- /tmp/room-timed.json
for i in 0 1 2 3 4 5
do
  npm run bench:lighting-arena -- "/tmp/arena-block$i.json" "$i" || break
done
node tests/performance/lighting-results.mjs /tmp/room-timed.json /tmp/arena-block /tmp/room.json /tmp/arena.json /tmp/r95
```
