# R9.7 — Baked lighting performance and artifacts

[R9 plan](rendering-r9.md) · [Results](../tests/performance/rendering-r9.7.json) · [Samples](../tests/performance/rendering-r9.7.samples.json.gz) · [Matched views](rendering-comparisons/calibrated/index.html)

**Completed December 23, 2026.** Keep direct lighting as the default and Full experimental. The camera 3 spots are sampling outliers in the baked light. Full also increases GPU time with the same static shadow selection. This investigation changes neither scene data nor renderer behavior.

## Camera 3 bright spots

The audit reproduced all three [direct](rendering-comparisons/diffuse/direct-3.webp) and [Full](rendering-comparisons/calibrated/full-3.webp) PNG hashes from R8.6. The [comparison viewer](rendering-comparisons/calibrated/index.html) includes all three poses. Select **As opened** and **Full bake**. The crop below covers pixels (640, 0) through (1089, 339) of the 1400 × 1050 third view.

![Top left shows direct lighting. Top right shows Full. Bottom left shows point sampling with no mipmaps. Bottom right shows the probe field alone.](../tests/performance/rendering-r9.7.webp)

**Top row** shows direct and Full. **Bottom row** shows Full with nearest base-level texels and then only the baked probe field. The spots turn blocky under point sampling and disappear in the field-only view.

Each row uses the largest increase in scene-linear luminance in a predefined 13 × 13 window. The last four columns describe incoming diffuse light divided by π, before the receiver material response. The nearest and filtered columns sample the same screen pixel. The raw column uses the brightest covered texel in a 3 × 3 neighborhood within the same chart, since the filter can combine adjacent texels. The dense column repeats transport at that exact raw texel with 16,384 rays.

| Location (x, y) | Direct | Full | Field only | Nearest | Filtered | Raw, 12 rays | Dense |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Above left molding (862, 23) | .107 | .288 | .132 | 1.202 | 1.121 | 1.202 | .121 |
| Above right molding (937, 40) | .082 | .272 | .100 | 1.201 | 1.190 | 1.225 | .116 |
| Door panel (894, 188) | .060 | .234 | .070 | 1.161 | 1.081 | 1.161 | .080 |
| Beside switch (683, 275) | .070 | .574 | .091 | 1.064 | 1.185 | 1.368 | .038 |
| Beside mirror (1041, 167) | .212 | .783 | .212 | .706 | .693 | 1.004 | .058 |

- **Coverage and boundaries.** All 169 pixels in each window had a valid receiver. The peak pixels were 10, 11, 21, 39 and 15 texels from their tile edges, beyond the four-texel gutter. The shader selects the atlas at these pixels. The field-only test isolates the fallback path.
- **Transport.** Replaying the production raster coordinates and twelve cosine-weighted rays reproduced every raw value within 0.000001. A single ray accounted for 89.4%, 89.2%, 95.3%, 98.9% and 97.0% of each estimate. The first four struck the fixture’s Lower finial and the fifth struck its Frosted bowl. The same deterministic directions are used across neighboring texels. A small bright surface can therefore affect a contiguous patch. Filtering softens the patch.
- **Controls.** At (839, 27), (965, 38), (890, 128) and (680, 207), Full raised scene luminance by .008–.019. The strongest rays supplied 24–36%. Raw estimates ranged from 0.48× to 1.08× their dense estimates, compared with 9.97× to 35.54× at the peaks. The 4,096 and 16,384 ray estimates agreed within .003 at all nine locations. They provide numerical references for this solver. The physical accuracy of the fixture remains unverified.

**Follow-up.** Test additional sampling where a single ray dominates and compare with targeted sampling of small bright contributors. Include dark neighbors where twelve rays may miss the fixture entirely. Check energy, transitions across charts, repeatability, bake time and compatibility with saved bakes. Raising the global sample count or clamping the brightest path would change cost or energy across the room. This milestone preserves the five failure cases for that work.

## Generation, storage and recovery

One instrumented Full bake ran in a separate profile. Wall times include cooperative yields and asynchronous waits. The atlas stage consumed 86.7% of the total. This breakdown describes one run.

| Stage | ms |
| --- | ---: |
| Begin and lay out receivers | 35.8 |
| Capture materials, lights and triangle tree | 223.2 |
| Pack charts and initialize field | 24.6 |
| Rasterize, trace, pad and generate mip levels | 52,734.6 |
| Bake probe coefficients | 4,859.5 |
| Build cell visibility and finish solver | 2,630.1 |
| Encode and checksum | 37.1 |
| Prepare GPU resources and pipelines | 181.5 |
| IndexedDB write | 90.4 |
| Publish | 0.3 |
| **Total** | **60,817.1** |

The 1024² atlas has 450 mapped charts and 483,017 covered texels. Three float32 levels occupy 22,020,096 bytes. Coefficients, probe validity and visibility add 362,816 bytes. Including 455,714 bytes of UTF-8 JSON metadata gives **22,838,626 bytes** of logical stored data. Actual IndexedDB allocation and compression depend on the browser.

