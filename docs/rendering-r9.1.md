# R9.1 — Static and dynamic benchmarks

December 22, 2026 · [Plan](rendering-r9.md) · [Report](../tests/performance/rendering-r9.1.json) · [Samples and arena captures](../tests/performance/rendering-r9.1.samples.json.gz)

**Start R9.2 with the room's unchanged uploads.** The still and moving-table frames each wrote 198,964 bytes. Static shadow reuse reduced the moving-table draw count from 1,168 to 375 with the same upload volume. The arena first crossed the proposed normal host budget at the largest combined load.

## Measurement conditions

Editor revision `4619f0e7` with the R9.1 harness, Chrome 159.0.8154.113, WebGPU metal-3, 1400 × 1050. Each configuration used a fresh headless profile. Each timed task used one priming frame, 120 warmups and 600 measured frames. All 10,200 frame IDs matched their GPU samples. No interval exceeded 25 ms. Draw and upload counts come from a separate single frame. Host and GPU columns give p95 milliseconds. GPU ranges can overlap.

This is one baseline sweep. Use [R9.0 paired blocks and workload-specific A/A thresholds](rendering-r9.0.md) before claiming a speed change. Host timing includes simulation and submission. The GPU column measures timestamp ranges. Neither measures input latency.

## Rooms

The [saved views](rendering-comparisons/calibrated/index.html) cover all distinct images. All 18 Output PNG hashes, camera IDs, EVs and API input fingerprints matched [R8.6](rendering-r8.6.md). The unassigned and static direct cases match direct pixels. The runner separately checks probe and bake bindings, restored images and edit history. Both rooms have 1,205 placements, 177,560 triangles and 95 surfaces. Control uses 251 batches and calibrated uses 253.

| Scene and task | Host | GPU | Draws | Buffer bytes |
| --- | ---: | ---: | ---: | ---: |
| Control still | 2.6 | 8.126 | 253 | 198964 |
| Control table | 3.3 | 6.226 | 1166 | 198964 |
| Control camera | 2.6 | 7.274 | 253 | 201332 |
| Calibrated camera | 5.5 | 10.355 | 255 | 201332 |
| Calibrated table | 7.8 | 10.617 | 1168 | 198964 |
| Calibrated still | 4.0 | 7.274 | 255 | 198964 |
| Unassigned table | 7.2 | 10.617 | 1168 | 198964 |
| Static direct table | 6.0 | 11.862 | 375 | 198964 |
| Refreshed probe table | 7.9 | 11.600 | 1168 | 198964 |
| Static Full table | 6.0 | 12.255 | 381 | 198964 |

Project 21 scene 260 uses the R8.0 control settings. Project 22 scene 261 opens with a probe assigned and awaiting capture. Static direct and Full share the fixed selection, excluding the table and spill lights. Refresh took 118 ms and Full bake took 64.07 s outside playback. Full added 23,232,276 resident indirect bytes. Camera 3 stays selected for timing. The camera or table moves 15 cm along X and returns every 60 frames. Each moving-table frame rebuilt three shadow passes. Still and camera motion rebuilt none. Restoration checks catch residual changes after playback. They do not inspect every moving pixel.

## Arena

[Normal capture](rendering-comparisons/arena-normal.webp) · [Stress capture](rendering-comparisons/arena-stress.webp) · [Simulation](../tests/performance/arena-model.mjs) · [Renderer fixture](../tests/performance/fixture-arena.mjs)

Proposed normal p95 limits are **5 ms host and 16.67 ms GPU** to leave host time for application work at 60 Hz. Use **10 ms host and 33.33 ms GPU** for a 30 Hz stress target. These provisional targets apply to the measured rendering workload. Overload exceeded the normal host limit. All tested loads met the stress limits. The exact crossing between the last two rows remains unknown.

| Case | Actors | Shots | Emitters × 32 | Lights | Host | GPU | Draws | Buffer bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Normal | 2 | 2 | 1 | 1 | 0.6 | 11.534 | 18 | 15332 |
| Actors | 64 | 2 | 1 | 1 | 1.0 | 10.945 | 53 | 25252 |
| Shots | 2 | 128 | 1 | 1 | 1.2 | 11.403 | 18 | 35492 |
| Emitters | 2 | 2 | 16 | 1 | 1.4 | 8.389 | 33 | 92132 |
| Lights | 2 | 2 | 1 | 8 | 1.0 | 13.042 | 18 | 15332 |
| Stress | 64 | 128 | 16 | 8 | 3.4 | 13.107 | 93 | 122212 |
| Overload | 128 | 256 | 64 | 16 | 9.0 | 14.746 | 269 | 398692 |

The arena uses an editor camera, floor, four obstacles, one shared PBR cube batch, one pulsing actor color, pooled shots, seeded billboard bursts and moving point lights. Only the first light casts shadows. Tick 35 supplies the image and counters. Counts are simulated populations. Shots can overlap, and the outer overload ranks extend beyond the floor.

Seed 9101 drives lanes and opposing targets. The browser advances exactly one 60 Hz simulation tick per submission. A 120-tick setup precedes timing warmup. Shots launch at phase 12 and hit at 84 every 120 ticks. Seven volleys complete. Checks compare live populations at phases 35 and 119, sibling color and batch identity at checkpoints, browser events, hit totals and final positions. Offline replay groups the same 840 ticks at 30, 60 and 144 Hz and compares events and state before the final browser tick.

The normal case rebuilds the scene graph 24 times in one renderer, comparing the tick 35 image each time. Each cycle dispatches two movement requests, supersedes one, applies one and destroys the actor with a third outstanding. A post-disposal event checks listener removal. All 48 stale completions were rejected. After each queue drain, pending requests, particle systems, geometry cache entries and tracked live geometry and instance buffers returned to zero. Cumulative allocations included 96 geometry and 144 instance buffers. This check covers explicit buffer ownership, not total GPU or process memory.

For G1, retain the pure tick model as a comparison fixture. Paths, targeting, input and delayed replies are scripted stand-ins. The harness bypasses project loading for the arena and supplies its own playback driver. It omits real rules, navigation workers, collision, character assets, skeletal animation, asset streaming, scripts, UI, networking and application startup. Overlapping effects test throughput. They cannot establish game capacity.

## Reproduction

Run `npm run test:fixtures` offline to validate archived data and regenerate statistics in memory. To repeat the WebGPU sweep, use the [R9.0 environment](rendering-r9.0.md) and the preserved local projects. Choose new output paths. The room proxy permits reads only. The arena requires no project data.

```sh
npm run bench:fixture-rooms -- /tmp/rooms.json
npm run bench:fixture-arena -- /tmp/arena.json
node tests/performance/fixture-results.mjs /tmp/rooms.json /tmp/arena.json
```

The last command compares arena WebPs to the baseline and verifies room controls. Investigate image differences across adapters before accepting new results. A third path argument writes a new report prefix and compressed archive for review. Use `--smoke` after the arena output path for a short normal run excluded from baseline checks.
