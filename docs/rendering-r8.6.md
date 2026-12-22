# R8.6 — Music Room visual and performance review

**December 22, 2026** · [Compare the three views](rendering-comparisons/calibrated/index.html) · [Measurements](../tests/performance/rendering-r8.6.json) · [Saved project](rendering-r8.5.md) · [R8 plan](rendering-r8.md)

**Keep Calibrated Night on direct lighting.** The entrance and shaded paper look closer to the night photographs. Leave the coffee table reflection available on demand. Keep Full bounce experimental. The existing timing targets remain open.

## What to look for

In the viewer select **As opened** on the left to isolate either optional effect on the right. Use **Original** to see the combined effect of lighting, materials and exposure. The original uses 0 EV, the copy +0.5 EV. Both use 3000 K white balance and the same poses and lenses. The [R8.0 sampling method](rendering-r8.0.md) uses linear Display P3 luminance Y. Phone processing makes the photographs relative targets.

- **Reference Photo · IMG_6756.** Score Y rose from .305 to .465 and B/G fell from 1.66 to .92. The [score detail check](rendering-r8.3.md) improved without white clipping. The piano remains too dark and the wall and carpet textures still contain shading.
- **Reference Photo 2 · IMG_6757.** Refreshing the probe raises drawer Y from .047 to .070 against .071 in the photograph. The map remains dark at .134 against .725. A global exposure increase would also brighten the already bright partition.
- **Reference Photo 3 · IMG_6763.** Mirror-wall R/G fell from 2.83 to 1.06 against 1.12 in the photograph. The mirror is a static image. The probe raises tabletop Y from .121 to .216 against .250, though the reflection remains warm. The sofa lacks the bright leather creases. The broader highlight in the offset IMG_6762 view remains unresolved. See the [R8.4 motion and highlight checks](rendering-r8.4.md).

**Full bounce.** The [entrance view](rendering-comparisons/calibrated/full-3.webp) shows bright spots above the door molding, in the door panel and beside the light switch. Mirror-wall Y rises from .434 to .495 against .577 in the photo, but the door rises from .080 to .119 against .087. The drawer reaches .068 and the tabletop only .135. Full does little for the map or score. The copy has different overhead finishes and object IDs from the [R8.3 bake](rendering-r8.3.md). Its Full images differ from that experiment, so the viewer uses three new captures. The contribution of each change to the differences is unresolved.

## Performance

Apple M1 MacBook Air, 8 GiB, headless Chrome 159.0.8154.113, WebGPU Metal. Editor revision `568cdb6b`. The [runner](../tests/performance/run-final-review.mjs) opens a fresh Chrome profile for each case through a GET-only editor proxy. All three Output captures use 1400 × 1050 at 1×, stopped, with Linear HDR, manual exposure, zero tint and Reinhard Shoulder.

- **Control** loads project 21, scene 260 and applies the [R8.0 fixture and camera settings](rendering-r8.0.md) in memory, preserving shadow settings.
- **Direct** opens project 22, scene 261 as saved. The assigned probe has no capture.
- **Probe** opens the same copy and refreshes the assigned table probe once.
- **Full** opens the same copy without refreshing the probe. In this disposable profile only, the fixture and fixed geometry are marked static, excluding the coffee table and both spill lights. Static shadow reuse also changes the moving-table workload.

The retained reverse pass ran Full, Probe, Direct, Control and the forward pass ran Control, Direct, Probe, Full. F measures still, table, camera in order and R reverses the motion order as well. An earlier exploratory forward pass was excluded because its control setup reset the fixture shadow settings and failed the image check. The corrected control, direct and probe captures match R8.0 and R8.5 exactly. All four cases reproduced their three PNG hashes across both orders.

### Warm playback

Camera 3, 15 cm horizontal excursions over 60 frames. Each row uses 21 timestamped GPU frames measured separately from 30 warmup and 180 measured playback frames. Host time covers pose update through submission. Interval measures consecutive animation callbacks. Late means over 25 ms. Drain measures the final queue wait. The harness samples draw and write counters on a separate frame. No measurement code runs in ordinary editor playback.

Times are **median / p95** in milliseconds. Bold p95 values exceed 16.67 ms GPU or 5 ms host. The small GPU sample puts p95 at the second slowest frame. Treat single misses and differences between orders cautiously.

