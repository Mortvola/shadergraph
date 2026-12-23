# R9.0 — Sustained rendering measurements

**December 22, 2026** · [R9 plan](rendering-r9.md) · [Trial summaries](../tests/performance/rendering-r9.0.json) · [Compressed samples](../tests/performance/rendering-r9.0.samples.json.gz) · [R8.6 controls](rendering-r8.6.md#moving-table-investigation)

**The pilot confirms a reduction in shadow draws. Frame-time gains remain inconclusive.** Identical trials differed by up to 6.357 ms GPU p95 and 4.3 ms host p95. Preserve direct lighting and manual reflections. Use this protocol to expose large differences and workload changes. Smaller timing claims need tighter controls.

## Frozen moving-table protocol

Use the [R8.5 saved project](rendering-r8.5.md), project 22, scene 261, Reference Photo 3 (node 333014544). Keep the original pose and 54° vertical field of view, 1400 × 1050 Output, 1×, Linear HDR, manual +0.5 EV, 3000 K, zero tint, Reinhard Shoulder, three live lights, two point shadow slots, zero environment intensity and no bake. The scene has 1,205 drawable placements. A deterministic cosine moves the table 15 cm along X and back every 60 frames. No random seed is needed.

The [runner](../tests/performance/run-sustained.mjs) uses one disposable headless browser profile with a GET-only local API proxy. The [fixture](../tests/performance/sustained-room.mjs) rebinds the camera and probe in memory. It checks the restored WebP against the direct or reflected reference and verifies the edit revision and undo and redo depths after each trial. The archive checks the API response fingerprint against R8.5. No changes ship in the application bundle.

| Case | Probe | Static selection | GPU timing | Comparison |
| --- | --- | --- | --- | --- |
| plain | Unassigned | Original | Off | Host and scheduling control |
| unassigned | Unassigned | Original | On | Timed reference |
| repeat | Unassigned | Original | On | Identical A/A repeat |
| static | Unassigned | Fixed geometry and fixture | On | Shadow reuse against unassigned |
| assigned | Assigned, no capture | Original | On | Assignment against unassigned |
| refreshed | Assigned and captured | Original | On | Reflection sampling against assigned |

Run six blocks, each with all six cases. Start in table order with repeat moved to the end. Reverse the complete order in the next block. Rotate the initial list left by two positions for each subsequent pair. Each case visits every position once. Each trial uses a priming frame, 120 warmups and 600 recorded intervals. Pose update, host submission and GPU timing cover the same movement trace. Setup, refresh, snapshots and the separate draw-count sample are outside the timed loop. This pilot isolates table motion. Rotate still, actor and camera scenarios when extending the suite in R9.1.

**Decision rule.** For each metric, compute each block's p95 and take the largest absolute difference between repeat and unassigned as the A/A threshold. Calculate candidate minus reference p95 within each block, then take the median of those differences separately for the three forward and three reverse blocks. Both medians must cross the threshold in the same direction to call a difference repeatable. This conservative rule uses six pairs and provides no statistical confidence interval. Recompute thresholds per workload and device. Keep the individual deltas in the report.

## Results

The pilot ran on the editor at `3e78bd74` with the R9.0 test harness. All 36 trials reproduced the expected images and submission counts for their cases. The 21,600 measured playback intervals include 18,000 GPU samples across 30 instrumented trials. No batches were lost. The initial attempt exceeded the browser harness's three-minute timeout and yielded no measurements. The full runner now requests a 15-minute limit.

Each timing cell is the **median of six per-trial p95 values**, in milliseconds. Misses count individual trials above 5 ms host or 16.67 ms GPU. Use the [archive](../tests/performance/rendering-r9.0.json) for individual medians, p95s, elapsed times, late fractions, streaks and drains.

| Case | Host | Interval | GPU frame | Geometry | Point 0 | Point 1 | Spot | Deferred lighting | Host / GPU misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Plain | 4.05 | 16.75 | — | — | — | — | — | — | 2 / — |
| Unassigned | 4.00 | 16.70 | 19.890 | 8.585 | 8.520 | 8.880 | 8.355 | 14.812 | 2 / 4 |
| Repeat | 3.95 | 16.70 | 19.006 | 8.454 | 8.127 | 8.585 | 7.930 | 13.927 | 2 / 4 |
| Static | 3.75 | 16.75 | 17.892 | 6.652 | 7.046 | 7.504 | 7.405 | 13.173 | 1 / 3 |
| Assigned | 5.00 | 16.75 | 17.203 | 8.225 | 8.094 | 8.389 | 7.963 | 13.009 | 3 / 3 |
| Refreshed | 3.70 | 16.75 | 16.548 | 8.094 | 7.864 | 8.159 | 7.864 | 13.402 | 2 / 3 |

**Timing variation.** Unassigned GPU p95 rose from 8.258 through 12.780, 20.054, 19.726 and 21.103 to 22.086 ms across the six blocks. This drift makes cross-session comparisons risky. Power and thermal behavior were not independently isolated. For smaller effects, repeat short paired blocks across independent sessions and check whether performance stabilizes before pooling results. Freeze any revised protocol separately.

**Paired differences.** The measured host p95 cost of enabling the timing collector was −0.3 ms forward and +0.4 ms reverse, within the 4.3 ms threshold. Interval p95 shifted by 0 and −0.1 ms against a 0.1 ms threshold. The plain run cannot measure GPU instrumentation cost directly. None of the following GPU p95 pairs exceeded the A/A threshold in both orders.

| Change | Forward delta | Reverse delta |
| --- | ---: | ---: |
| Enable static shadow reuse | +1.441 | +2.490 |
| Assign an uncaptured probe | −1.508 | −0.197 |
| Refresh the assigned probe | +0.066 | −0.525 |

The earlier 7 ms probe delta did not repeat. Static eligibility reduced draws from 1,168 to 375 and preserved the direct image. Each sampled return to rest issued 761 buffer writes totaling 198,964 bytes and zero texture writes. R9.2 should establish which of these writes carry changed data.

**Timing limits.** GPU p95 missed budget in 17 of 30 timed trials and host p95 in 12 of 36. Only two intervals exceeded 25 ms, both isolated in static trials. Queue drain reached 70.7 ms. The three shadow ranges summed to more than the whole-frame span on 5,388 samples. Treat them as overlapping ranges. Chrome logged display-link warnings, so callback cadence alone cannot establish smooth presentation.

## Instrumentation and limits

- [Viewport timing](../src/Renderer/GpuTiming.ts) uses a single readback buffer, a 150 ms sample interval and a rolling cadence estimate. [R8.6](rendering-r8.6.md#warm-playback) collected 21 spaced GPU samples separately from 180 playback intervals. Preserve that compatibility series. Its second slowest GPU frame determines p95. The sustained series has different submission pressure.
- The [benchmark collector](../tests/performance/sustained-gpu.mjs) uses the existing pass markers in an isolated renderer. Each frame resolves its queries in the same command buffer. Queue ordering protects the shared query set and resolve buffer. Four 4 KiB readback buffers hold 16 frames apiece. A full batch maps asynchronously. Saturation records a lost frame ID and allows playback to continue. At the end, drain the queue and partial batch before freeing buffers. No per-frame JavaScript readback or queue wait occurs during measurement.
- The whole-frame GPU range spans the first to last tagged passes. The pilot records geometry, deferred lighting, two point shadow ranges and one spot shadow range. The shadow sum counts rebuilds and gives cache hits zero rebuild duration. Overlap, driver scheduling and timestamp precision can make pass totals exceed the frame span. Avoid adding these values to estimate total GPU time. Directional cascades and the individual point-light faces need separate instrumentation for other workloads.
- [Playback sampling](../tests/performance/frame-times.mjs) measures wall time from pose update through submission. Callback intervals use scheduler timestamps. Physical presentation times are unavailable. Late means over 25 ms. Record the count, fraction and longest consecutive streak. Drain measures the final queue wait. CPU and GPU can overlap. Even plain trials collect host and interval times.
- [Draw counters](../tests/performance/render-counters.mjs) wrap the render pass and queue only for a separate return to the resting pose after movement. These counts describe one sample. [Process-tree RSS](../tests/performance/sample-review.mjs) is suitable for separate lifetime trials. It can miss short peaks and count shared pages twice. The timing pilot excludes process polling, cold-load measurement and allocation profiling.

## Device support

| Environment | What is available | Evidence |
| --- | --- | --- |
| Apple M1, 8 GiB, macOS, Metal 3, headless Chrome 159.0.8154.113 | Host, intervals and timestamp queries | Live pilot, AC power at start. Temperature and sustained clocks unavailable. |
| WebGPU device without timestamp queries | Host and interval measurements. GPU status is unsupported. | Automated fallback test only |
| Other WebGPU adapters and visible browsers | Capability detected at run time. Establish local controls before comparisons. | Untested |
| No WebGPU | The scene cannot run. | Outside the supported fixture |

## Reproduction

Run the offline checks and recompute the report from the archived samples with `npm run test:sustained`. For a live run use the unchanged local projects, the editor API on port 3000 and WebGPU Chrome. Close competing GPU workloads. The benchmark creates a new output file. Keep unsuccessful runs for diagnosis.

```sh
D=$(mktemp -d)
npm run bench:sustained -- "$D/pilot.json"
node tests/performance/sustained-results.mjs "$D/pilot.json" "$D/review"
```

For a short integration check use `npm run bench:sustained -- "$D/smoke.json" --smoke`. It runs one block with 15 warmups and 60 measured frames and cannot qualify as a full pilot.

The raw JSON contains one table study. Each trial records host rows as [frame ID, host ms, interval ms]. Timed trials also record GPU rows as [frame ID, frame ms, geometry ms, deferred lighting ms, shadow sum ms, rebuild count, shadow count, point slot 0 ms, point slot 1 ms, spot ms]. A null shadow range denotes a cache hit. Missing or duplicate identifiers, lost batches, inconsistent counters and changed reference images invalidate comparisons. Budget misses remain visible. The [checks](../tests/performance/sustained-checks.mjs) use the nearest-rank p95 and the midpoint median.
