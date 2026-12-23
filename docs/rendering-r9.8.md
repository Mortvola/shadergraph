# R9.8 — Camera movement and frame scheduling

[R9 plan](rendering-r9.md) · [Results](../tests/performance/rendering-r9.8.json) · [Samples](../tests/performance/rendering-r9.8.samples.json.gz) · [Trace viewer](../tests/performance/scheduling.html) · [R4.6 investigation](rendering-r4.md#timing-investigation-and-remaining-work)

**Completed December 23, 2026.** Keep the current scheduler. Camera motion added uploads without increasing draws or rebuilding shadows. It showed no consistent GPU penalty across orders and display modes. Repeated camera cuts incurred measurable CPU work. The GPU frame budget remains open even at rest. Keep the automatic exposure dependency under investigation before adding more camera effects.

## Playback without GPU diagnostics

Results use Chrome 159.0.8154.113 on Metal. Times are milliseconds. Each p95 column averages the two trial p95s. Drain averages the two end-of-trial queue waits. Late counts cover 1,200 callback intervals per row, with a strict threshold above 25 ms.

| Workload | Host p95 headless / visible | Interval p95 headless / visible | Late headless / visible | Drain headless / visible |
| --- | ---: | ---: | ---: | ---: |
| Output still | 2.85 / 2.20 | 16.67 / 17.35 | 0 / 2 | 12.70 / 16.60 |
| Output motion | 2.95 / 2.05 | 16.67 / 17.35 | 0 / 0 | 12.10 / 19.05 |
| Output repeat | 3.30 / 2.25 | 16.68 / 17.30 | 0 / 1 | 15.80 / 15.00 |
| Scene still | 2.15 / 1.95 | 16.67 / 17.40 | 0 / 0 | 17.55 / 16.50 |
| Scene orbit | 2.70 / 1.90 | 16.67 / 17.30 | 0 / 0 | 16.95 / 18.60 |

Median intervals ranged from 16.666 to 16.700 ms. Visible Chrome had three isolated late intervals out of 6,000 (0.05%). All lasted 33.332 ms. At frame IDs 528, 536 and 1797, callback entry lagged the supplied timestamp by 14.502, 11.868 and 5.268 ms. The preceding host work took 5.9, 4.3 and 3.1 ms. Dispatch plus submission stayed below 16.67 ms in those preceding frames. This rules out a long preceding host submission as the sole explanation. The exact browser or GPU delay remains unknown because those frames had no GPU timing. Headless had zero late intervals. Neither run establishes physical input-to-display latency.

## Instrumented frames

All 19,200 instrumented submissions had matching GPU samples, with zero late callback intervals. The last column measures notification delay from submission every tenth frame, including queued work. Each pair is headless / visible in ms, using the same averaging procedure.

| Workload | Input p95 | Host p95 | GPU frame p95 | Composite p95 | Completion p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Output still | 0 / 0 | 1.95 / 1.90 | 19.56 / 22.12 | 18.68 / 21.30 | 21.35 / 29.05 |
| Output motion | .10 / .10 | 2.65 / 1.95 | 20.25 / 21.89 | 19.30 / 21.17 | 22.25 / 31.15 |
| Output repeat | 0 / 0 | 2.00 / 2.00 | 20.15 / 21.56 | 19.40 / 20.51 | 22.45 / 23.70 |
| Scene still | 0 / 0 | 2.05 / 1.90 | 20.09 / 20.81 | 19.33 / 20.12 | 21.95 / 22.20 |
| Scene orbit | .10 / .10 | 2.15 / 1.95 | 20.02 / 20.71 | 19.24 / 20.09 | 22.65 / 24.75 |
| Automatic still | 0 / 0 | 2.00 / 1.90 | 20.12 / 21.36 | 19.53 / 20.71 | 22.25 / 25.45 |
| Manual cuts | 2.00 / 1.90 | 3.75 / 3.40 | 18.94 / 19.83 | 18.29 / 19.07 | 21.05 / 23.60 |
| Automatic cuts | 2.10 / 1.95 | 3.85 / 3.40 | 20.32 / 22.02 | 19.53 / 21.14 | 22.75 / 24.85 |

All 52 host trials met 5 ms p95. All 32 GPU trials exceeded 16.67 ms p95. Overlapped submissions can sustain regular callbacks while individual GPU ranges exceed one refresh period. The separately sampled completion and final drain times show outstanding work. The visible and headless runs were sequential, so browser presentation, device load and run order cannot be isolated from each other.

**Camera motion.** The counted still frame wrote four time bytes. Scripted motion and orbit wrote 2,372 bytes in five writes. [Camera uniforms](../src/Renderer/RenderView.ts) update two 64-byte matrices and the 16-byte position and exposure vector. The other 2,224 bytes come from [view-space lighting](../src/Renderer/Renderer.ts). All cases used 255 draws including 253 indexed, no texture uploads and zero local shadow rebuilds. The neutral and moving poses reproduced the same respective images across both profiles and orders.

**Cuts and R4.6.** Switching the active camera through Playback every frame includes reference resolution and tracking. It changed the exposure revision 720 times per trial. A manual cut wrote 2,436 bytes including a projection update. The input stage accounts for most of the host increase. Simulation p95 averaged 0.10 ms in every instrumented case.

At rest, Automatic minus Manual GPU p95 changed by +0.917 and +0.197 ms headless and −0.721 and −0.787 ms visible. With cuts, the differences were +1.770 and +0.983 ms headless and +3.146 and +1.245 ms visible. The latter reverse difference falls inside the 1.966 ms visible stationary repeat variation. The composite moved in the same direction on cuts, while the exposure meter itself measured about 0.6 ms p95. The composite consumes the metered gain, and overlapping ranges cannot isolate the cost of that dependency. Retain the cut case for a dedicated matched repeat and a fixed-gain control. This sweep does not justify a shader change.

## Measurement contract

Use the Calibrated Night project 22, scene 261 from [R8.5](rendering-r8.5.md), with direct lighting, no bake, and the table probe assigned but uncaptured. Both Chrome profiles use the same 1400 × 1050 backing store. A visible browser can clip or scale this canvas. The tests check document visibility, input focus, scene history, asset fingerprints, restored poses, and exact Output PNG and WebP references. The source revision is `c881e1c4` on an Apple M1 MacBook Air with 8 GiB, on AC power. Thermal state and display scanout are unknown.

- **Output** plays Reference Photo 3 at rest and with a scripted 15 cm cosine translation along world X and back every 60 frames. A second stationary trial measures repeat variation.
- **Scene** runs the editor camera without playback. Match the entrance camera pose and lens, then compare rest with a 1.5° horizontal orbit and return over 60 frames. A synthetic canvas wheel event calls the editor camera API at the viewport’s 0.2° per delta unit. This isolates navigation from React, overlays, selection, and physical input delivery. Scene has its own display settings. Compare motion against rest within each mode.
- **Exposure** compares Manual and Automatic at rest and during cuts between the saved piano and entrance cameras every frame. The cameras change framing and visible content. Compare exposure settings within each sequence. Only the diagnostic trials include Automatic and cuts.
- **Ordering** follows the [trial plan](../tests/performance/schedule-plan.mjs) and its reverse in one fresh profile per display mode. Each trial primes one frame, warms 120 and measures 600. The first five cases run without GPU diagnostics, then eight cases run instrumented. Reverse the complete sequence for the second pass. Each display therefore measures 15,600 intervals. This is a diagnostic sweep with two orders. Use [R9.0](rendering-r9.0.md) replication before accepting an optimization. The identical Output repeats measure noise for Output still. They provide context for the other cases without establishing their own noise thresholds.

## Reading the trace

Serve the repository through the editor dev server and open [the viewer](http://localhost:3000/tests/performance/scheduling.html). Select a trial, jump to a late interval and step back one frame to inspect the preceding submission. The archive stores milliseconds and frame IDs. A missing range is represented by null.

1. The [trace](../tests/performance/schedule-trace.mjs) mirrors the renderer’s requestAnimationFrame followed by a zero-delay timer. Interval uses successive animation timestamps. Arrival is callback entry minus that timestamp. Timer measures the wait from callback entry to the posted task. Neither is a direct measurement of user input latency.
2. Host starts at task entry and ends when renderFrame returns. It includes synthetic input, simulation up to view resolution, view preparation and encoding through queue submission, and the return path. The simulation interval includes playback evaluation or editor transform updates. It does not isolate an individual animation clip.
3. Diagnostic runs attach bounded, asynchronous GPU timestamps and request a queue completion notification every tenth measured submission. Completion includes earlier queued work and callback delivery. GPU pass ranges can overlap. Final drain waits once after the last submission. Counts and image hashes come from separate frames.
4. The raw host rows contain frame ID, interval, arrival, timer, input and total host, followed in diagnostic trials by simulation, encoding through submission, return and sampled completion. GPU rows follow the [sustained format](../tests/performance/sustained-gpu.mjs) with final composite and exposure meter appended. The report retains both orders, late fractions, longest streaks, drain and paired differences.

## Control checks

Both profiles kept the input focused through the synthetic wheel sequence. Playback time held at 0.016 seconds while paused and advanced to 0.032 after resume. Resizing to 700 × 525 and back restored the saved third camera’s PNG and WebP hashes. The [viewport test](../tests/rendering/viewport-lifetime.jsx) also covers 60 mode transitions, four active-session teardowns and shader preview isolation. Its circle check now tracks the last count written per GPU buffer because the renderer reuses empty lists.

Run `npm run test:viewport` and `npm run test:inspector-saved` for actual UI coverage, including wheel controls, focus, navigation, camera switching and pause behavior. The saved inspector requires the sibling server and disposable database harness. Its initial failure did not reproduce on a logged rerun. The cause remains unknown.

## Reproduction

Use Node 24, WebGPU Chrome with timestamp queries, and the preserved editor data available through localhost port 3000. Run sequentially with fresh paths. Keep the visible browser uncovered on the active desktop. The runners use disposable profiles and a GET-only API proxy. Append `--smoke` to a browser command for a short functional check. The report requires full runs.

```sh
npm run bench:scheduling -- /tmp/schedule-headless.json
npm run bench:scheduling -- /tmp/schedule-visible.json --visible
node tests/performance/schedule-results.mjs /tmp/schedule-headless.json /tmp/schedule-visible.json /tmp/schedule
npm run test:scheduling
```

The final command replays the committed samples offline. Timings depend on the device, browser, thermal load, display and scheduling conditions.