| Run | Motion | GPU | Host | Interval | Late | Drain | Draws |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| F Control | still | 6.75 / 14.156 | 2.4 / 3.4 | 16.7 / 16.8 | 0 | 18.2 | 253 |
| F Control | table | 15.204 / **18.678** | 3.1 / 3.9 | 16.7 / 16.8 | 0 | 22.2 | 1166 |
| F Control | camera | 11.534 / **25.1** | 1.9 / 2.9 | 16.7 / 16.7 | 0 | 22.2 | 253 |
| F Direct | still | 7.274 / 14.156 | 2.2 / 3.2 | 16.7 / 16.7 | 0 | 15.2 | 255 |
| F Direct | table | 16.253 / **19.005** | 2.3 / 3.1 | 16.7 / 16.7 | 0 | 32 | 1168 |
| F Direct | camera | 14.549 / **21.037** | 2.4 / 3.8 | 16.7 / 16.7 | 0 | 13.4 | 255 |
| F Probe | still | 7.537 / 12.911 | 2.3 / 3.2 | 16.7 / 16.8 | 0 | 30.8 | 255 |
| F Probe | table | 14.746 / **26.28** | 3.05 / 4.5 | 16.7 / 16.7 | 0 | 23 | 1168 |
| F Probe | camera | 14.287 / **20.382** | 1.7 / 2.4 | 16.7 / 16.8 | 0 | 66.7 | 255 |
| F Full | still | 10.682 / **17.302** | 2.4 / 4.3 | 16.7 / 16.7 | 0 | 10.8 | 261 |
| F Full | table | 9.765 / **18.678** | 2.4 / 3.5 | 16.7 / 16.8 | 9 | 85 | 381 |
| F Full | camera | 9.503 / **19.137** | 1.7 / 2.6 | 16.7 / 16.7 | 0 | 40 | 261 |
| R Full | still | 12.583 / **21.692** | 2.7 / 4.2 | 16.7 / 16.7 | 0 | 9.7 | 261 |
| R Full | table | 19.726 / **29.753** | 3.4 / **8.1** | 16.7 / 16.8 | 7 | 109.9 | 381 |
| R Full | camera | 8.061 / **17.105** | 2 / 3.1 | 16.7 / 16.8 | 0 | 25.6 | 261 |
| R Probe | still | 9.11 / **18.874** | 2.7 / 3.9 | 16.7 / 16.7 | 0 | 19.6 | 255 |
| R Probe | table | 14.352 / **20.578** | 4.7 / **7.8** | 16.7 / 16.7 | 0 | 17.9 | 1168 |
| R Probe | camera | 8.52 / 15.86 | 2.7 / 3.9 | 16.7 / 16.8 | 0 | 32 | 255 |
| R Direct | still | 8.258 / **22.217** | 3 / 3.9 | 16.7 / 16.8 | 0 | 16 | 255 |
| R Direct | table | 7.799 / 13.435 | 6 / **8.9** | 16.7 / 16.8 | 1 | 26.5 | 1168 |
| R Direct | camera | 10.879 / 14.877 | 2.6 / 4 | 16.7 / 16.7 | 0 | 12.8 | 255 |
| R Control | still | 10.551 / **25.494** | 2.4 / 3.2 | 16.7 / 16.7 | 0 | 20.4 | 253 |
| R Control | table | 11.403 / 15.401 | 2.7 / 3.6 | 16.7 / 16.7 | 0 | 17.2 | 1166 |
| R Control | camera | 6.357 / 13.042 | 5 / **6.7** | 16.7 / 16.8 | 0 | 14.8 | 253 |

