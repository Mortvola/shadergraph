# R9.6 — Reflection probes

[Roadmap](rendering-r9.md) · [Results](../tests/performance/rendering-r9.6.json) · [Samples](../tests/performance/rendering-r9.6.samples.json.gz) · [Reference views](rendering-comparisons/reflection/index.html)

**Completed December 22, 2026.** Keep direct lighting as the default and offer the saved table probe for close views of finished wood. Refresh after arranging the room, before playback or final capture. Reuse it across cameras. A moving viewer gets a changing highlight from the sampled cube, while changes to the objects inside the reflection need a new capture. For a scene with constantly changing reflected subjects, treat the cube as an approximation of the static surroundings. This study found no repeatable steady playback penalty and no basis for automatic refresh.

## Moving table

The [R8.6 investigation](rendering-r8.6.md#moving-table-investigation) found a roughly 7 ms gap in separate runs. Its reversed comparison changed sign. R9.6 uses the [R9.0 moving-table protocol](rendering-r9.0.md) at `2111da0f`. The camera stays on Reference Photo 3 at 1400 × 1050. The coffee table travels 15 cm along X and back every 60 frames. The room uses direct lighting with the original static flags and no bake. The refreshed variant captures once at rest before each trial.

Six blocks rotate and reverse the order of six variants. Each trial primes the renderer, warms up for 120 frames and measures 600 intervals. The plain control disables timestamps. The static variant changes shadow reuse and is excluded from the probe comparisons. Host and GPU p95 values are medians of six trial p95s. GPU pass ranges can overlap and cannot be added. The run used headless Chrome 159.0.8154.113, WebGPU Metal on an Apple M1 with 8 GiB. Power state and temperature were unavailable. All 21,600 intervals and 18,000 instrumented frames passed the collection checks.

| Probe state | Host ms | GPU frame ms | Deferred ms | Trials over 16.67 ms GPU p95 | Intervals over 25 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Unassigned | 2.250 | 13.075 | 10.780 | 0 | 1 |
| Unassigned repeat | 2.500 | 12.354 | 9.928 | 0 | 0 |
| Assigned, no capture | 2.650 | 12.190 | 9.633 | 1 | 1 |
| Refreshed | 2.400 | 12.288 | 10.027 | 0 | 0 |

Each state submitted 1,168 draws, 51 buffer writes totaling 13,316 bytes and zero texture uploads on the sampled return movement. Both point lights and the spot regenerated depth on every measured moving frame. No refresh ran during playback. Unassigned and uncaptured states reproduced the same direct image.

For each metric, the largest absolute paired p95 difference between identical unassigned controls sets the threshold. Group paired differences by which of the two cases actually ran first. The [report](../tests/performance/rendering-r9.6.json) uses chronological pairs, forward for control first and reverse for candidate first. Both order medians must clear the threshold with the same sign to establish direction. This is a repeatability check on this workload. It gives no statistical confidence interval.

| GPU frame p95 difference, ms | Control first | Candidate first | Smallest pair | Largest pair |
| --- | ---: | ---: | ---: | ---: |
| Assigned minus unassigned | +0.393 | −0.196 | −1.442 | +0.721 |
| Refreshed minus assigned | +0.131 | −1.049 | −3.932 | +1.966 |
| Refreshed minus unassigned | +0.524 | −1.245 | −3.539 | +0.852 |

The GPU frame threshold was 4.653 ms. All six sampling pairs fell within it and the order medians changed sign. The corresponding deferred medians were +0.065 and −0.524 ms against 2.622 ms noise. Host medians were +0.1 and −0.4 ms against 1.8 ms noise. The earlier 7 ms penalty did not repeat. These observations bound the measured differences here. Smaller costs remain unresolved, and the cause of the older outlier remains unknown.

## Capture and filtering

The [refresh instrument](../tests/performance/probe-timing.mjs) wraps command encoding only in a separate disposable browser. Each face spans its first geometry pass through the end of deferred lighting. One compute pass covers all eight filtered mip levels. Resolve and readback happen after publication. Wall time runs from manual refresh through publication, including scheduling, preparation and queue completion. The sum of six GPU ranges excludes time between faces. First use includes any uncached pipeline work in that profile. The warm sample comprises ten replacement captures at the same pose.

| Metric | First refresh | Warm median | Warm p95 |
| --- | ---: | ---: | ---: |
| Request to ready, ms | 260.8 | 98.7 | 137.6 |
| Six GPU face ranges, ms | 17.891 | 22.151 | 28.639 |
| GPU filtering, ms | 5.243 | 5.145 | 10.945 |

These are asynchronous completion times and GPU ranges. A 98.7 ms refresh does not imply a 98.7 ms main-thread stall. The ten-sample p95 is the slowest warm observation.

All eleven refreshes published a new binding with the same camera 3 image. Tracked environment allocations rose from 17,088,496 to 24,175,000 bytes during filtering, then settled at 21,282,816 bytes. Temporary targets and frame buffers accounted for 2,892,184 bytes. The 256² six-face RGBA16F cube with nine levels and its 32-byte box uniform retained 4,194,320 bytes. The ledger counts requested resource sizes and excludes driver overhead. The larger lifetime high-water mark includes prior environment preparation.

### Invalidation and recovery

- Moving the table by 15 cm kept the last capture bound and flagged it stale. Refreshing at that pose changed the image. Reversing the edit flagged it stale again. A new refresh restored the original reflected image exactly.
- Moving the probe by 10 cm released the cube. Returning it to its original position still required capture. Missing and unassigned references reproduced direct lighting. Reassignment alone also started uncaptured.
- Deselecting after the sixth face and before filtering prevented publication. After queue retirement, tracked allocations and available reservation capacity returned to baseline. A later refresh reproduced the original reflected image. Refresh attempts during play and pause preserved the live binding.

## Coverage and roughness

![Top row shows direct, original probe and small box. Bottom row shows large box, smooth coat and rough coat.](../tests/performance/rendering-r9.6.webp)

Each crop uses the same camera and the same captured cube. The box remains centered at (0, 1.10, 0.55) m with height 2.20 m, fade 0.25 m and intensity 2. Changing dimensions affects both coverage and box projection. Each roughness trial uses the original box and has a matching direct control with identical coat settings. The count measures pixels where at least one displayed RGB byte changed across the entire frame. It excludes sub-code-value contributions and cannot measure shader invocation count. The [table patch](../tests/performance/calibration-metrics.mjs) covers 153 × 77 pixels.

| Variant | Changed pixels | Frame coverage | Direct patch Y | Reflected patch Y | Median GPU frame ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Saved 2.2 × 2.6 m footprint | 133,632 | 9.09% | 0.121415 | 0.215841 | 16.646 |
| 1 × 1 m | 63,593 | 4.33% | 0.121415 | 0.185930 | 14.746 |
| 4 × 5 m | 473,485 | 32.21% | 0.121415 | 0.268379 | 14.549 |
| Coat roughness 0.10 | 133,628 | 9.09% | 0.086686 | 0.168836 | 14.352 |
| Coat roughness 0.65 | 133,632 | 9.09% | 0.098021 | 0.175632 | 13.173 |

The sweep used 103 placement handles. The smooth coat produced a sharper streak, while the rough coat softened it with little change in affected pixel count. The larger box brightened a much wider area. Keep the calibrated box. These 15 spaced GPU samples per setting were collected sequentially for inspection. They cannot establish a performance ranking. The sweep uses the same Display P3 decoding and luminance weights as R8.4. The saved box and its direct control reproduced the R8.5 patch values exactly.

All 14 lossless camera captures matched [R8.4](rendering-r8.4.md) exactly, including the ±3.5 cm offsets for cameras 1 and 3. All 13 diffuse regions passed their original tolerances. Across the 11,781 reprojected tabletop samples, the original motion metrics were reproduced with mean reflected luminance 0.069861 at center and mean absolute endpoint difference 0.009185. The original highlight shape checks still apply. Restoring all runtime parameters returned the saved camera 3 image.

## Reproduction

Run `npm run test:probe-study` offline to verify the archived series, lifecycle checks and comparison sheet. Use `npm run test:calibration` for the original highlight and diffuse gates. For a new series, use the local editor API with the unchanged saved assets, GPU timestamp support and unused paths. Run sequentially. The browser profiles use a read-only editor proxy and do not save any changes.

```sh
npm run bench:sustained -- /tmp/probe-table.json
npm run bench:probe-study -- /tmp/probe-review.json
node tests/performance/probe-results.mjs /tmp/probe-table.json /tmp/probe-review.json /tmp/probe
```