Full adds **23,232,276 bytes** of tracked GPU resources at this resolution. The half-float atlas takes 11,010,048 bytes and the screen receiver target takes 11,760,000. Geometry streams, placement data and field buffers account for the other 462,228. This excludes driver overhead, transient CPU data and shared scene resources.

Moving West wall by 10 cm changed the state to Stale, dropped the binding and released its tracked bytes. Returning the wall restored Ready in 179.8 ms and reproduced the original Full image. A separate warm replay took 23.0 ms to read, 1.3 ms to rebuild the layout, 30.1 ms to validate and decode, and 25.7 ms to bind and drain the queue. Clearing reproduced direct lighting.

## Moving table

Tests use Calibrated Night, project 22, scene 261, Reference Photo 3 at 1400 × 1050 on an Apple M1 MacBook Air, 8 GiB, headless Chrome 159.0.8154.113 and Metal. Both cases mark the same room geometry and fixture static, leaving the coffee table and two spill lights dynamic. The reflection probe stays uncaptured. The direct trials temporarily detach the bake and its frame callback while retaining the allocation between trials. The independent audit captures direct lighting before baking.

The [R9.0 motion](rendering-r9.0.md) moves the coffee table 15 cm along X and back every 60 frames. Six blocks alternate forward and reverse order. Each trial has a priming frame, 120 warmup frames and 600 measured frames. The first run uses untimed direct, timed direct, timed Full and a timed direct repeat. The second uses direct, Full and direct repeat with GPU timestamp collection disabled throughout. Here “untimed” refers to GPU queries. Both runs collect host and callback intervals.

All 122 table placements were absent from the static triangle set and atlas. A 40 × 20 tabletop patch at (925, 648) had zero atlas hits at both poses. At rest its mean scene-linear luminance rose from .08284 direct to .09243 Full, identical to field-only. It measured .09687 after moving. Returning to rest restored the Full hash. Toggling 118 table shadow casters at each pose showed the floor shadow moving under both modes. In Full, 37,364 pixels left the shadow mask and 1,388 entered it. The direct counts were 38,581 and 2,324. The [mask](../tests/performance/lighting-review.mjs) uses a 24-code summed RGB difference in the lower floor region.

### GPU timing enabled

Medians of six trial p95s in milliseconds. Late counts cover 3,600 intervals per row exceeding 25 ms. Drain is the median time from last submission to queue completion.

| Mode | Host | GPU frame | Geometry | Deferred lighting | Lightmap receivers | Late | Drain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Static direct | 2.50 | 25.919 | 7.668 | 21.070 | — | 173 | 66.65 |
| Full | 2.55 | 28.541 | 7.537 | 24.281 | 11.567 | 503 | 83.00 |
| Direct repeat | 2.50 | 25.985 | 7.734 | 21.364 | — | 157 | 69.95 |

Full raised GPU p95 in all six pairs. Forward and reverse median differences were +2.950 and +2.359 ms, above the largest absolute direct repeat difference of 1.049 ms. Deferred lighting increased by +3.014 and +2.818 ms against 1.245 ms of repeat variation. GPU ranges overlap. Adding the receiver range to the deferred range would overstate the cost. Host differences were inconclusive. Both modes exceeded 16.67 ms GPU p95.

Full added six indexed draws, taking the counted motion frame from 375 to 381 draws. Both modes wrote 13,316 bytes in 51 buffer writes with zero texture writes. The untimed direct control in the same run had only 12 late intervals. GPU queries and their readbacks are material to this comparison.

### GPU timing disabled

| Mode | Host p95, ms | Callback interval p95, ms | Late / 3,600 | Longest late streak | Drain, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Static direct | 2.4 | 16.8 | 25 | 2 | 26.25 |
| Full | 2.5 | 33.3 | 334 | 3 | 76.40 |
| Direct repeat | 2.5 | 16.8 | 28 | 2 | 40.55 |

The Full run had more late intervals than either direct control in every block. The callback interval p95 rose by 16.5 and 16.6 ms in the two orders against 0.1 ms of repeat variation. Host submission p95 remained inconclusive. The scheduling interval can jump a whole refresh period when work misses a deadline. These headless callback times do not measure display latency. Carry both measurements into R9.8 and avoid inferring normal playback cadence from the timestamp run alone.

## Reproduction

Start the editor and API on localhost with the preserved R8.5 data available through port 3000. Use Node 24 and WebGPU Chrome with timestamp queries. Use fresh filenames and run sequentially. Each browser uses a disposable profile and a GET-only editor proxy. The audit writes only to that profile’s IndexedDB.

```sh
npm run bench:full-playback -- /tmp/full-timed.json
npm run bench:full-playback -- /tmp/full-cadence.json --cadence
npm run bench:full-audit -- /tmp/full-audit.json
node tests/performance/full-results.mjs /tmp/full-timed.json /tmp/full-cadence.json /tmp/full-audit.json /tmp/full-report
npm run test:full-study
```

The last command replays the archived measurements offline and exercises malformed reports. Live timings vary. The browser-only instrumentation in [playback](../tests/performance/run-full-playback.mjs) and [audit](../tests/performance/run-full-audit.mjs) depends on the renderer’s pass labels and source structure. Review those hooks when changing the renderer.
