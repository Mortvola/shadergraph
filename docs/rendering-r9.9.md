# R9.9 — Final performance and regression review

[R9 plan](rendering-r9.md) · [Report](../tests/performance/rendering-r9.9.json) · [Raw samples and arena images](../tests/performance/rendering-r9.9.samples.json.gz) · [Shared runtime handoff](game-restoration-and-shared-runtime.md#r9--performance-work-before-and-during-restoration)

**R9 complete · December 23, 2026. Performance targets partially met.** Keep the upload and traversal changes. Every workload submitted fewer buffer bytes at the same draw count. All seven arena loads met both proposed timing tiers. Three of ten room cases met both normal targets in the candidate run. The remaining room misses warrant profiling before enabling more effects. Proceed with G1 using the frozen workload as a control.

## Budgets and results

Normal limits are 5 ms host and 16.67 ms GPU p95. The provisional stress limits are 10 ms and 33.33 ms for the arena. Values below show baseline → candidate. The final column lists candidate misses against normal limits. Draw and byte counts refer to the separately counted frame. All 20,400 measured frame IDs matched their GPU samples.

| Workload | Host p95 ms | GPU p95 ms | Draws | Upload bytes | Miss |
| --- | ---: | ---: | ---: | ---: | --- |
| Control still | 2.2 → 2.4 | 17.236 → 16.974 | 253 | 198,964 → 4 | GPU |
| Control table | 2.9 → 2.9 | 18.743 → 17.105 | 1,166 | 198,964 → 13,316 | GPU |
| Control camera | 2.3 → 2.2 | 15.598 → 16.122 | 253 | 201,332 → 2,372 | — |
| Calibrated still | 6.2 → 5.6 | 15.532 → 16.056 | 255 | 198,964 → 4 | Host |
| Calibrated table | 9.9 → 7.6 | 16.450 → 16.450 | 1,168 | 198,964 → 13,316 | Host |
| Calibrated camera | 6.4 → 2.7 | 15.729 → 15.139 | 255 | 201,332 → 2,372 | — |
| Unassigned probe, table | 9.6 → 7.5 | 16.515 → 18.416 | 1,168 | 198,964 → 13,316 | Host, GPU |
| Static direct, table | 3.4 → 2.9 | 21.299 → 19.137 | 375 | 198,964 → 13,316 | GPU |
| Refreshed probe, table | 3.0 → 3.5 | 20.709 → 21.496 | 1,168 | 198,964 → 13,316 | GPU |
| Static Full, table | 1.7 → 1.7 | 11.993 → 12.059 | 381 | 198,964 → 13,316 | — |
| Arena normal | .3 → .3 | 10.682 → 10.486 | 18 | 15,332 → 7,104 | — |
| Actors only increased | .4 → .4 | 10.682 → 10.551 | 53 | 25,252 → 15,040 | — |
| Shots only increased | .4 → .4 | 10.617 → 10.682 | 18 | 35,492 → 23,232 | — |
| Emitters only increased | .6 → .5 | 10.551 → 10.682 | 33 | 92,132 → 68,332 | — |
| Lights only increased | .3 → .3 | 11.796 → 11.600 | 18 | 15,332 → 7,104 | — |
| Combined stress | .8 → .8 | 11.665 → 11.600 | 93 | 122,212 → 92,396 | — |
| Overload | 2.1 → 2.1 | 12.321 → 12.190 | 269 | 398,692 → 312,956 | — |

**Frame pacing.** Callback p95 was 16.7–16.8 ms. Baseline had one isolated late interval in the calibrated table trial (1/600). Candidate had zero across 10,200 intervals. Final drain ranged from 8.7 to 22.3 ms baseline and 9.4 to 23.7 ms candidate. The report includes per-case medians, p95, late fractions, streaks, pass ranges and drain.

### Unresolved costs

- **Host.** Both revisions missed at calibrated rest, during table motion and with the probe unassigned. Trace command encoding, shadow submission and garbage collection in the same profile with the [R9.8 diagnostics](rendering-r9.8.md). Compare against plain playback. The calibrated camera passed on the candidate after a baseline miss. Retain it as a timing check.
- **GPU.** Both revisions missed in the control still and table, static direct and refreshed probe cases. Separate full-resolution deferred lighting and composite costs from shadow depth generation. Repeat static and refreshed cases with their matched controls. Unassigned table motion was the sole new GPU miss (+1.901 ms). Its assigned direct counterpart was unchanged. Recheck both orders with identical repeats and the same shadow state. These data do not establish a regression.
- **Full and overload.** The first candidate Full session exceeded the ten-minute browser timeout and yielded no measurements. A fresh process completed the pair. Full generation took 38.70 → 38.49 seconds, and probe refresh took 100.2 → 84.7 ms. The low Full times relative to static direct come from different sessions. Give the paired [R9.7 result](rendering-r9.7.md) more weight. Overload exceeded 5 ms host in the original R9.1 archive. Its pass here does not establish a supported capacity. Repeat with actual navigation, scripts and UI before setting player limits.

## What changed

- [R9.2](rendering-r9.2.md) compares packed instance data with the last submitted words. Each stream uploads at most one changed interval. Empty range overlays reuse their previous count. The CPU mirrors cost 192,800 bytes in Calibrated Night and 113,440 bytes in the stress arena.
- [R9.3](rendering-r9.3.md) skips clean transform branches and uses bounds to reject missed ray picks before triangle tests. The wide fixture visited 3 of 515 nodes for a single leaf edit. A parent edit still updates affected descendants.
- R9.4 through R9.8 measured shadow reuse, light evaluation, reflections, baking and scheduling. Those investigations kept the rendering defaults and authoring model intact.

## Frozen comparison

The [runner](../tests/performance/run-r9-review.mjs) uses the R9.1 baseline `d1a8a025` and combined candidate `a46cd4f5`. The baseline source tree matches the earlier `4619f0e7` renderer used for the [R9.1 archive](rendering-r9.1.md). Both run the same fixture code. A Vite load hook reads the older version of changed renderer sources directly from Git. The runner checks the working source against the candidate. Each configuration uses a fresh headless Chrome profile. Starting order alternates by configuration. Timing runs and lifetime instrumentation are separate.

On December 23, 2026 the Apple M1 MacBook Air had 8 GiB, AC power at the start, Chrome 159.0.8154.113, WebGPU Metal and 1400 × 1050 at 1×. Thermal state was unavailable. The proxy accepts only local editor reads. Every room is checked against [R8.6](rendering-r8.6.md) response fingerprints, placement and resource inventories, camera IDs, exposure, probe and bake state, and three Output PNG hashes. Each trial checks the restored image and unchanged edit revision and undo/redo depths.

Each of the 17 workloads per revision uses one priming frame, 120 warmups and 600 measured intervals. Camera 3 stays selected for room playback. The camera or coffee table moves 15 cm along X and back every 60 frames. Only table motion rebuilds the three local shadow passes. The arena runs one fixed tick per submission after 120 setup ticks. Its first light casts shadows. The counted frame is separate from the timed frames. Setup, capture, probe refresh and bake stay outside warm timings.

This repeats the R9.1 sweep once per revision. Single paired differences flag cases for investigation. They cannot establish a timing improvement or regression. Use the [R9.0 protocol](rendering-r9.0.md) with identical repeats and both orders before making a performance claim. The [R8.6 compatibility series](rendering-r8.6.md#performance) and [R9.8 runs without GPU timestamps](rendering-r9.8.md) remain separate. GPU pass ranges overlap. Callback intervals and queue drain exclude display scanout.

## Correctness and lifetime

All 18 [room views](rendering-comparisons/calibrated/index.html) per revision reproduced the archived PNG hashes. Project and asset response hashes matched. Edit revisions and undo and redo depths were zero before and after playback. The [normal](rendering-comparisons/arena-normal.webp) and [stress](rendering-comparisons/arena-stress.webp) images are unchanged. The samples archive includes the WebPs for all seven arena loads on both revisions. The [seed 9101 replay](../tests/performance/arena-model.mjs) matched event order, hit counts, positions and expiry at 30, 60 and 144 Hz. These are deterministic stand-ins for gameplay.

The separate [lifetime run](../tests/performance/review-lifetime.mjs) kept one renderer per revision across five groups of 24 scene rebuilds, in addition to the frozen normal case’s 24 restarts. Each rebuild submits 37 frames including a matched tick-35 image, supersedes a path request and disposes an actor with another request outstanding. Per revision, 120 requests applied, 240 stale replies were rejected and post-disposal input produced no extra requests. Geometry entries, particle systems, pending requests and tracked buffer counts returned to zero after every restart. An empty submission after each group retired the last shadow owner.

| Metric | Baseline | Candidate |
| --- | ---: | ---: |
| Active and peak geometry / instance bytes | 1,032 / 320,000 | 1,032 / 320,000 |
| Post-collection JS heap at 24 → 120 restarts, bytes | 8,087,112 → 8,231,088 | 8,129,280 → 8,289,276 |
| JS heap after viewport release, bytes | 7,600,652 | 7,637,692 |
| Highest sampled Chrome tree RSS, KiB | 1,230,496 | 1,201,488 |
| Surviving watched objects after 120 restarts | 0 / 600 | 0 / 600 |

At each checkpoint the harness forces collection and checks weak references to roots, actors, playback drivers, emitters and lights. The test also releases the isolated store’s main viewport reference and verifies collection of the renderer itself. Explicit ownership covers mesh and instance buffers. Chrome process-tree RSS is sampled every second during each group and includes shared pages and browser caches. It can miss short peaks. The harness retains growing arrays of weak references and measurements. Heap growth before final release does not by itself show a leak. This accelerated restart test covers object churn. Multi-hour play, real worker messages and streamed asset cancellation remain for [runtime integration](game-restoration-and-shared-runtime.md#runtime-acceptance-checks).

## Effect decisions

| Feature | Recommendation | Follow-up |
| --- | --- | --- |
| [Static shadows](rendering-r9.4.md) | Keep eligibility explicit. Static room geometry removes 793 draws in the table test. | Profile five changing depth layers and cache invalidation together. Confirm savings under moving lights before automatic classification. |
| [Direct light and materials](rendering-r9.5.md) | Keep PBR and authored shadows. The bypass experiments change pixels. | Profile local-light visibility, light bounds and deferred work at full resolution. Test on another adapter. |
| [Bloom and particles](rendering-r9.5.md) | Keep authored bloom optional. Preserve particle counts and sibling material isolation. | Compare lower-cost blur with matched appearance and measure particle overdraw under simultaneous effects. |
| [Reflection probes](rendering-r9.6.md) | Refresh manually after staging, outside playback. Keep the table probe available for close views. | Measure refresh stalls and temporary allocations before scheduling automatic updates. |
| [Baked bounce](rendering-r9.7.md) | Keep Full experimental. Direct lighting remains the room default. | Test additional sampling around bright contributors against the nine archived locations and profile receiver and deferred costs separately. |
| [Camera processing](rendering-r9.8.md) | Keep the scheduler and saved manual exposure. Continue supporting Automatic. | Repeat cuts with fixed gain and matched content. Measure visible presentation separately from GPU timestamps. |

## Reproduction

Use Node 24, the installed project dependencies, both Git revisions, Chrome with timestamp queries and the preserved projects through localhost port 3000. Run sequentially without competing GPU jobs. Use a new directory for each comparison. The runner skips existing case files so an interrupted sweep can resume. The report command validates provenance and the frozen references before writing new files. Use a fresh output prefix.

```sh
npm run bench:r9-review -- /tmp/r9-review
npm run bench:r9-review -- /tmp/r9-review --lifetime
node tests/performance/review-results.mjs /tmp/r9-review /tmp/r9-report
npm run test:r9-review
```

The last command validates the committed samples and recomputes the report offline. It preserves valid slow results. Budget misses are reported independently of correctness failures.

### Property regression check

All eight property workloads passed against a fresh R9.1 baseline. The existing baseline used a different Chrome patch release. The property runner now builds an ES module so the WebAssembly dependency can use top-level await. Both revisions used that same runner and the existing thresholds.

To repeat, use a disposable copy of `d1a8a025` with the same dependencies and copy the current `tests/performance/run.mjs` into its corresponding location. Run the first command there and the second in the candidate checkout with the same browser.

```sh
npm run check:properties -- --capture /tmp/r99-prop-ref.json
npm run check:properties -- --baseline /tmp/r99-prop-ref.json
```