- **Direct.** The unchanged control already misses GPU budget on the forward camera and table and reverse still. Direct misses on the forward camera and table and reverse still as well. Relative to Control, direct camera p95 changes by −4.063 ms forward and +1.835 ms reverse. The reverse table host p95 reaches 8.9 ms, but the forward run improves over Control. Keep the [camera timing investigation](rendering-r4.md#timing-investigation-and-remaining-work) open. There is no consistent new direct timing miss across orders.
- **Probe.** Table GPU p95 rises by 7.275 ms forward and 7.143 ms reverse compared with Direct. Deferred lighting p95 also rises, from 15.401 to 17.891 ms and from 11.272 to 16.515 ms. Draw and write counts stay fixed. Pass percentiles need not occur on the same frame. Keep refresh manual for stills and check the target device before using it during playback.
- **Full.** GPU p95 exceeds budget on all six workloads. Table motion produces 9 and 7 late intervals, despite fewer shadow draws. The reverse run spends 25.166 ms at p95 in deferred lighting alone. This is worse than the isolated 16.712 ms reverse table miss in [R7.7](rendering-r7.7.md#performance). The finishes, static selection relative to Direct and machine load complicate attribution. Investigate the lighting pass and queue drain before increasing bake density.
- **Order sensitivity.** The last motion type in each order frequently misses budget, even in Control. Chrome also logged display-link warnings in headless mode. These callback intervals measure scheduling. They cannot establish presentation cadence on a physical display. A sustained, interleaved trace with power and temperature measurements would help separate load from effect cost.

### Moving-table investigation

A [separate session](../tests/performance/table-isolation.mjs) held the copy, camera, materials and exposure fixed. It ran the four cases below in order, then immediately repeated them in reverse. Each column gives the first and second p95 values in ms. All eight runs had zero late intervals.

| State | GPU p95 | Host p95 | Draws |
| --- | ---: | ---: | ---: |
| Refreshed table probe | 15.204 / 26.935 | 3.8 / 3.6 | 1,168 |
| Assigned, uncaptured | 25.231 / 20.382 | 5.6 / 3.8 | 1,168 |
| Unassigned | 17.826 / 18.088 | 3.9 / 4.0 | 1,168 |
| Unassigned, static shadow reuse | 13.238 / 20.840 | 4.5 / 3.1 | 375 |

The refreshed probe delta changes sign within this session. The 7 ms difference in the main runs warrants profiling reflection sampling. Its cost remains uncertain. An uncaptured assignment and an unassigned probe produce identical direct images and GPU submission counts. Host p95 changes by +1.7 ms then −0.2 ms. No repeatable host penalty was isolated.

Marking the 1,083 fixed placements and fixture static in memory preserves the direct image and removes 793 draws while the table moves. It does not reliably meet the timing budget. Keep static eligibility an authoring choice. Recheck with longer interleaved samples before changing saved flags or the renderer.

### Opening, editing and capture

All times in milliseconds. Cold includes viewport creation, local API requests, assets, environment and first completed draw. Operating system caches may be warm. Setup measures one probe refresh or a fresh Full bake after static selection. Preview is the range for switching temporary Fixture and Night presets through a completed draw before optional setup. Restore exits the preview. Capture includes stabilization, GPU readback and PNG encoding. The three values follow camera order.

| Run | Cold | Setup | Preview | Restore | Capture 1 / 2 / 3 | Peak RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| F Control | 15239.7 | — | 12.9–54.2 | 19 | 148.9 / 121.8 / 113.5 | 1010 |
| F Direct | 9294.6 | — | 29.9–39.7 | 45.6 | 259.9 / 208.3 / 200.6 | 1199 |
| F Probe | 9683.3 | 190.9 | 17.7–28.4 | 28.8 | 190.5 / 173.6 / 165.1 | 1166 |
| F Full | 9800.1 | 69853.3 | 20.1–37.8 | 46.9 | 269.9 / 140.4 / 133.2 | 1177 |
| R Full | 9229.3 | 70811.9 | 21.3–33.5 | 38.9 | 269 / 143.4 / 149.5 | 1154 |
| R Probe | 14615.4 | 353.4 | 22.2–22.5 | 27.3 | 222.8 / 216.2 / 181.9 | 1092 |
| R Direct | 8284.9 | — | 20.5–29.2 | 21.6 | 146 / 128.2 / 132.5 | 1120 |
| R Control | 9407.6 | — | 13.6–27.5 | 19.9 | 156.8 / 121.6 / 153.2 | 1071 |

Chrome process-tree RSS was sampled once per second across the run. This can double count shared pages and miss short peaks. WebGPU exposes no whole-device peak here. The forward Full run also exports comparison images after timing.

### Draws, uploads and resident resources

- All cases retain 1,205 placements, 95 unique mesh resources and 1,354,440 bytes of mesh buffers. The calibrated finishes split two additional batches, from 251 to 253. This adds two draws and six buffer writes to a direct frame. Full adds another six draws.
- Still and table frames write 198,964 bytes in 755 calls for Control or 761 calls in the copy. Camera frames write 201,332 bytes in 759 or 765 calls. No sampled frame issued a texture write.
- Resident environment resources total 17,088,496 bytes. The probe adds 4,194,320 bytes. Tracked environment resources peaked at 34,062,320 bytes during setup. Full retains 23,232,276 additional bytes of indirect lighting resources.

## Verification

The [offline checks](../tests/performance/final-checks.mjs) enforce the three camera references, capture hashes, lighting state, motion order, sample counts, geometry, uploads and draw counts. Timing misses remain in the report. The live review checks the image after preset preview and every playback stop. The edit revision and undo and redo depths stayed at zero. The saved project and asset fingerprints matched the [R8.5 archive](../tests/performance/rendering-r8.5.json) after the runs.

Run `npm run test:calibration` offline. To repeat on the original machine with the unchanged projects, local editor API on port 3000 and WebGPU Chrome, use a new directory. Run sequentially on an idle machine.

```sh
D=$(mktemp -d)
node tests/performance/run-final-review.mjs "$D"
node tests/performance/run-table-isolation.mjs "$D/isolation.json"
node tests/performance/final-results.mjs "$D" "$D/review.json"
```
