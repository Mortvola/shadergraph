# R9 — Rendering and runtime performance

**R9 complete · budgets partially met · December 23, 2026** · [Rendering roadmap](rendering-system.md) · [R8.6 review](rendering-r8.6.md) · [Game restoration](game-restoration-and-shared-runtime.md)

**Goal.** Keep interactive scenes responsive as more objects move, effects overlap and applications run for longer. Use the Music Room to protect existing rendering quality and a repeatable tactical encounter to expose costs that a furnished room cannot exercise. Carry the same tests into the standalone runtime.

**Next step.** Carry the [R9.9 results and open costs](rendering-r9.9.md) into [G1 runtime architecture and recovery](game-restoration-and-shared-runtime.md#runtime-acceptance-checks).

## Starting evidence

The [R8.6 archive](../tests/performance/rendering-r8.6.json) covers an Apple M1 MacBook Air with 8 GiB, headless Chrome 159.0.8154.113 and WebGPU Metal. These observations describe that setup. Re-establish the baseline when the browser, device or workload changes.

| Observation | Question to answer |
| --- | --- |
| Calibrated Night used 761 buffer writes totaling 198,964 bytes on a sampled still frame, versus 755 writes and the same byte count for Control. | Which buffers change, which are rewritten with identical data, and what is the CPU cost of preparing them? |
| Static shadow reuse reduced moving-table draws from 1,168 to 375 with identical direct output. Timing gains varied. | How much work disappears from each shadow pass, and what still limits the frame? |
| Refreshing the table probe added about 7 ms to moving-table GPU p95 in both main orders. The difference changed sign in the separate session. | Does reflection sampling have a repeatable cost under sustained load? |
| Full bounce exceeded 16.67 ms GPU p95 in all six cases. Moving the table produced 9 and 7 late intervals. Bright spots remained on the door and beside the switch. | Separate the cost of sampling baked light from static shadow reuse. Trace the visual defect independently. |
| The unchanged control also missed timing targets. The last motion case in each order often ran slowly. | How much variation follows run order, scheduling, queue depth or sustained device load? |

The [R8.6 viewer](rendering-comparisons/calibrated/index.html) remains the visual reference. Keep Calibrated Night on direct lighting, with manual table reflections and experimental Full bounce. Preserve existing project data, camera settings and static flags.

## Measurement contract

### Budgets and decisions

| Metric | Initial policy |
| --- | --- |
| Warm host submission | Retain the Music Room p95 target of **5 ms** from pose update through submission. Record simulation, worker waits and UI work separately. |
| Warm GPU frame | Retain **16.67 ms p95** for the reference workload. Report whole frames and individual passes. Host and GPU can overlap. |
| Frame pacing | Report median and p95 callback intervals, counts and fractions over 25 ms, consecutive late frames and final queue drain. Distinguish callback timing from visible presentation. |
| Dynamic scenes | Establish representative player counts and effect loads in R9.1. Publish measured baselines and proposed budgets before optimizing. Keep stress limits separate from normal play. |
| Memory and lifetime | Report tracked allocations by owner, peak and steady bytes, process memory sampling interval and retained resources after teardown. Explain caches and investigate growth across repeated cycles. |
| Correctness | Preserve authored state, undo and redo, instance isolation, rendering quality, gameplay outcomes and input behavior. An optimization that skips required work fails this check. |

Record budget misses even when the control also misses. Distinguish a pre-existing miss, a repeatable regression, a repeatable improvement and an inconclusive result. A lower draw count or a single fast run is insufficient evidence of a frame-time improvement.

### Trial protocol

1. Record code and content revisions, fixture, asset fingerprints, seed, browser and adapter, display mode, power conditions when available, resolution, render scale, effect settings, camera and movement trace. Record unavailable measurements explicitly.
2. Separate cold startup, loading and shader compilation from first use, edits, bake, probe refresh, capture, warmed playback and teardown. Use independent profiles for cold trials and matched warm sessions for comparisons.
3. Preserve the [R8.6 procedure](rendering-r8.6.md#warm-playback) as a compatibility run. It used 21 separately sampled GPU frames and 180 playback intervals after 30 warmups. Its GPU p95 is the second slowest sample. Keep sustained results in a separate series.
4. For R9.0, start with three paired blocks per order, 120 warmup frames and 600 measured playback frames per case. Alternate A/B and B/A, rotate motion order and include identical A/A controls. Record actual sample counts and elapsed time. Adjust the proposed lengths if the pilot shows instability, then freeze the procedure before comparing candidates.
5. Compare host and interval runs with diagnostics disabled against instrumented trials. Collect timestamp queries asynchronously in bounded batches. Count uploads and draw calls in separate samples. Avoid serializing every submission with a GPU queue wait. Record lost samples and unsupported timestamp queries. Never substitute CPU elapsed time for GPU time.
6. Save per-run summaries and the underlying timing samples needed to reproduce percentiles. Report paired differences and their spread. Derive a noise threshold for each workload from A/A trials before examining candidate results. Require consistent direction across orders and a difference beyond that threshold to claim an improvement. Investigate disagreement before changing defaults.
7. Match the work performed. Verify camera poses, lights, active effects, visible objects, scene revisions, sample counts and final state. Compare exact image hashes on deterministic runs. For differences, publish matched images and explain any tolerance or intentional correction. Keep invalid runs separate from valid slow runs.

## Benchmark fixtures

| Fixture | Scenarios | Correctness checks |
| --- | --- | --- |
| Music Room control | Project 21, scene 260 using the [R8.0 controls](rendering-r8.0.md). Capture all three Output cameras at 1400 × 1050. Measure still, moving table and moving camera on camera 3. | Preserve fixture shadow settings, original lenses, environment and camera poses. Match the archived control. |
| Calibrated Night | Project 22, scene 261 as opened, probe unassigned, assigned without capture, refreshed, static direct and static Full. Change one variable per pair in disposable sessions. | Match [saved views](rendering-r8.5.md). Compare Full against the same static selection without bounce. Verify moving objects cast current shadows and leave no imprint. |
| Synthetic arena | Authored primitives, fixed obstacles, two opposing actors, a camera and lights. Replay seeded movement, targeting, attacks and a restart. | Confirm identical final positions, event order, hit counts and object lifetimes at different presentation rates. |
| Effects and population sweep | Start with one actor per side. Increase actor count, simultaneous projectiles, particle emitters and moving lights independently, then combine them. Include one shared material with per-instance changes. | Verify unchanged siblings, stable batch identity where expected, correct expiry and no dropped effects. Record the first load that exceeds budget. |
| Long session | Repeat spawn, movement, cancellation, destruction, scene reload and restart. Exercise input and path replanning while objects disappear. | Track stale handles, worker replies, listeners, caches, pending loads and GPU allocations. Compare equivalent checkpoints after resources retire. |

Local IDs are locators. Verify the expected content before accepting a result. Build the synthetic workload with current capabilities and use recorded paths or deterministic stand-ins where game services are unavailable. Clearly label simulated work. Measure real navigation, scripts and UI when those integrations arrive. The obsolete game endpoint and missing character assets do not block R9.

## Milestones

### R9.0 — Reliable measurement infrastructure

**Completed December 22, 2026.** [Pilot results and frozen protocol](rendering-r9.0.md) · [Measurements](../tests/performance/rendering-r9.0.json). All 18,000 requested GPU samples were collected. The A/A controls leave smaller timing changes unresolved.

Audit [GPU timing](../src/Renderer/GpuTiming.ts), [playback sampling](../tests/performance/frame-times.mjs), [render counters](../tests/performance/render-counters.mjs) and [memory sampling](../tests/performance/sample-review.mjs). Add a sustained benchmark mode with pass attribution, frame identifiers and reproducible reports. Measure the overhead of instrumentation.

**Exit criteria.** Publish A/A variation, the moving-table pilot, a frozen trial protocol and a supported-device matrix. Tests reject missing or mismatched samples and preserve slow valid trials. Diagnostic work is absent from ordinary playback.

### R9.1 — Static and dynamic benchmark scenes

**Completed December 22, 2026.** [Results, captures and reproduction](rendering-r9.1.md). All 18 room captures matched and all 24 arena restarts released tracked buffers.

Build the fixture set and version its inputs. Keep simulation ticks, recorded input, asynchronous completions and presentation cadence distinguishable. Coordinate the arena with [G1](game-restoration-and-shared-runtime.md#proposed-milestones) so it can later exercise the standalone application.

**Exit criteria.** A clean run reproduces the room controls and seeded arena outcomes. Publish baseline captures, workload sizes, normal and stress cases, timings, resource counts and proposed dynamic budgets. Document what the synthetic case omits.

### R9.2 — GPU buffer uploads

**Completed December 22, 2026.** [Upload audit, implementation and paired results](rendering-r9.2.md). Calibrated Night now submits a single 4-byte shader clock write when unchanged. The timing comparison remains inconclusive.

Attribute write calls and bytes to camera, frame, light, material, transform, instance and particle data. Compare unchanged frames with a single changed field, a moving parent and many independent edits. Measure data preparation, uploads and allocation pressure separately. Evaluate dirty ranges or batching only for demonstrated costs.

**Exit criteria.** Account for the still-frame writes and explain required updates. Test first use, no change, partial edits, shared materials, resource replacement and device recreation. Verify correct data after each transition and publish measured tradeoffs.

### R9.3 — Transform updates and scene traversal

**Completed December 22, 2026.** [Measurements and reference checks](rendering-r9.3.md). A single leaf change in a wide graph now visits 3 nodes instead of 515. All checked transforms, bounds, visible placements and picks agreed with full recomputation.

Measure visited and recomputed nodes, world matrices, bounds, visibility, picking and allocations. Test deep and wide hierarchies, idle roots, parent motion, reparenting, animation, runtime writes and subtree removal. Compare candidate updates with a full recomputation.

**Exit criteria.** World transforms, bounds, visibility and picking agree with the reference. Report how work scales with changed nodes. Preserve [runtime property isolation](property-system.md#preview-play-and-scripting) and avoid recurring authoring reads, inheritance resolution and asset lookups.

### R9.4 — Static geometry and shadow rendering

**Completed December 22, 2026.** [Shadow measurements and reference checks](rendering-r9.4.md). All 176 frames matched full redraws. Warm static depth reduced table shadow draws from 913 to 120. Timing remained inconclusive. Investigate fragmented actor draws separately.

Repeat the [table isolation study](../tests/performance/table-isolation.mjs) with per-light and per-pass timing. Count shadow checks, invalidations, redraws, reused maps and memory. Test moving casters, lights, ancestors, visibility, geometry edits and changes to static eligibility.

**Exit criteria.** Demonstrate correct invalidation and restoration for each transition. Verify an unchanged room, a moving table and moving actors against an uncached reference. Report draw reductions separately from timing gains. Preserve explicit author control over static eligibility.

### R9.5 — Deferred lighting

**Completed December 22, 2026.** [Deferred lighting measurements](rendering-r9.5.md). Direct light loops and point shadow sampling drove much of the room cost. Bypassing bloom saved about 4 ms in the arena and matched all 120 replay frames. Investigate safe exclusion of noncontributing materials while preserving bright emission.

Vary pixel count, material mix, light count, affected screen area and shadow settings independently. Separate geometry, shadow generation, lighting and postprocessing. Use controlled diagnostic variants to locate expensive work before selecting a shader or data-layout change.

**Exit criteria.** Identify the dominant costs or bound the uncertainty. Validate legacy and PBR materials, emissive surfaces, decals, particles and all three cameras. Report GPU time, host preparation and memory costs at matched quality.

### R9.6 — Reflection probes

**Completed December 22, 2026.** [Reflection probe study](rendering-r9.6.md). The earlier 7 ms moving-table gap did not repeat. Warm refresh took 98.7 ms median to publish and retained about 4 MiB. Keep the table probe optional and refresh manually after staging the room.

Compare unassigned, assigned and refreshed states with an identical camera and motion trace. Separate capture and filtering from steady sampling. Measure coverage, roughness, movement, changes to reflected geometry, invalidation, repeated refresh and resource release.

**Exit criteria.** Explain or bound the earlier moving-table timing difference. Retain the [R8.4 highlight and motion checks](rendering-r8.4.md), diffuse tolerances and correct stale or missing-probe behavior. Recommend when to enable reflections.

### R9.7 — Baked lighting performance and artifacts

**Completed December 23, 2026.** The [bake and transport study](rendering-r9.7.md) traced the five bright spots to individual rays hitting the entrance fixture. Full added six draws and increased GPU p95 against static direct lighting. Keep Full experimental and test better sampling before promoting it.

Run two investigations. Measure bake generation, storage, restoration, resident memory and runtime sampling against static direct lighting. Separately reproduce the camera 3 bright spots and inspect receiver coverage, atlas boundaries, filtering, transport and fallback lighting. Treat these as hypotheses.

**Exit criteria.** Publish matched direct and Full views, localized measurements and timing by stage. Include a focused regression case for any correction. Check stale bake rejection and moving receivers. If the cause remains uncertain, retain a reproducible case and keep Full experimental.

### R9.8 — Camera movement and frame scheduling

**Completed December 23, 2026.** The [camera and scheduling study](rendering-r9.8.md) found no consistent GPU penalty for camera motion. Keep the scheduler unchanged. GPU p95 remains above budget, and automatic exposure during repeated cuts warrants further measurement.

Revisit the [R4.6 investigation](rendering-r4.md#timing-investigation-and-remaining-work). Compare stationary and scripted camera movement, editor navigation and Output playback. Trace input, animation, host submission, GPU completion and callback intervals. Compare headless measurements with a visible browser when available.

**Exit criteria.** Account for extra work during camera motion and distinguish scheduling delays from rendering cost. Report late frames and queue drain. Verify focus, camera controls, pause, resume, resize and capture behavior. Record any limits on measuring actual display latency.

### R9.9 — Final performance and regression review

**Completed December 23, 2026.** The [final comparison](rendering-r9.9.md) reproduced the reference images and gameplay traces. Both revisions released tracked resources across 120 restarts each. Uploads fell across all 17 cases. The candidate met both normal timing limits in three of ten room cases and all seven synthetic arena cases.

Repeat the frozen matrix against the unchanged baseline and the combined candidate. Include long sessions and clean teardown. Publish improvements, regressions, unresolved misses and recommendations for each optional effect. Transfer the arena, measurement contract and open issues to the shared runtime plan.

**Exit criteria.** Archive reproducible results, matched images, comparison commands and a budget table. Verify saved data and undo history are unchanged. Identify every unmet target and a specific follow-up. Report project completion and budget attainment separately.

## Delivery rules

- Begin with R9.0 and R9.1. Use their evidence to prioritize R9.2 through R9.8. Record a no-change decision when the cost is negligible or evidence is inconclusive.
- Keep experiments small enough to compare and revert independently. Pair each production change with a focused correctness test and before-and-after measurements. Do not claim a speedup by silently changing resolution, material quality, light count or visibility.
- Reuse existing checks including `npm run test:calibration`, `npm run test:rendering`, `npm run bench:geometry` and `npm run check:properties` as applicable. Document new runner commands and prerequisites when implemented.
- Use read-only access for preserved projects and disposable storage for experiments. Keep private photographs and local asset backups outside benchmark reports.
- Runtime extraction, game rules, model recovery and the scripting language belong to the [restoration plan](game-restoration-and-shared-runtime.md). R9 supplies measurements and regression fixtures for those decisions.
