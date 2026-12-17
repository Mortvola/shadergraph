# Property performance benchmarks

Run from the editor repository after installing dependencies. Use a current Chrome or Chromium browser. On macOS the runner looks in Applications for Google Chrome. Elsewhere it looks for `google-chrome` on PATH. Set `CHROME_BIN` to override the executable.

```sh
npm run bench:properties
npm run --silent bench:properties -- --json > /tmp/property-results.json
```

The second command runs the suite again and saves browser and machine details, raw timings and checksums. Compare on the same hardware, power settings and browser build with other demanding applications idle. Repeat with fresh browsers before drawing conclusions from small changes.

The [runner](../tests/performance/run.mjs) builds an in-memory production bundle with Vite and runs it in headless Chrome with a disposable profile. It skips editor store startup. The [workloads](../tests/performance/properties.mjs) use production components with synthetic data. No game server, project database or asset downloads are needed. Measurements cover CPU-side work. They exclude GPU uploads, drawing, browser frame scheduling and Inspector rendering.

## What one step measures

| Workload | Timed operation |
| --- | --- |
| plain | Sum 1,048,576 direct numeric field reads across 1,024 objects. |
| property | Repeat the same loop and checksum using 1,024 MobX-backed `PSNumber.get()` fields outside a reaction. |
| runtime | Repeat the plain loop using 1,024 live `ParticleRuntime.emissionRate` accessors. This workload was added in milestone 2. |
| instantiate | Populate a fresh scene cache from prepared descriptors and expand 64 placements through four prefab levels with inherited scale and placement-specific translation. Each placement has 16 nodes, for 1,024 expanded nodes. |
| staticScene | Check an unchanged 2,048-node tree with eight children per branch. Since 6.3 the clean root skips traversal. Time 131,072 calls per sample and report time per call to accommodate browser clock resolution. |
| animation | Set live player speed to 2 and back to 1 at the same instant, advance one looping player by a 60 Hz tick, sample 512 bound linear translation tracks and update the 513-node hierarchy. Check that the paired writes leave no extra command, preserve the original source and never rebind tracks. |
| script | Call `translateBy(1, 0, 0)` 1,048,576 times across 1,024 cached live transforms. Timing includes invalidation. After each sample, update the hierarchy and verify world positions outside the timed loop. There is no script host overhead. |
| particles | Simulate one 60 Hz tick with 10,000 live particles, seed 3, sphere emission, 60-second lifetime and collisions disabled. Setup fills the emitter. Presentation is excluded. |

The suite checks outputs including inheritance, track binding count, sampled positions, particle count, checksums and isolation of live edits. Scene fixtures guard against entering the save queue or recording history. After initialization the tree workloads guard against calling `Scene.getModifiers` and playback guards against rebuilding bindings. These checks cover those specific entry points. Update them when replacing the underlying APIs.

## Baseline on 2026-12-15

Editor source at `2dad3e4`, Apple M1 arm64, Darwin 25.5.0, Chrome 159.0.8154.59, V8 15.9.128.52, Node 24.15.0. One invocation follows. For each workload, the runner performs 12 warm-up steps, collects garbage, then measures three consecutive batches of 30 steps. Times are elapsed milliseconds measured inside the browser. Median and p95 use nearest ranks across all 90 steps. Setup is a single observation before warm-up. For instantiate, setup prepares the fixture and the measured step includes expansion.

| Workload | Setup ms | Batch medians ms | Median ms | p95 ms |
| --- | ---: | --- | ---: | ---: |
| plain | 0.3 | 1.1 / 1.1 / 1.1 | 1.1 | 1.2 |
| property | 6.2 | 20.7 / 20.4 / 20.5 | 20.5 | 21.6 |
| instantiate | 0.3 | 32.5 / 33.3 / 33.6 | 33.0 | 37.5 |
| staticScene | 98.1 | 0.9 / 0.9 / 0.8 | 0.9 | 1.2 |
| animation | 33.2 | 1.4 / 1.1 / 1.0 | 1.1 | 1.7 |
| script | 40.7 | 3.2 / 3.1 / 3.2 | 3.2 | 3.4 |
| particles | 145.6 | 3.6 / 3.5 / 3.5 | 3.5 | 3.8 |

The scalar loop took about 19 times as long with wrapped reads. This ratio applies to that loop alone. A separate Chrome launch produced matching checksums across all workloads, with a 28.7 ms prefab median and a 3.1 ms particle median. Use repeated measurements when setting regression budgets.

### Memory and garbage collection

Heap is the difference in used JavaScript heap after forced collection before setup and after warm-up. It includes live fixtures and engine overhead. Allocation estimates come from a separate 20-step DevTools sampling pass at 16 KiB intervals, including collected objects. Zero means no observed samples. GC counts and summed event durations cover another 20 steps traced for MinorGC and MajorGC. Profiling is disabled during timing.

| Workload | Retained MiB | Estimated KiB/step | GC events | Total GC ms |
| --- | ---: | ---: | ---: | ---: |
| plain | 0.03 | 0 | 0 | 0 |
| property | 1.56 | 0 | 0 | 0 |
| instantiate | 15.19 | 29,499.8 | 27 | 42.63 |
| staticScene | 24.81 | 8,940.7 | 127 | 6.16 |
| animation | 7.19 | 1,216.6 | 13 | 1.47 |
| script | 12.46 | 0.8 | 0 | 0 |
| particles | 5.97 | 3,675.6 | 73 | 4.27 |

Allocation estimates include the full measured workload and harness. These original measurements predate the clean-tree shortcut in [SceneGraph.updateTransforms](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) and used direct vector increments for the script workload. Use allocation call stacks to establish causes before optimizing.

## Milestone 2 verification

The three-launch check on the M1 above passed all eight workloads without changing the stored baseline. In the same run, 1,048,576 reads took 0.9 ms for plain fields, 1.1 ms for the live emission rate and 18.9 ms for the authored property wrapper (medians). The runtime workload had a 1.2 ms p95 and no sampled allocations or traced GC events. These measurements apply to the isolated read loop. The 10,000-particle simulation measured 3.1 ms median and 3.4 ms p95. The emitter reads its rate once per emission step, so the loop result does not imply a proportional simulation speedup.

## Regression checks

Run `npm run check:runtime` for all four suites in sequence. Each suite launches Chrome three times and compares the same summary against its original reference and, where available, its milestone 10.0 reference. Particle editing has only the original reference. Budget misses leave the command with a nonzero exit status after the remaining suites run. The command writes no reference files.

Run `npm run check:properties` before and after a migration. This launches three fresh Chrome sessions in sequence. Each runs the full suite above. For each metric the check takes the middle of the three results, including the middle of the three p95 values. A single unusually slow launch cannot fail a timing budget. The command prints the measurements and exits with a nonzero status for a failed workload, invalid comparison or exceeded limit. A regression report includes the workload, metric, reference, actual value and limit.

The [reference file](../tests/performance/baseline.json) uses the M1 environment above. The runner checks CPU model, architecture, OS and release, browser build and V8 version. To compare on a different machine or after an update, capture a local reference **before** changing the editor, then use that same file after the change.

```sh
npm run check:properties -- --capture /tmp/editor-before.json
npm run check:properties -- --baseline /tmp/editor-before.json
```

Capture requires a new file. Keep the same workload definitions, browser, hardware and power settings throughout a comparison. Investigate unexpected results by repeating both revisions under similar conditions. Review reference changes separately from the optimization being evaluated.

### Acceptance criteria

All eight workloads must complete all three batches of 30 measured steps on every launch. Each batch checksum must match across launches and against the reference. The save, history, inheritance and binding guards described above must pass on every run. Timing improvements cannot offset a changed result or a failure in another metric.

The runtime accessor must meet the **plain** reference values and checksums. This also works with the original seven-workload reference. A new capture includes runtime measurements for inspection, but the check always uses the direct-field limits for this workload.

The [budget calculation](../tests/performance/budgets.mjs) allows an increase equal to the larger of the two allowances below. A measurement at the limit passes. Absolute allowances account for timer resolution and sampling noise on small measurements.

| Metric | Relative allowance | Minimum allowance |
| --- | ---: | ---: |
| Median step time | 20% | 0.4 ms |
| p95 step time | 25% | 0.5 ms |
| Setup time | 40% | 2 ms |
| Retained JavaScript heap | 10% | 64 KiB |
| Sampled allocation per step | 15% | 4 KiB |
| GC events per 20 steps | 30% | 3 events |
| Total GC time per 20 steps | 50% | 2 ms |

For example, the 10,000-particle reference has a 3.7 ms median and 4.0 ms p95. The corresponding limits are 4.44 ms and 5.0 ms. These are per-workload regression limits. End-to-end frame rate also depends on rendering and other work.

**Calibration.** The single launch documented above illustrates the raw benchmark. For the checked reference, we measured three groups of three browser launches on unchanged editor code. The first group provided memory, collection counts and checksums. For elapsed times, including GC, we used the median of the three group medians. Across groups, prefab creation medians ranged from 29.9 to 38.1 ms, animation from 1.1 to 1.5 ms and script fixture setup from 36.9 to 50.6 ms. Initial tighter limits flagged unchanged code. The allowances are engineering choices based on this observed variation. Setup and GC get more latitude because each launch measures them only once per workload.

Keep ordinary scalar reads allocation-free. The sampling allowance accounts for the harness and profiler. Review hot paths and investigate allocation stacks if sampling detects a repeatable increase. Verify GPU invalidation and uploads in a rendered test when introducing runtime setters.

Run `node --test tests/performance/budgets.test.mjs` to exercise the comparison logic without launching Chrome.


## Milestone 6.3 verification

All eight workloads met the existing budgets across three headless Chrome 159 launches on Apple M1. The median script sample took 3.5 ms and the 95th percentile took 3.8 ms. The animation workload, including hierarchy updates, measured 0.3 ms and 0.6 ms respectively. Neither the script nor the unchanged tree workload recorded sampled allocations or collections during measurement. These CPU timings exclude rendering and do not predict frame rate.

## Rendering regression suite

Run from the editor repository with a WebGPU-capable Chrome installation. The [shared browser launcher](../tests/browser.mjs) honors `CHROME_BIN` and uses a disposable profile. An unavailable adapter fails the test. No project server or database is needed.

```sh
npm run test:rendering
```

The [fixture](../tests/rendering/builtins.mjs) renders a cube under a directional light with the production WebGPU renderer. It supplies material and shader records in memory and omits editor store startup and font loading. It checks center pixels with a tolerance of 25 per RGB channel to allow for differences between graphics backends. It also checks the following behavior.

- The lighting buffer receives one upload when its contents change and none on unchanged frames. Multiple lighting edits before a draw coalesce.
- The directional shadow pass includes or excludes the cube according to the light, the Cube shadow setting and object activation.
- Changing materials replaces the drawable. Parent movement, zero scale, recovery and disabling the cube update picking.
- Player speed affects the rendered position. A partial color track leaves unkeyed light channels live while paused. Scene stop restores the authored image.
- Two cubes can share a pipeline while using different material buffers. Removing one leaves the surviving cube's color and upload count unchanged.
- A pinned material preview masks live writes. Unpinning restores scene animation, and stopping the player reveals the latest live color.
- Four particles share a single emitter upload across two mesh draws. Editing the emitter leaves a cube using the same material asset unchanged.
- Camera rotation, shadow eligibility and replacement light buffers change which uploads are needed. Replacing a material initializes a new placement buffer.
- The fixture rejects one write each for a light, shared material, cube instance and mesh emitter before forwarding to WebGPU. It counts successful submissions and checks that the next use retries without advancing animation or simulation.

The test fails on WebGPU validation errors. Its pixel probes and shadow caster checks cover specific regressions. It does not compare full images or measure GPU frame time.

## Milestone 6.5 verification

The WebGPU fixture passed 13 frames with six lighting buffer uploads. The final three-launch CPU check passed all eight workloads with the existing baseline, checksums and limits. Sampling 512 tracks took 0.3 ms median and 0.6 ms p95. The script workload took 3.5 ms median and 4.0 ms p95, with no sampled allocations or traced collections.

Two earlier three-launch checks measured script p95 at 5.1 and 5.3 ms, exceeding the 4.625 ms limit. Isolated comparisons during the slowdown also exceeded that limit with the previous commit's runtime code. The final check followed a quiet interval. The source of this variability remains uncertain. Keep the current budget and compare both revisions under similar conditions if it recurs.

## Particle migration baseline

Milestone 7.0 captures the corrected simulation before the runtime migration. The [five particle workloads](../tests/performance/particles.mjs) have a [separate reference](../tests/performance/particle-baseline.json). The original eight property workloads and their reference remain in place, including the simple 10,000-particle sphere simulation. Run both checks after changing particle behavior or storage.

```sh
npm run bench:particles
npm run check:particles
npm run check:properties
```

The particle suite needs WebGPU-capable Chrome and uses the same disposable browser, sample counts, heap profiling, collection tracing and regression limits described above. Run benchmarks one at a time. To compare on another machine, first run `npm run check:particles -- --capture /tmp/particles-before.json` on unchanged code. After the change run `npm run check:particles -- --baseline /tmp/particles-before.json`.

### Captured values

Three independent Chrome 159 launches on Apple M1 gave the following medians across launches. Time is milliseconds per step. Heap is retained JS memory after warmup. Allocations are sampled JS heap estimates per step. The collector counts cover a separate 20-step run.

| Workload | Median ms | p95 ms | Heap MiB | Allocated KiB | Collections |
| --- | ---: | ---: | ---: | ---: | ---: |
| burstBirths | 2.7 | 3.5 | 1.04 | 1,333.4 | 11 |
| lifetimeMotion | 8.8 | 9.0 | 0.79 | 989.6 | 19 |
| groundImpacts | 0.7 | 0.9 | 1.58 | 498.3 | 10 |
| billboardPose | 4.2 | 4.4 | 1.41 | 1,250.4 | 25 |
| billboardDraw | 6.2 | 8.8 | 1.38 | 1,504.8 | 31 |

Each fixture uses seed 17 and a Box emitter. The suite checks live counts and compares three batches of deterministic sample checksums. See the [simulation tests](../tests/scene-history/scene-history.test.cjs) for expected values and replay assertions.

- **burstBirths** resets the simulation and creates 512 particles at once with random start speed and separate-axis size curves.
- **lifetimeMotion** advances 512 particles one 60 Hz tick with random curves for gravity, speed and three-axis angular velocity.
- **groundImpacts** advances 2,048 particles resting on the ground under gravity with zero bounce, exercising contact resolution each tick.
- **billboardPose** updates 256 particles and prepares camera-facing matrices, separate-axis size curves and random color gradients. Setup creates the drawables.
- **billboardDraw** runs the same update and presentation, submits a 320 × 200 frame, verifies the instance count and waits for the GPU queue. This is elapsed time including synchronization. It does not isolate GPU execution time or measure viewport FPS. Both billboard workloads check WebGPU validation.

A fresh three-launch comparison passed all five workloads. Start profiling with lifetime curves and presentation. The workload sizes and module combinations differ, so compare each row against itself as migration proceeds.

### Milestone 7.2 sampler measurements

A three-launch `npm run check:particles` comparison passed all five workloads using the unchanged 7.0 reference. These measurements cover the complete fixture step, including work outside sampling.

| Workload | 7.0 median ms | 7.2 median ms | 7.2 p95 ms | 7.2 allocated KiB |
| --- | ---: | ---: | ---: | ---: |
| burstBirths | 2.7 | 0.5 | 1.2 | 686.7 |
| lifetimeMotion | 8.8 | 0.3 | 0.5 | 245.4 |
| groundImpacts | 0.7 | 0.4 | 0.6 | 514.2 |
| billboardPose | 4.2 | 0.4 | 0.5 | 547.5 |
| billboardDraw | 6.2 | 2.0 | 4.6 | 864.6 |

The largest reduction was in lifetime motion, where the simulation now samples prepared distributions and reuses temporary storage. Burst setup took 8.0 ms against a 6.4 ms reference and an 8.96 ms limit. Watch setup cost as more emitter data moves into runtime state. Ground impact allocation increased slightly from 498.3 KiB to 514.2 KiB.

### Milestone 7.3 emitter measurements

All five particle workloads passed the unchanged 7.0 regression limits over three browser launches. The 512-particle Box burst measured 0.4 ms median, 1.3 ms p95, 7.1 ms setup and 621.7 KiB allocated. The 7.2 measurements were 0.5 ms median, 1.2 ms p95, 8.0 ms setup and 686.7 KiB allocated. The small timing differences are within the regression tolerances. This fixture exercises Box emission. The cone, sphere and hemisphere have separate seeded geometry tests.

### Milestone 7.4 simulation module measurements

All five particle workloads passed the original 7.0 limits over three browser launches. For 2,048 particles in ground contact the median step was 0.3 ms, p95 was 0.4 ms and retained heap was 1.61 MiB. The corresponding 7.0 measurements were 0.7 ms, 0.9 ms and 1.58 MiB. Each particle now stores its collision radius. The lifetime motion workload measured 0.4 ms median and 0.5 ms p95 for 512 particles. These comparisons include the sampler and emitter changes from 7.2 and 7.3.

### Milestone 7.5 presentation measurements

Both benchmark suites passed all 13 workloads with unchanged limits. The final three-launch particle check measured 256 billboards per frame. The allocation figures are the suite’s sampled values.

| Workload | 7.4 median ms | 7.5 median ms | 7.4 p95 ms | 7.5 p95 ms | 7.4 allocated KiB | 7.5 allocated KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| billboardPose | 0.4 | 0.2 | 0.6 | 0.3 | 570.3 | 84.9 |
| billboardDraw | 2.1 | 1.9 | 4.6 | 5.8 | 843.2 | 348.2 |

Pose preparation now reuses scratch storage and runs synchronously across the batch. The full draw includes waiting for the GPU queue. Its median improved slightly while its p95 increased from 4.6 to 5.8 ms, below the 7.0 reference of 8.8 ms.

The rendering suite passed 17 frames with six lighting uploads. Four additional frames verify that a live emitter draws four billboard instances, draws none when hidden, resumes all four and switches the same particles to a separate mesh batch without advancing simulation.

### Milestone 7.6 final particle comparison

All 13 workloads passed their existing regression checks, including the seeded checksums. Each cell shows the checked reference → the median across three fresh Chrome launches. Allocation is sampled per step. Heap measures retained JavaScript memory after warmup. The GC columns cover a separate collection run.

**Particle suite** (`npm run check:particles`, milestone 7.0 reference)

| Workload | Median ms | p95 ms | Setup ms | Heap MiB | Allocated KiB | Collections | GC ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| burstBirths | 2.7 → 0.3 | 3.5 → 0.8 | 6.4 → 7.5 | 1.04 → 1.04 | 1333.4 → 346.0 | 11 → 4 | 3.439 → 1.627 |
| lifetimeMotion | 8.8 → 0.3 | 9 → 0.4 | 8 → 4.1 | 0.79 → 0.79 | 989.6 → 159.4 | 19 → 3 | 1.979 → 0.333 |
| groundImpacts | 0.7 → 0.1 | 0.9 → 0.3 | 8.6 → 3.8 | 1.58 → 1.60 | 498.3 → 272.3 | 10 → 5 | 0.702 → 0.358 |
| billboardPose | 4.2 → 0.2 | 4.4 → 0.3 | 20.4 → 18.1 | 1.41 → 1.39 | 1250.4 → 78.5 | 25 → 1 | 1.871 → 0.165 |
| billboardDraw | 6.2 → 1.8 | 8.8 → 4 | 9 → 4.9 | 1.38 → 0.23 | 1504.8 → 368.9 | 31 → 8 | 3.023 → 0.984 |

Median time, p95 and sampled allocation fell in all five workloads over the migration. Burst setup rose from 6.4 to 7.5 ms and ground contact retained 0.02 MiB more heap. The draw fixture includes GPU queue waits. Small timings and sampled memory can vary between launches.

**Property suite** (`npm run check:properties`, original property reference)

| Workload | Median ms | p95 ms | Setup ms | Heap MiB | Allocated KiB | Collections | GC ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| plain | 1.2 → 0.9 | 1.3 → 1.2 | 0.2 → 0.1 | 0.03 → 0.03 | 0.0 → 0.8 | 0 → 0 | 0 → 0 |
| property | 21.5 → 18.6 | 23.9 → 19.2 | 6.2 → 5.3 | 1.56 → 1.56 | 0.0 → 0.0 | 0 → 0 | 0 → 0 |
| runtime | 1.2 → 0.9 | 1.3 → 1.1 | 0.2 → 0.3 | 0.03 → 0.07 | 0.0 → 0.8 | 0 → 0 | 0 → 0 |
| instantiate | 32.5 → 26.7 | 36.8 → 32.3 | 0.3 → 0.1 | 15.19 → 13.67 | 29467.4 → 25434.3 | 27 → 27 | 42.484 → 57.571 |
| staticScene | 1 → 0.00000458 | 1.3 → 0.00000534 | 97 → 77.4 | 24.81 → 24.75 | 8930.6 → 0.0 | 123 → 0 | 6.683 → 0 |
| animation | 1.5 → 0.4 | 2.2 → 0.7 | 35.6 → 35.5 | 7.19 → 7.24 | 1181.6 → 413.4 | 13 → 5 | 1.894 → 0.749 |
| script | 3.5 → 3.5 | 3.7 → 3.8 | 50.6 → 39.1 | 12.46 → 12.44 | 0.0 → 0.0 | 0 → 0 | 0 → 0 |
| particles | 3.7 → 0.4 | 4 → 0.6 | 153.5 → 28.3 | 5.97 → 6.30 | 3697.3 → 320.6 | 73 → 6 | 4.267 → 0.719 |

The runtime accessor uses the plain field reference. Both measured 0.9 ms for 1,048,576 reads. The 10,000-particle fixture retained 0.33 MiB more heap while reducing sampled allocation from 3,697.3 to 320.6 KiB per step. Prefab creation spent more time in GC within its allowance. The static scene result is amortized per clean-root check as described above.

## Milestone 8.0 animation and material baselines

Run these commands one at a time. The first shows a single launch. The second compares three independent launches with the [8.0 reference](../tests/performance/animation-baseline.json) using the same [regression checks](#regression-checks) as the property suite.

```sh
npm run bench:animation
npm run check:animation
```

On another machine or Chrome version, capture a local reference on unchanged code with `npm run check:animation -- --capture /tmp/animation-before.json`. After the change use `npm run check:animation -- --baseline /tmp/animation-before.json`. Capture requires a new file.

The [workloads](../tests/performance/animation.mjs) build scenes from cached descriptors and play clips through the production animation player. Each step advances by 1/64 second so the linear curves evaluate at exactly representable times. Setup includes constructing the scene and binding the clips. Each transform step includes a playback frame and scene transform update.

| Workload | Timed operation |
| --- | --- |
| denseTracks | Evaluate 3,072 position, rotation and scale tracks on 1,024 nodes, covering 9,216 channels. |
| partialChannels | Write live XYZ positions to 512 nodes and animate X only. Verify Y and Z survive, the masked X remains readable and releasing the track reveals it. |
| layerBlend | Blend 512 position X tracks with a second clip on a state machine layer at 25% weight. Each layer value is 40 units above the base, giving a 10-unit offset. |
| shaderParameters | Sample 128 particle material placements with one float and one color alpha track each. Resolve per-placement overrides by shader field name and verify the three unkeyed color channels. |
| materialSwap | Repeat the shader workload, changing one placement per step. Cycle through a compatible material with different defaults, an incompatible shader and the original assignment. Verify the missing pose and warning, recovery and sibling isolation. |

The two material workloads use the material manager’s in-memory cache and playback seeking to isolate CPU sampling and binding. They exclude particle simulation, asset loading, shader compilation, GPU uploads and drawing. Use `npm run test:rendering` for GPU coverage. Material setup and retained heap include all 128 particle systems.

Every step checks the results across all targets outside the timer. The allocation and collection runs include those checks. Stable playback must avoid clip lookups. All workloads guard against prefab resolution, saves and history changes, and check restoration on stop. Each measured batch also contributes a checksum that must match across launches and against the reference.

### Initial measurements

Chrome 159 on Apple M1, median across three launches at editor revision `90bae56`. Times are milliseconds. Heap is retained MiB after warmup, allocation is sampled KiB per step and GC covers a separate 20 steps.

| Workload | Median | p95 | Setup | Heap | Allocated | Collections | GC ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| denseTracks | 4.1 | 5.1 | 119.5 | 15.94 | 2176.9 | 18 | 6.091 |
| partialChannels | 0.5 | 0.8 | 35.5 | 7.13 | 383.1 | 4 | 0.992 |
| layerBlend | 0.8 | 1.4 | 41.1 | 7.21 | 773.1 | 9 | 2.378 |
| shaderParameters | 0.4 | 1.0 | 223.5 | 40.72 | 373.5 | 8 | 1.493 |
| materialSwap | 2.5 | 3.8 | 210.9 | 40.39 | 711.4 | 9 | 4.265 |

### Milestone 8.2 compiled track bindings

All five animation workloads passed the unchanged 8.0 budgets and batch checksums across three Chrome launches. Each cell shows the 8.0 reference → 8.2 measurement. Allocation is sampled per step. Heap is retained after warmup.

| Workload | Median ms | p95 ms | Allocated KiB | Heap MiB |
| --- | ---: | ---: | ---: | ---: |
| denseTracks | 4.1 → 1.2 | 5.1 → 1.8 | 2176.9 → 1043.1 | 15.94 → 16.32 |
| partialChannels | 0.5 → 0.2 | 0.8 → 0.4 | 383.1 → 265.9 | 7.13 → 7.18 |
| layerBlend | 0.8 → 0.2 | 1.4 → 0.4 | 773.1 → 401.3 | 7.21 → 7.23 |
| shaderParameters | 0.4 → 0.1 | 1.0 → 0.2 | 373.5 → 136.9 | 40.72 → 40.68 |
| materialSwap | 2.5 → 0.9 | 3.8 → 1.6 | 711.4 → 543.6 | 40.39 → 40.45 |

The dense workload retained 0.38 MiB more memory and allocated about 52% less per step. Its 9,216 keyed channels still allocate about 1 MiB per step, a target for 8.6. The comparison spans both the metadata and binding changes. Machine load also affects timing, especially for short samples.

## Milestone 8.4 material bindings

The material workloads compile the connected uniform fields during setup. Each timed step samples playback and updates retained placement values using the selected material's defaults. The original channel checks, batch checksums and budgets still apply. The following measurements cover three Chrome launches.

| Workload | Median ms | p95 ms | Allocated KiB per step | Heap MiB |
| --- | ---: | ---: | ---: | ---: |
| shaderParameters | 0.1 | 0.3 | 107.3 | 40.80 |
| materialSwap | 1.0 | 2.0 | 516.9 | 40.58 |

The 25-frame WebGPU fixture checks rendered colors and counts writes to individual fragment uniform buffers. Two live writes before the first draw produce one upload. Repeating the sample and changing a masked channel produce none. A paused edit and subsequent track release each produce one. Four mesh particles share one upload across two draws. The six lighting uploads are counted separately.

All five animation and five particle workloads passed. Seven of eight property workloads passed the final comparison. The transform-only `script` workload exceeded the unchanged limits on both revisions in consecutive three-launch runs. Commit `71dfede` measured 4.6 ms median and 5.0 ms p95. The 8.4 workspace measured 4.7 ms and 5.2 ms against limits of 4.2 ms and 4.625 ms. This workload calls `translateBy` on 1,024 transforms and does not access materials. Recheck it alongside the 8.6 performance work.

## Milestone 8.5 binding invalidation

The unchanged animation and particle budgets passed across three Chrome launches per suite. The material swap workload changes one of 128 assignments each step. It now retains the other destinations, compiled player sequence and address map. The comparison below uses the recorded 8.4 results and the 8.5 run.

| Workload | Median ms | p95 ms | Allocated KiB per step | Heap MiB |
| --- | ---: | ---: | ---: | ---: |
| shaderParameters | 0.1 → 0.1 | 0.3 → 0.2 | 107.3 → 106.5 | 40.80 → 40.91 |
| materialSwap | 1.0 → 0.2 | 2.0 → 0.3 | 516.9 → 252.5 | 40.58 → 40.56 |

The dense workload retained 16.97 MiB and allocated about 1.08 MiB per step. Timing varies with machine load. The scene history suite also checks binding identity and counts hierarchy walks, player compilations and simulation invalidations independently of timing. The WebGPU fixture passed 25 frames with six lighting uploads.

Seven of eight property workloads passed. The transform-only `script` workload measured 4.3 ms median and 4.7 ms p95 against limits of 4.2 ms and 4.625 ms. The same workload exceeded both limits on 8.3 and 8.4. Keep the limits unchanged and investigate during 8.6.

## Milestone 8.6 evaluation performance

Run `npm run bench:animation -- --allocations` or `node tests/performance/run.mjs --allocations` to print the largest sampled allocation sites per workload. Stack names can be minified. Use the regular three-launch checks for comparisons. The initial dense profile concentrated allocations in playback evaluation, per-channel callbacks and array copies. Indexed iteration, shared channel reading and retained rows reduced the measured cost.

| Workload | Median ms | p95 ms | Allocated KiB per step | Heap MiB | Collections per 20 steps |
| --- | ---: | ---: | ---: | ---: | ---: |
| denseTracks | 1.0 | 1.4 | 104.9 | 16.98 | 2 |
| partialChannels | 0.2 | 0.3 | 29.6 | 7.49 | 0 |
| layerBlend | 0.2 | 0.5 | 54.4 | 7.58 | 0 |
| shaderParameters | 0.050 | 0.075 | 26.4 | 40.88 | 0 |
| materialSwap | 0.1 | 0.3 | 81.2 | 40.59 | 1 |

The dense workload allocated about 90% less per step than the recorded 8.5 run (1,102.4 KiB). Retained heap rose from 16.97 to 16.98 MiB. All five animation workloads, five particle workloads and eight property workloads passed their existing limits and checksums. WebGPU checks passed across 25 frames.

Individual shader parameter samples sometimes measured zero at Chrome's clock resolution. The timed batches now average eight distinct, evenly spaced evaluations ending at each original checksum position. The reported p95 is for these normalized batches. Earlier single-step percentiles are less directly comparable. Warmup, allocation sampling and GC tracing still use single evaluations.

The transform-only script workload measured 3.6 ms median and 4.1 ms p95, with no sampled allocation or traced collections. Isolated trials of alternative array storage and translation updates showed no consistent advantage. The existing transform implementation and budgets remain unchanged. Prior misses and variation between runs warrant monitoring in 8.7.

## Milestone 8.7 integration verification

Comparison with the [8.0 baseline](../tests/performance/animation-baseline.json) on Apple M1 and Chrome 159. Each cell shows 8.0 → 8.7. The final animation check passed all five workloads across three launches with the original limits, environment checks and batch checksums.

| Workload | Median ms | p95 ms | Setup ms | Allocated KiB per step | Retained MiB | Collections per 20 steps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| denseTracks | 4.1 → 1.7 | 5.1 → 2.2 | 119.5 → 142.6 | 2,176.9 → 97.7 | 15.94 → 16.98 | 18 → 2 |
| partialChannels | 0.5 → 0.3 | 0.8 → 0.5 | 35.5 → 47.5 | 383.1 → 30.4 | 7.13 → 7.42 | 4 → 0 |
| layerBlend | 0.8 → 0.4 | 1.4 → 0.5 | 41.1 → 55.0 | 773.1 → 56.9 | 7.21 → 7.59 | 9 → 0 |
| shaderParameters | 0.4 → 0.075 | 1.0 → 0.1125 | 223.5 → 234.5 | 373.5 → 27.2 | 40.72 → 40.91 | 8 → 0 |
| materialSwap | 2.5 → 0.2 | 3.8 → 0.4 | 210.9 → 226.2 | 711.4 → 64.1 | 40.39 → 40.57 | 9 → 1 |

Dense playback took about 59% less time at the median and allocated about 96% less per step. Retaining bindings and rows increased dense heap use by 1.04 MiB. Setup took longer in all five workloads. The shader timing method changed in 8.6 to accommodate browser clock precision. Its percentiles compare single steps with normalized batches of eight distinct samples. Allocation sampling still measures individual steps.

The [integration checks](property-system.md#milestone-87-integration-verification) passed 112 scene history tests, 64 animation and budget tests, three property tests and a 30-frame WebGPU fixture. The new rendering checks verify isolated placement writes and pinned preview restoration. The lighting buffer still received six uploads.

### Outstanding timing checks

The first run exceeded setup limits in all five animation workloads. Rerunning the suite separately after the build and integration tests produced the passing measurements above. Property and particle timings also varied. Two isolated property runs measured the transform script at 6.1 and 5.6 ms median. A final paired run used the unmodified 8.6 commit `f5d0ff6` followed by the 8.7 workspace, with three Chrome launches per revision per suite. These are all the 8.7 misses in that comparison, in milliseconds.

| Workload and metric | Limit | 8.6 control | 8.7 |
| --- | ---: | ---: | ---: |
| Plain field reads, median | 1.6 | 2.1 | 1.9 |
| Plain field reads, p95 | 1.8 | 2.3 | 2.0 |
| Transform script, median | 4.2 | 5.9 | 5.4 |
| Transform script, p95 | 4.625 | 6.3 | 6.2 |
| Burst births, setup | 8.96 | 14.0 | 15.0 |
| Billboard pose, setup | 28.56 | 32.3 | 28.8 |
| Billboard draw, median | 7.44 | 8.2 | 9.9 |
| Billboard draw, p95 | 11.0 | 13.7 | 18.0 |

Six of eight property workloads and two of five particle workloads passed in the final workspace run. Checksums, allocation and retained heap stayed within their budgets. All eight timing misses reproduced on the control, including plain reads. These workloads do not exercise the changed playback notification path. The comparison does not establish a cause. Keep the limits unchanged and repeat on an idle reference machine, especially the GPU draw and transform script checks, before final performance sign-off.

## Milestone 9.5.8 — Particle Inspector integration

On December 16, 2026, all 18 workloads passed the unchanged budgets on both the pre-migration control (`53a1000`, milestone 9.5.0) and the final workspace. The final workspace also passed with the control as its reference. The [eight timing misses from 8.7](#outstanding-timing-checks) did not recur. These measurements do not explain the earlier slowdown.

The machine used an Apple M1, Darwin 25.5.0 arm64, Chrome 159.0.8154.59 and V8 15.9.128.52. Each revision ran `npm run check:properties`, `npm run check:particles` and `npm run check:animation` separately, with three independent browser launches per suite. Reports were captured to temporary files with `--capture` and checked using the harness's [compare function](../tests/performance/budgets.mjs). Environment and output checks passed. Setup, median, p95, retained heap, allocation, collection count and GC time stayed within limits.

Selected property workloads and all particle and animation workloads are shown in milliseconds. Each pair gives 9.5.0 / 9.5.8.

| Workload | Median | p95 | Setup |
| --- | ---: | ---: | ---: |
| plain | 0.9 / 0.9 | 1.2 / 1.2 | 0.1 / 0.1 |
| runtime | 0.9 / 0.9 | 1 / 1 | 0.2 / 0.4 |
| script | 3.3 / 3.4 | 3.5 / 3.6 | 36.2 / 36 |
| particles | 0.4 / 0.4 | 0.5 / 0.5 | 25.8 / 25.8 |
| burstBirths | 0.3 / 0.3 | 0.9 / 0.8 | 7.5 / 6.9 |
| lifetimeMotion | 0.3 / 0.3 | 0.4 / 0.4 | 4 / 3.9 |
| groundImpacts | 0.1 / 0.1 | 0.3 / 0.3 | 4.5 / 4.3 |
| billboardPose | 0.2 / 0.2 | 0.3 / 0.3 | 17.2 / 17.1 |
| billboardDraw | 1.7 / 1.7 | 5 / 4.4 | 5.2 / 5.2 |
| denseTracks | 0.9 / 0.9 | 1.2 / 1.2 | 88.3 / 83.1 |
| partialChannels | 0.2 / 0.2 | 0.3 / 0.3 | 25.7 / 25.9 |
| layerBlend | 0.2 / 0.2 | 0.3 / 0.3 | 28.6 / 27.2 |
| shaderParameters | 0.05 / 0.0375 | 0.0625 / 0.0625 | 137.6 / 130.3 |
| materialSwap | 0.1 / 0.1 | 0.2 / 0.2 | 133.3 / 125.4 |

## Milestone 9.6 — Inspector integration

On December 16, 2026, all 18 workloads passed their checked-in baselines and unchanged limits. The three commands ran consecutively after the integration suites, with three independent Chrome launches each. Environment checks matched Chrome 159.0.8154.59, V8 15.9.128.52, Darwin 25.5.0 arm64 and Apple M1. Output checksums, timing, allocation, retained heap and garbage collection passed.

| Command | Passed | Selected workload | Median (ms) | p95 (ms) | Setup (ms) |
| --- | ---: | --- | ---: | ---: | ---: |
| `npm run check:properties` | 8/8 | Live runtime access | 0.9 | 1.1 | 0.3 |
| | | Transform script writes | 3.5 | 3.9 | 37.3 |
| `npm run check:particles` | 5/5 | Billboard pose | 0.2 | 0.3 | 18.1 |
| | | Billboard draw | 1.8 | 5.4 | 5.9 |
| `npm run check:animation` | 5/5 | Dense tracks | 1.0 | 1.4 | 88.7 |
| | | Shader parameters | 0.05 | 0.0625 | 143.4 |

The runtime benchmarks exclude React. The [Inspector integration tests](property-system.md#milestone-96--inspector-integration-verification) separately verify paused channel refreshes, real database edits, viewport pixels and lit billboard shader compilation. The paused editor check examines one selected node per browser frame. These numbers do not measure that UI cost.

## Milestone 10.0 — Cleanup baseline

Captured at `dac6575` on December 16, 2026 with Apple M1, Darwin 25.5.0 arm64, Chrome 159.0.8154.59 and V8 15.9.128.52. Each suite ran separately with three independent browser launches. The [property](../tests/performance/milestone-10/properties.json), [particle](../tests/performance/milestone-10/particles.json) and [animation](../tests/performance/milestone-10/animation.json) reports include output checksums and memory figures in bytes. Capture mode writes reports without checking them. Running [compare](../tests/performance/budgets.mjs) on those reports against the original references passed all 18 workloads, including timing, allocation, retained heap and GC limits.

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Allocated KiB per step |
| --- | ---: | ---: | ---: | ---: | ---: |
| plain | 0.9 | 1 | 0.1 | 0.03 | 0.0 |
| property | 18.2 | 18.6 | 4.7 | 1.56 | 0.0 |
| runtime | 0.9 | 1 | 0.3 | 0.07 | 0.0 |
| instantiate | 24.2 | 29.7 | 0.2 | 13.67 | 25301.2 |
| staticScene | 4.578e-06 | 5.341e-06 | 67.7 | 24.74 | 0.0 |
| animation | 0.2 | 0.3 | 31.2 | 7.57 | 35.2 |
| script | 3.3 | 3.6 | 35.6 | 12.44 | 0.0 |
| particles | 0.4 | 0.5 | 25.8 | 6.30 | 311.0 |
| burstBirths | 0.3 | 0.8 | 7.3 | 1.04 | 342.3 |
| lifetimeMotion | 0.3 | 0.4 | 3.8 | 0.79 | 153.7 |
| groundImpacts | 0.1 | 0.3 | 4.0 | 1.60 | 257.1 |
| billboardPose | 0.2 | 0.3 | 17.6 | 1.39 | 76.9 |
| billboardDraw | 1.7 | 4.9 | 5.4 | 1.40 | 355.7 |
| denseTracks | 0.8 | 1.1 | 81.8 | 16.99 | 108.9 |
| partialChannels | 0.2 | 0.2 | 25.6 | 7.45 | 30.5 |
| layerBlend | 0.2 | 0.3 | 26.0 | 7.59 | 55.3 |
| shaderParameters | 0.0375 | 0.0625 | 128.0 | 40.91 | 23.2 |
| materialSwap | 0.1 | 0.2 | 122.2 | 40.56 | 85.3 |

Run the normal checks first. For an additional comparison with the start of cleanup, use the same machine and browser, one command at a time.

```sh
npm run check:properties -- --baseline tests/performance/milestone-10/properties.json
npm run check:particles -- --baseline tests/performance/milestone-10/particles.json
npm run check:animation -- --baseline tests/performance/milestone-10/animation.json
```

The harness compares runtime access to direct field reads even with a custom reference. Preserve that rule and the original default reports. If the environment changes, capture the control revision again on the new machine in separate files. For the longer [8.0 comparison](#milestone-87-integration-verification), repeat shader timing with identical eight-sample batches on both revisions. The measurements above cover the runtime workloads. [Authoring reaction counts and save routing](property-cleanup.md) are measured separately.

## Milestone 10.1 — Transform persistence cleanup

On December 16, 2026 the [Transform change](property-system.md#milestone-101--transform-persistence-cleanup) reduced MobX reaction registrations per default Transform from four to zero. The three browser suites ran separately on the [10.0 environment](#milestone-100--cleanup-baseline) with three launches each. The captured reports passed all 18 original regression checks using the existing comparator. Outputs matched both references. The table compares the saved 10.0 reports with the first 10.1 run.

| Measurement | 10.0 | 10.1 |
| --- | ---: | ---: |
| Nested prefab creation, median / p95 ms | 24.2 / 29.7 | 17.4 / 23.9 |
| Nested prefab creation, allocated KiB per step | 25,301.2 | 19,621.2 |
| Nested prefab creation, retained MiB | 13.67 | 11.06 |
| Static scene, retained MiB | 24.74 | 18.60 |
| Dense tracks, retained MiB | 16.99 | 13.91 |
| Dense tracks, median / p95 ms | 0.8 / 1.1 | 0.8 / 1.2 |
| Transform script writes, median / p95 ms | 3.3 / 3.6 | 3.4 / 3.6 |

The additional 10.0 comparison flagged allocation estimates in two animation workloads. The shader parameter check exceeded its limit in both runs and on an unchanged checkout of `2ff51a6`. Partial channels exceeded the limit only in the repeat. All other 10.0 checks passed. Values below are sampled bytes per step.

| Workload | 10.0 limit | 10.1 first run | Unchanged control | 10.1 repeat |
| --- | ---: | ---: | ---: | ---: |
| Shader parameters | 27,864.4 | 30,325.2 | 27,868 | 27,869 |
| Partial channels | 35,865.97 | 23,773.2 | 27,942.4 | 38,542.2 |

For diagnosis, I repeated the animation harness on both revisions with the sampling interval reduced from 16,384 to 512 bytes. Each revision used three browser launches and the same 20 allocation steps per workload. Shader parameters measured 25,485 bytes per step on the control and 23,807.6 on 10.1. Partial channels measured 31,043.8 and 29,392.6 respectively. All five workloads passed the paired comparison at this interval. The finer samples did not reproduce an allocation increase. Keep the standard sampling settings, limits and recorded misses for the final verification.

## Milestone 10.2.0 — Particle authoring baseline

Run `npm run bench:particle-edits` for one browser launch or `npm run check:particle-edits` for three launches against the [saved reference](../tests/performance/particle-edits-baseline.json). The reference was captured on December 16, 2026 on an Apple M1 with Chrome 159.0.8154.59. A separate three-launch check passed all five workloads with the existing budgets.

Each workload opens one Inspector field gesture on a nested prefab instance. Each step applies a preview and samples the resulting runtime value. The curve cases edit the second curve of a random pair. The gradient case moves an opacity key on the second gradient. The fixture uses stubbed HTTP. Setup includes scene loading and opening the gesture. Preview timings exclude setup, DOM events, painting, cancellation and persistence.

After 12 warmup steps, each launch measures three runs of 30 batches of eight previews. Median and p95 describe batch times divided by eight. Output checksums include every preview. The harness checks placement isolation and pending edits after each batch. Retained heap includes the warmed fixture. GC tracing and allocation sampling each use 20 individual steps in separate passes, including verification. The table reports medians across launches.

| Gesture | Median ms | p95 ms | Setup ms | Retained MiB | Allocated KiB/step | GCs | GC ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Emission rate | 0.1750 | 0.2250 | 12.6 | 1.35 | 89.8 | 1 | 0.212 |
| Lifetime curve | 0.2125 | 0.2500 | 5.9 | 0.97 | 95.3 | 1 | 0.172 |
| Size Y curve | 0.2375 | 0.2750 | 5.7 | 0.93 | 123.3 | 1 | 0.170 |
| Gradient opacity key | 0.2125 | 0.2500 | 6.2 | 0.93 | 99.2 | 2 | 0.365 |
| Second burst count curve | 0.2250 | 0.2625 | 5.2 | 0.95 | 110.5 | 1 | 0.200 |

Use `npm run test:inspector` to inspect `particleSnapshotsPerDrag`. Each gesture produced 32 whole-component descriptor calls in 32 updates before cleanup. Compare counts alongside the raw timings and sampled allocations. The shared timing allowances exceed these short preview times, so a passing budget alone can miss smaller slowdowns.

## Milestone 10.2.1 — Particle autosave removal

After [removing particle save callbacks](property-system.md#milestone-1021--particle-autosave-removal), all five workloads passed the unchanged 10.2.0 checks across three browser launches. Median preview times matched the baseline at the measured precision. The largest p95 change was the second burst count curve, from 0.2625 to 0.3250 ms per preview. Each gesture still built 32 full descriptors for 32 updates. Use the original 10.2.0 reference for the field synchronization comparison.

## Milestone 10.2.2 — Particle field synchronization

On December 16, 2026 the [field synchronization change](property-system.md#milestone-1022--particle-field-synchronization) passed all five editing and five simulation workloads with unchanged references and budgets. Each suite ran in three browser launches. The Inspector measured zero full particle snapshots in 32 previews for each gesture, down from 32. Timings cover the model and sampler work described in the [10.2.0 baseline](#milestone-1020--particle-authoring-baseline).

| Gesture | Baseline median ms | New median ms | New p95 ms | Baseline KiB/step | New KiB/step |
| --- | ---: | ---: | ---: | ---: | ---: |
| Emission rate | 0.1750 | 0.0125 | 0.0250 | 89.8 | 7.2 |
| Lifetime curve | 0.2125 | 0.0500 | 0.0750 | 95.3 | 28.1 |
| Size Y curve | 0.2375 | 0.0875 | 0.1125 | 123.3 | 56.2 |
| Gradient opacity key | 0.2125 | 0.0625 | 0.0875 | 99.2 | 37.0 |
| Second burst count curve | 0.2250 | 0.0625 | 0.0875 | 110.5 | 39.3 |

The first implementation built the initial descriptor twice. Burst birth setup measured 9.2 ms against an 8.96 ms limit. Reusing the first field pass to initialize both snapshots eliminated the duplicate work. Setup measured 7.3 ms in the final run. Allocation values are sampled estimates.

## Milestone 10.2.3 — Particle reaction cleanup

The [scene history probe](../tests/scene-history/scene-history.test.cjs) measured one reaction registration for a default particle component, down from 37. Silent rate replacement went from one registration to zero. Scene object names registered one reaction at 10.2.3. The same probe verifies zero after [rename consolidation](property-system.md#milestone-1033--rename-consolidation). Default Cube and Animation Player components now register zero reactions, down from two and four respectively. These counts exclude computed values and React observers.

On December 16, 2026 both particle suites passed all five workloads each with unchanged budgets and three browser launches per suite. The table compares the 10.2.2 and 10.2.3 editing runs. Setup includes loading the nested prefab fixture and opening the gesture. Retained heap includes the entire warmed fixture. Allocations are sampled estimates.

| Gesture | Setup ms 10.2.2 | Setup ms 10.2.3 | Heap MiB 10.2.2 | Heap MiB 10.2.3 | KiB/step 10.2.2 | KiB/step 10.2.3 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Emission rate | 12.6 | 12.4 | 1.31 | 1.23 | 7.2 | 7.2 |
| Lifetime curve | 6.5 | 5.6 | 0.97 | 0.93 | 28.1 | 22.4 |
| Size Y curve | 5.4 | 5.4 | 0.93 | 0.86 | 56.2 | 52.9 |
| Gradient opacity key | 5.7 | 5.2 | 0.91 | 0.81 | 37.0 | 33.8 |
| Second burst count curve | 5.5 | 5.3 | 0.96 | 0.88 | 39.3 | 39.3 |

The median lifetime preview fell from 0.0500 to 0.0375 ms. Other preview medians and all five simulation medians matched the preceding run at the measured precision. All five Inspector gestures still produced zero full component snapshots in 32 updates.

## Milestone 10.2.4 — Particle integration verification

On December 16, 2026 all five editing workloads passed `npm run check:particle-edits` against the [10.2.0 reference](../tests/performance/particle-edits-baseline.json). All five simulation and rendering workloads passed `npm run check:particles` against the original reference and a separate `npm run check:particles -- --baseline tests/performance/milestone-10/particles.json` against [10.0](../tests/performance/milestone-10/particles.json). Each comparison used three independent browser launches on the 10.0 environment. Checksums matched and budgets stayed unchanged.

| Editing gesture | 10.2.0 median ms | Final median ms | 10.2.0 KiB/step | Final KiB/step |
| --- | ---: | ---: | ---: | ---: |
| Emission rate | 0.1750 | 0.0125 | 89.8 | 7.2 |
| Lifetime curve | 0.2125 | 0.0375 | 95.3 | 24.8 |
| Size Y curve | 0.2375 | 0.0875 | 123.3 | 52.9 |
| Gradient opacity key | 0.2125 | 0.0625 | 99.2 | 37.0 |
| Second burst count curve | 0.2250 | 0.0625 | 110.5 | 36.9 |

Each gesture went from 32 full particle descriptors to zero over 32 preview updates. The model timings exclude painting and database latency. Heap allocations are sampled estimates.

| Simulation or rendering workload | 10.0 median ms | Final median ms | 10.0 p95 ms | Final p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Burst births | 0.3 | 0.3 | 0.8 | 0.8 |
| Lifetime motion | 0.3 | 0.3 | 0.4 | 0.4 |
| Ground impacts | 0.1 | 0.1 | 0.3 | 0.3 |
| Billboard pose | 0.2 | 0.2 | 0.3 | 0.3 |
| Billboard draw | 1.7 | 1.8 | 4.9 | 4.8 |

The table uses the run against 10.0. Billboard draw measured 1.9 ms median and 4.9 ms p95 in the original-reference run. Both runs stayed within limits.

## Milestone 10.3.5 — Persistence integration verification

On December 16, 2026 the editor at `73f06b2` passed all 23 workloads against the original references on the [10.0 environment](#milestone-100--cleanup-baseline). Each suite used three independent Chrome launches. The [comparison code](../tests/performance/budgets.mjs) checked the same reports against the original and 10.0 references where available. Checksums matched and all budgets were unchanged.

| Suite | Original reference | 10.0 reference | Selected workload | Median ms | p95 ms |
| --- | ---: | ---: | --- | ---: | ---: |
| Properties | 8/8 | 8/8 | Runtime access | 0.9 | 1.0 |
| Animation | 5/5 | 4/5 | Partial channels | 0.2 | 0.2 |
| Particle simulation and rendering | 5/5 | 5/5 | Billboard draw | 1.7 | 3.0 |
| Particle editing | 5/5 | Added in 10.2.0 | Size Y curve | 0.0875 | 0.1125 |

### Partial-channel allocation follow-up

The 10.0 limit was 35,865.97 sampled bytes per step. Two standard three-launch runs measured 41,808.4 and 36,929.2. Both passed the original reference. All other animation metrics passed both references. The [10.1 comparison](#milestone-101--transform-persistence-cleanup) also recorded variability in this estimate.

For diagnosis, temporary copies of the pre-10.3 control (`48e6999`) and final editor (`73f06b2`) used a 512-byte sampling interval instead of 16,384 bytes. Both kept 20 allocation steps and three launches. Partial channels measured 29,143.6 bytes per step on the control and 28,735.4 on the final editor. All five paired workloads passed. This check found no evidence of increased allocation from persistence consolidation. Keep both standard misses on record for 10.6.

### Emission-rate timing resolution

Two initial particle editing checks rejected invalid emission-rate timings. In a separate valid three-launch capture, 38, 44 and 41 of 90 eight-preview samples measured zero within the browser clock resolution. That capture passed the original comparison with a median of 0.0125 ms per preview.

The [timing harness](../tests/performance/particle-edits.mjs) now repeats the same eight rate previews eight times per timed sample, checks each repeat against the first checksum and divides elapsed time by 64. Each sample finishes at the same input as before. Heap and GC sampling still use individual previews. The other four gestures retain eight previews per sample. Two three-launch checks passed with a rate median of 0.0031 ms per preview and p95 values of 0.0109 and 0.0094 ms. The longer batches change timing resolution, so the difference from the shorter batches cannot establish a speedup.

## Milestone 10.4.1 — Live property access

On December 16, 2026 the final three-launch captures passed all eight property workloads and all five animation workloads against both the original and the 10.0 references. The budgets and stored reports are unchanged.

| Workload | Median ms | p95 ms |
| --- | ---: | ---: |
| Runtime reads | 0.9 | 1.0 |
| Script translations | 3.6 | 3.8 |
| Animation partial channels | 0.2 | 0.3 |

The [script workload](../tests/performance/properties.mjs) makes 1,048,576 public `translateBy(1, 0, 0)` calls across 1,024 transforms per timed step. The first implementation checked and rewrote all three results, taking 4.5 ms median and 4.7 ms p95. Checking only moving axes brought both timings within the 10.0 limits of 3.96 and 4.5 ms. The workload measures a single moving axis and excludes the later matrix flush.

An intermediate property run estimated 44,259.2 allocated bytes per step for its animation workload, above the 10.0 limit of 41,471.76. The final capture measured 35.2 KiB per step. The dedicated animation suite estimated 27.2 KiB per step for partial channels. Keep the [earlier allocation variability](#partial-channel-allocation-follow-up) in the final review.

## Milestone 10.4.2 — Animation binding invalidation

On December 16, 2026 the property and animation suites passed all 13 workloads against both the original and 10.0 references. Each suite used three Chrome launches with unchanged budgets. The [binding tests](scene-history-testing.md#animation-binding-invalidation) separately check which changes trigger recompilation and which preserve cached bindings.

| Workload | Median ms | p95 ms |
| --- | ---: | ---: |
| Runtime reads | 0.9 | 1.1 |
| Script translations | 3.7 | 4.1 |
| Shader parameters | 0.0375 | 0.0625 |
| Material swap | 0.1 | 0.2 |

## Milestone 10.4.3 — GPU dirty tracking

On December 16, 2026 the [WebGPU fixture](#rendering-regression-suite) passed 45 counted frames with 11 lighting uploads. It checked pixels and individual buffer writes through camera and shadow changes, animation masks, paused retries and buffer replacement. Four mesh particles shared one initial material upload and one successful retry after two live edits. The cube using the same asset received no extra writes. The [material tests](../tests/animation-material.test.mjs) also check partial vertex edits across two materials using one staging view and changes to fragment constants outside the animation plan.

Each performance suite used three Chrome launches. All 18 workloads passed their original budgets. The 10.0 comparison passed 17 of 18. The references and limits are unchanged.

| Suite | Original | 10.0 | Selected workload | Median ms | p95 ms |
| --- | ---: | ---: | --- | ---: | ---: |
| Properties | 8/8 | 8/8 | Runtime reads | 0.9 | 1.0 |
| Animation | 5/5 | 4/5 | Shader parameters | 0.0375 | 0.0625 |
| Particles | 5/5 | 5/5 | Billboard draw | 1.8 | 4.3 |

The [partial-channel transform workload](#partial-channel-allocation-follow-up) measured 40,988.2 and 36,924.2 sampled bytes per step in two standard runs. Both exceeded the 10.0 limit of 35,865.97. This workload samples transforms without invoking material uploads.

A diagnostic comparison used temporary copies of `27001d0` and the 10.4.3 implementation with a 512-byte sampling interval in place of 16,384 bytes. Three launches per revision measured 29,731.2 and 31,600 bytes per step respectively. All five animation workloads passed the paired comparison. Keep both standard misses open for the 10.6 review.

## Milestone 10.4.4 — Scene and binding lifetimes

On December 16, 2026 the [lifetime checks](scene-history-testing.md#scene-and-binding-lifetimes) passed three cycles each of scene switching, prefab navigation and cached emitter reuse. The WebGPU fixture passed 45 frames with 11 lighting uploads. These checks measure subscriptions, component membership and batch reuse. Retained heap after repeated navigation remains a 10.5 measurement.

All 18 property, animation and particle workloads passed the original references. The first three-launch captures passed 17 of 18 against the unchanged 10.0 references. Billboard pose preparation measured 91,012.4 sampled bytes per step against a 90,507.3 limit. A second three-launch particle run measured 79,522.8 and passed all five workloads against both references. The partial-channel animation workload passed both references on the first run.

## Milestone 10.4.5 — Runtime integration verification

On December 16, 2026 the [integration checks](scene-history-testing.md#runtime-integration-verification) passed 145 scene-history tests, both Inspector runs and 45 WebGPU frames with 11 lighting uploads. The first run of `npm run check:runtime` used unchanged references and limits.

| Suite | Original | Milestone 10.0 |
| --- | ---: | ---: |
| Properties | 8/8 | 8/8 |
| Animation | 5/5 | 4/5 |
| Particles | 5/5 | 5/5 |
| Particle editing | 5/5 | No reference |
| Total | 23/23 | 17/18 |

The runtime workload took 0.9 ms median and 1.0 ms p95 for 1,048,576 scalar reads. Allocation sampling reported zero bytes for those reads. The emission rate getter reads a stored number directly. Sampling alone cannot establish that every read is allocation free.

The first run failed the 10.0 shader parameter allocation check at 33,614.4 sampled bytes per step against a 27,864.4 limit. A fresh three-launch animation capture measured 18,887 bytes per step and passed all five workloads against both references. The earlier partial-channel and billboard pose misses did not recur. Retain all three cases for the 10.6 review. The 10.5 scaling measurements still need to cover setup, retained heap, animation fan-out and repeated prefab navigation.

## Milestone 10.5.0 — Scaling baseline

The [scaling reference](../tests/performance/milestone-10/scaling.json) was captured December 16, 2026 on Apple M1, Chrome 159.0.8154.59, with the runtime from `664087a`. The [workloads](../tests/performance/scaling.mjs) use cached scene descriptors and a production browser bundle. They exclude network, database and GPU drawing costs.

Run `npm run bench:scaling` to compare with the reference. Use `npm run bench:scaling -- --capture FILE` on the unchanged runtime for a new environment and `npm run bench:scaling -- --baseline FILE` for subsequent comparisons. Capture requires a new file. The command rejects incompatible environments, incomplete measurements and changed checksums. It reports median timing changes for investigation. Performance thresholds remain with the separate `npm run check:runtime` suite.

### Measurement procedure

Each of three fresh Chrome launches runs 21 cases in the same order. Each case warms a disposable fixture, forces garbage collection and measures setup of a fresh fixture. Setup includes descriptor construction, tree creation and playback startup where applicable. The nested `playMs` measurement covers the synchronous call to `play()`, including reset and initial binding. It is part of setup.

After three warmup batches the runner measures 30 batches in three groups of ten. It divides each batch duration by the operation count to reduce timer rounding. The reference stores each group's output checksum and takes the middle of the three launches for each metric, including the per-launch median and p95. Correctness checks run outside the timed batches. Authoring guards reject save and history attempts.

| Case | Operation | Operations per batch |
| --- | --- | ---: |
| Independent players | Advance a frame at 64 Hz with one player per destination. Verify position, live base and event delivery. | 4 |
| Nested blend | Advance the same players through two levels of clip nesting and a machine layer overlapping the X channel at 25% weight. | 4 |
| Binding refresh | Alternate two clip revisions before displaying a pose. Verify target counts and sample the final revision on teardown. | 1 |
| Paused tint | Change one emitter's live tint and present the paused pose. Verify masked alpha, sibling values and zero simulation updates. | 65 |
| Replay | Invalidate simulation and rebuild a fixed pose and 16 particles through the specified tick, including tick zero. | 5 |
| Prefab Back | Enter two prefab levels and return twice. Check selection clearing, restored override addresses, hierarchy size and values. | 1 |
| Cached switch | Switch between two loaded trees and back through scene removal and rendering, preserving root identity. | 32 |

The runner forces garbage collection at each heap checkpoint. Active heap is relative to the pre-setup reading. Growth compares the end of timing with the warmed active fixture. A separate allocation profile covers ten more batches at a 16,384-byte sampling interval. The disposal delta compares the final heap after teardown with the pre-setup reading. These signed process-wide JavaScript heap deltas include shared caches and collection noise. Small negative deltas are possible. Allocation estimates are especially noisy for short operations.

### Baseline results

Sizes are player, destination or leaf-tree node counts. Replay varies elapsed ticks instead. Times are milliseconds per operation. The rightmost columns describe the largest case in each row.

| Workload | Small median (32) | Medium median (128) | Large median (512) | Large p95 | Setup ms | Play ms | Active MiB | Disposal delta MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Independent players | 0.025 | 0.075 | 0.250 | 0.500 | 30.9 | 8.1 | 8.153 | +0.068 |
| Nested blend | 0.075 | 0.250 | 0.825 | 1.225 | 41.2 | 11.1 | 11.366 | +0.064 |
| Binding refresh | 0.200 | 0.500 | 2.100 | 3.200 | 21.1 | 5.1 | 5.458 | −0.042 |
| Paused tint | 0.0031 | 0.0077 | 0.0231 | 0.0323 | 436.0 | 10.1 | 147.857 | −0.087 |
| Replay (6, 30, 90 ticks) | 0.040 | 0.060 | 0.140 | 0.200 | 2.2 | 0.2 | 0.463 | +0.001 |
| Prefab Back | 1.900 | 7.700 | 37.800 | 61.300 | 17.5 | — | 4.418 | +2.633 |
| Cached switch | 0.0063 | 0.0250 | 0.1719 | 0.1813 | 26.2 | — | 8.680 | +0.000 |

A second three-launch comparison matched all 21 outputs. Follow up on these measurements in the [scaling plan](property-system.md#milestone-1050--scaling-baseline).

- At 512 emitters the paused edit took 0.0231 ms. The fixture consumed 147.857 MiB while active, and playback startup accounted for 10.1 ms of 436 ms setup. Profile emitter construction and animation separately before attributing this memory to playback.
- At 512 players the nested workload took 3.3 times the independent frame time. Inspect sequence evaluation and blending separately. The two workloads differ in both respects.
- With 512 leaf nodes, heap grew 2.657 MiB across 30 measured prefab round trips. After 10 additional profiled trips and disposal, the residual was 2.633 MiB. The repeat measured 2.660 MiB growth and 2.634 MiB residual. Cached switching left 0.001 MiB on repeat. Check longer runs and retaining paths in 10.5.4 to distinguish bounded caches from continuing retention. The residual alone cannot establish a leak.

## Milestone 10.5.1 — Animation setup and retained heap

On December 16, 2026 the paired runs used Apple M1, Chrome 159.0.8154.59 and the same installed dependencies. The control was `fb038c2` (8.0) and the current runtime was `45e32cc`. All five workloads matched all three output checksums and passed the original budgets and the normalized control comparison. No reference files or limits changed.

### Comparable playback measurements

The table shows 8.0 → current. Each metric is the median across three Chrome launches. Setup includes fixture generation. Retained heap follows 12 warmup steps and forced collection. Allocation and GC use individual steps.

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Sampled KiB/step | Collections/20 steps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense tracks | 2.5 → 0.8 | 3.0 → 1.2 | 77.8 → 64.9 | 15.96 → 13.02 | 2239.3 → 110.5 | 18 → 2 |
| Partial channels | 0.4 → 0.2 | 0.5 → 0.2 | 22.1 → 20.5 | 7.14 → 5.46 | 395.8 → 36.0 | 4 → 0 |
| Layer blend | 0.5 → 0.2 | 0.8 → 0.3 | 26.3 → 21.7 | 7.21 → 5.65 | 739.5 → 56.8 | 8 → 0 |
| Shader parameters | 0.2125 → 0.0375 | 0.25 → 0.0625 | 129.8 → 119.6 | 40.69 → 37.73 | 332.8 → 28.0 | 4 → 0 |
| Material swap | 0.9 → 0.1 | 1.7 → 0.3 | 120.9 → 111.4 | 40.39 → 37.34 | 754.7 → 74.6 | 10 → 1 |

To reproduce, use isolated copies of both revisions with the same dependencies. Use the current `tests/browser.mjs` and performance `run.mjs`, `workloads.mjs`, `check.mjs` and `budgets.mjs` in both. Keep the 8.0 material evaluation API in its copy of `animation.mjs`. Extract its step body as `evaluate(sampleTick)`, seek at `sampleTick / 64` and copy the current `step` and `step.timed` definitions from `materials`. This batches eight distinct shader samples ending at the original checksum position on both revisions. Material swaps still use one evaluation. Run `node tests/performance/check.mjs --animation --capture FILE` in each copy and compare the captures using `compare` with `animationWorkloads`.

The [8.7 comparison](#milestone-87-integration-verification) reported 1.04 MiB extra dense heap over 8.0. This run measured 2.94 MiB less overall and about 95% less allocation per step. A second current capture measured 13.00 MiB retained and 76.5 ms setup for dense tracks. Setup timings varied enough that the memory comparison is more informative.

### Allocation sampling against milestone 10.0

The additional 10.0 reference recorded two misses in the first run. Values below are sampled bytes per step. The last two columns use the same 512-byte sampling interval in temporary copies of both revisions. Standard captures use 16,384 bytes.

| Workload | 10.0 limit | First | Repeat | Finer 10.0 (`2ff51a6`) | Finer current |
| --- | ---: | ---: | ---: | ---: | ---: |
| Partial channels | 35,865.97 | 36,889.2 | 36,093.6 | 29,820.0 | 29,615.2 |
| Shader parameters | 27,864.40 | 28,686.4 | 27,048.4 | 24,308.6 | 23,853.2 |

All five workloads passed the paired finer comparison. Keep the standard misses visible for 10.6. The finer estimates provide no evidence of a sustained allocation increase in these two workloads.

### Setup and teardown checkpoints

Run `npm run bench:animation-setup` or `node tests/performance/run-animation-setup.mjs --json`. For the historical run copy both [the fixture](../tests/performance/animation-setup.mjs) and [the runner](../tests/performance/run-animation-setup.mjs) into the prepared control above. Each launch warms and discards a whole fixture before measuring it again. The runner forces collection between phases, outside timed regions. These phase timings should be compared within this experiment. Summing them will not reproduce the uninterrupted playback benchmark.

- Inputs include the descriptors and clips. Descriptor processing populates the scene cache. The fixture builds each unique component set once and temporarily supplies those objects to the normal tree loader. Hierarchy time includes attaching runtime nodes, indexing placements, scene graph registration and constructing Playback.
- Play includes runtime reset and the initial binding observer. The binding column times the observer and its synchronous first rebuild within Play. Pose evaluates a seek to 0.5 seconds and verifies the result. The emitter fixture then runs one seeded simulation update per emitter without GPU presentation.
- Stop leaves the scene loaded. Disposal removes the graph, calls `Scene.dispose` where available and releases fixture references. The 8.0 runtime predates that method. All three launches on both revisions agreed on pose checksums of 558592, 17408, 22528 and 256 in table order.

| Workload | Descriptors ms | Components ms | Hierarchy ms | Play ms | Binding within Play ms | Pose ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,024 dense targets | 4.5 → 3.5 | 20.6 → 12.5 | 13.0 → 12.6 | 12.6 → 14.9 | 8.6 → 11.5 | 5.7 → 2.4 |
| 512 independent players | 2.9 → 3.0 | 16.5 → 10.2 | 7.1 → 6.6 | 7.3 → 9.5 | 5.4 → 8.1 | 1.9 → 0.9 |
| 512 nested blends | 3.4 → 3.0 | 28.2 → 18.8 | 7.2 → 6.0 | 8.4 → 11.8 | 6.6 → 10.2 | 3.7 → 2.0 |
| 512 animated emitter tints | 3.5 → 3.5 | 437.7 → 418.1 | 11.1 → 10.3 | 14.2 → 15.8 | 9.9 → 10.5 | 2.6 → 1.0 |

All heap readings below are cumulative MiB above the pre-input checkpoint. Small negative values reflect heap noise. The simulation checkpoint added 0.36 MiB for 512 live particles in the current run.

| Workload | Before Play | After pose | After Stop | After disposal |
| --- | ---: | ---: | ---: | ---: |
| Dense | 13.582 → 9.571 | 15.24 → 12.19 | 14.302 → 10.308 | 0.059 → 0.005 |
| Players | 9.794 → 6.395 | 10.63 → 8.05 | 10.080 → 6.721 | −0.003 → −0.007 |
| Nested | 12.161 → 8.696 | 13.33 → 11.25 | 12.437 → 8.999 | 0.013 → 0.016 |
| Emitters | 159.355 → 146.620 | 160.09 → 147.83 | 159.691 → 147.113 | 0.033 → 0.054 |

Component construction saved 3.91 MiB in the dense fixture, while starting playback and applying a pose added 2.62 MiB over the loaded scene versus 1.65 MiB in 8.0. The corresponding nested increment increased from 1.17 to 2.56 MiB. Profile initial binding and active destinations in 10.5.2. The close-to-zero disposal readings cover one warmed lifecycle per fixture. Repeated prefab navigation remains a separate 10.5.4 investigation.

### Particle property allocation diagnostic

The emitter component phase added 144.07 MiB before any animation or particle update. To separate costs, a temporary copy deferred `ParticleSystemProps.bindRuntime` until all components existed, then deferred the first `resetRuntime` until all bindings existed. Both methods ran before tree construction. The diagnostic used the same three-launch protocol and the same verified pose.

| Phase for 512 emitters | Time ms | Incremental MiB |
| --- | ---: | ---: |
| Construct components before binding | 319.2 | 130.78 |
| Connect property reactions and build authored values | 97.5 | 10.45 |
| Restore live values and prepare samplers | 17.5 | 0.54 |

A second temporary copy used plain point arrays in `PSCurve` to estimate the cost of deep observability. Construction fell to 79.0 ms and 42.39 MiB. The 88.39 MiB difference includes observable point and control-handle storage. This experiment removes change tracking for in-place edits and cannot ship as implemented.

Investigate lazy creation of editable default curves separately. Preserve per-placement independence, in-place point and handle edits, descriptor round trips, runtime synchronization, prefab overrides and undo/redo. Compare unopened and fully edited curves, including the cost of the first edit. Keep the existing particle gesture and playback budgets.

## Milestone 10.5.2 — Animation fan-out

Run `npm run bench:fanout` to compare with the [pre-optimization reference](../tests/performance/milestone-10/fanout.json) captured on the runtime at `45ee342`. The command accepts the same `--capture FILE` and `--baseline FILE` options as `bench:scaling`. For a new machine, use the same benchmark files on both revisions. The 21 general scaling cases and their reference remain separate.

The six modes run at 32, 128 and 512 destinations. Each batch advances four frames at 64 Hz. Each launch uses three warmup batches, 30 timed batches and ten separately profiled batches. The [scaling protocol](#measurement-procedure) covers environment checks, forced collection and aggregation across three launches. The runner checks destination poses, authoring isolation, event counts, conflict warnings, teardown and output checksums. [Playback tests](scene-history-testing.md#animation-fan-out) verify boundaries that can fall between batches.

- Independent players each animate their own X channel. Nesting adds two levels of clip references. Layering adds a 25% override on the same channel. The combined case includes both costs.
- The crossfade starts at tick 32. The outgoing looping clip holds its endpoint while the incoming clip gains weight over 128 ticks. The timing window covers entry and blending. The allocation window also reaches the end of the transition.
- In the conflict case one additional parent player writes every child player's X channel. The live base must remain visible at each destination.

### Fan-out results

On December 16, 2026 all 18 cases matched the control checksums on Apple M1 and Chrome 159.0.8154.59. The table shows control → current for 512 destinations. Allocation estimates use the same 16,384-byte sampling interval. Active heap includes the loaded scene. Play includes reset and initial binding.

| Workload | Median ms/frame | p95 ms/frame | Sampled KiB/frame | Play ms | Active MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent | 0.250 → 0.200 | 0.500 → 0.400 | 335.6 → 192.3 | 8.4 → 6.9 | 8.148 → 7.944 |
| Nested only | 0.350 → 0.300 | 0.725 → 0.575 | 735.4 → 244.0 | 9.6 → 8.1 | 8.578 → 8.303 |
| Layer only | 0.750 → 0.450 | 1.100 → 0.750 | 1617.9 → 500.8 | 10.4 → 10.3 | 11.001 → 10.567 |
| Nested blend | 0.850 → 0.500 | 1.275 → 0.825 | 1776.5 → 617.8 | 10.9 → 9.4 | 11.353 → 10.926 |
| Crossfade | 0.800 → 0.475 | 1.300 → 0.800 | 1363.6 → 556.4 | 10.8 → 9.9 | 11.567 → 11.251 |
| Conflicting players | 0.200 → 0.150 | 0.475 → 0.425 | 387.3 → 220.3 | 11.0 → 8.2 | 8.305 → 8.081 |

In the control, adding a layer alone cost more than nesting alone. The new sampler reuses state and layer rows, records direct clip times without per-part maps, and tracks each active nested clip once per part with a flag for multiple instances. Per-source data belongs to the compiled playback plan. It can grow with the number of distinct clips encountered during that plan's lifetime. Replacing the plan or stopping playback releases it.

The separate [setup profile](#setup-and-teardown-checkpoints) measured initial binding at 6.7 ms for independent players and 7.5 ms for nested blends, previously 8.1 and 10.2 ms. Heap added between the loaded hierarchy and the first pose was 1.44 and 2.18 MiB, previously 1.65 and 2.56 MiB. Dense binding took 11.0 ms and added 2.60 MiB through the first pose, close to the prior 11.5 ms and 2.62 MiB. The four setup fixtures left at most 0.070 MiB above the initial heap after disposal.

All 21 general scaling cases matched their checksums. In this separate run the 512-player nested blend took 0.575 ms and 590.6 sampled KiB per frame. Binding refresh at 512 targets measured 2.3 ms versus 2.1 ms in 10.5.0, with the same 3.2 ms p95. The paused tint edit measured 0.0246 ms versus 0.0231 ms. Follow up on those paths separately in 10.5.3. The prefab navigation residual of 2.632 MiB remains open for 10.5.4.

### Runtime budget verification

The first `npm run check:runtime` passed 20 of 23 original workload checks and 16 of 18 additional milestone 10.0 checks. A complete repeat passed all 23 and all 18, respectively, with unchanged limits. Retain the first results for the 10.6 review.

| Metric | First | Repeat | Applicable limit exceeded on first run |
| --- | ---: | ---: | --- |
| Script p95 | 4.7 ms | 4.3 ms | 4.625 ms original, 4.5 ms at 10.0 |
| Shader allocation per step | 28.0 KiB | 23.2 KiB | 27.2 KiB at 10.0 |
| Burst birth setup | 9.8 ms | 8.1 ms | 8.96 ms original |
| Emission rate edit setup | 18.8 ms | 15.6 ms | 17.64 ms original |

## Milestone 10.5.3 — Paused updates

Run `npm run bench:paused` to compare against the [paused reference](../tests/performance/milestone-10/paused.json) captured with the runtime from `01b1f28`. The command supports the same `--capture FILE` and `--baseline FILE` options as `bench:scaling`. Use the same benchmark files on both revisions when capturing a new machine reference. These measurements leave the general scaling, fan-out and runtime references unchanged.

All 30 cases matched their control checksums on December 16, 2026 with Apple M1 and Chrome 159.0.8154.59. Each mode runs at 32, 128 and 512 destinations using the [scaling procedure](#measurement-procedure). Each timed batch contains 65 frames, except for the structural workload which replaces one clip revision per batch. The benchmark checks visible output and sibling isolation outside timing. These are CPU measurements. The [rendering checks](scene-history-testing.md#paused-updates) cover GPU uploads separately.

- The tint cases animate alpha on every emitter. Idle frames make no edit. Visible edits change green on the first material instance. Masked edits change its live alpha while the displayed alpha stays at 0.5. The simulation callback fails the run if a paused material edit replays particles.
- The transform and light cases key X or red and edit Y or green on one destination. The masked transform case changes the underlying X. The nested case plays the transform clip through a child cue.
- The two layer cases use 25% weight. One layer writes the same X as the nested clip, leaving the edited Y unkeyed. The other writes Y and mixes it with the edited live value. Both cases check all destinations.
- Clip replacement changes the X keys on all targets and immediately checks the paused pose. The general scaling suite separately measures binding refresh before displaying a pose and replay over 6, 30 and 90 simulation ticks.

### Paused frame results

Times below show control → current in milliseconds per operation at 512 destinations. The active heap column includes scene and playback state after warmup.

| Operation | Median ms | p95 ms | Active MiB |
| --- | ---: | ---: | ---: |
| Idle emitters | 0.0215 → 0.0185 | 0.0308 → 0.0292 | 145.642 → 145.543 |
| Visible tint edit | 0.0231 → 0.0200 | 0.0308 → 0.0262 | 145.596 → 145.598 |
| Masked tint edit | 0.0231 → 0.0200 | 0.0323 → 0.0277 | 145.611 → 145.606 |
| Visible position edit | 0.0246 → 0.0246 | 0.0292 → 0.0292 | 5.413 → 5.411 |
| Masked position edit | 0.0169 → 0.0169 | 0.0215 → 0.0200 | 5.405 → 5.403 |
| Light color edit | 0.0169 → 0.0169 | 0.0215 → 0.0215 | 7.238 → 7.223 |
| Nested position edit | 0.0231 → 0.0246 | 0.0262 → 0.0277 | 5.405 → 5.452 |
| Layer with unkeyed edit | 0.0738 → 0.0308 | 0.0800 → 0.0369 | 5.659 → 5.724 |
| Layer using the edited base | 0.0831 → 0.0323 | 0.0908 → 0.0385 | 5.619 → 5.699 |
| Replace clip and refresh pose | 2.2 → 2.4 | 3.3 → 3.3 | 5.535 → 5.533 |

Repeated blends showed the largest reduction, 58% and 61% at 512 destinations, with an extra 0.065 and 0.080 MiB of active heap. The first repeated paused display captures the numeric bases. Later displays check those values before resampling. A changed base can cause all keyed channels on that destination to be reevaluated. Conflicts still require evaluation. Playback continues to visit destinations and check emitter order, so idle work still scales with scene size. These measurements did not justify adding notifications to live property writes.

The structural refresh median increased by 0.2 ms with unchanged p95. Keep it visible for the 10.5.5 comparison. This workload replaces every target's curve, so it cannot benefit from reuse of the prior pose.

### Paused update verification

The general scaling suite matched all 21 outputs, including binding refresh at 2.3 ms for 512 targets and the three replay lengths. The separate WebGPU checks passed 45 frames with 11 lighting uploads. The [scene-history tests](scene-history-testing.md#paused-updates) verify that a changed live base resamples one destination, while unkeyed changes reach the pose without any new curve samples.

The first runtime check passed 22/23 original workloads and 16/18 additional 10.0 comparisons. Repeating the property and animation suites brought the combined results to 23/23 and 17/18. All limits are unchanged.

| Metric | First | Repeat | 10.0 limit |
| --- | ---: | ---: | ---: |
| Script median ms | 4.0 | 3.7 | 3.96 |
| Script p95 ms | 4.7 | 4.6 | 4.5 |
| Shader parameter sampled bytes per step | 27,905.2 | 23,769.2 | 27,864.4 |

Script p95 passed the original 4.625 ms limit on repeat. A fresh three-launch control at `01b1f28` measured 3.9 ms median and 4.5 ms p95. All eight property workloads passed against that control. The script workload calls `translateBy` directly and performs no paused pose evaluation. Both revisions reported zero sampled bytes for these writes. Keep the 10.0 p95 miss open for 10.6.

All 18 active fan-out cases matched their expected outputs. To check the effect on moving frames, two additional comparisons used identical benchmark files and reversed the order of the revisions. Values are median ms/frame at 512 destinations, always listed as `01b1f28` → current.

| Active workload | Control run first | Current run first |
| --- | ---: | ---: |
| Independent players | 0.225 → 0.250 | 0.250 → 0.225 |
| Nested only | 0.350 → 0.400 | 0.350 → 0.350 |
| Layer only | 0.475 → 0.525 | 0.475 → 0.450 |
| Nested blend | 0.600 → 0.625 | 0.575 → 0.550 |
| Crossfade | 0.600 → 0.625 | 0.550 → 0.550 |
| Conflicting players | 0.175 → 0.200 | 0.175 → 0.175 |

The first pair showed higher medians across the six active cases. The second pair showed equal or lower medians. The slowdown did not reproduce across both orders. Recheck moving and paused workloads together in 10.5.5.

## Milestone 10.5.4 — Navigation memory

Run `npm run bench:navigation` with the same Chrome setup as the scaling suite. To inspect the disposed 512-node prefab case, use `npm run bench:navigation -- --snapshot /tmp/prefab.heapsnapshot` with an unused filename. Load the file in Chrome DevTools Memory and inspect the largest array backing stores under `WeakSet`. Follow the table edge through the closure context to the property getter. The snapshot runs after the last byte reading and before lifetime probes.

Each case starts a fresh browser, warms three round trips, disposes the fixture and measures a collected baseline. The table shows JS heap in MiB above that baseline in Chrome 159.0.8154.59, V8 15.9.128.52. Each reading follows a task boundary and forced collection. Counts are cumulative. Both workloads run one round trip per cycle without allocation sampling. Prefab navigation enters two definitions and returns twice. Cached switching moves between two loaded scenes and back. The measurements exclude GPU memory and the full editor UI.

| Workload | Nodes | Loaded | 1 | 10 | 30 | 100 | 200 | Disposed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Prefab Back | 32 | 0.355 | 0.363 | 0.512 | 0.589 | 0.800 | 0.872 | 0.361 |
| Prefab Back | 128 | 1.189 | 1.232 | 1.475 | 1.507 | 2.037 | 2.013 | 0.717 |
| Prefab Back | 512 | 4.395 | 4.430 | 4.908 | 6.607 | 14.131 | 14.168 | 9.682 |
| Cached switch | 32 | 0.640 | 0.646 | 0.662 | 0.662 | 0.668 | 0.677 | 0.049 |
| Cached switch | 128 | 2.275 | 2.277 | 2.294 | 2.300 | 2.303 | 2.312 | 0.056 |
| Cached switch | 512 | 8.756 | 8.737 | 8.758 | 8.758 | 8.758 | 8.761 | 0.053 |

A separate pass samples every installed tree with weak references to the scene, root, a descendant, its render node, live transform, scene object and translation property. At each checkpoint, only the current tree and scene survived prefab navigation. Both cached trees remained available. After disposal all sampled references cleared in all six cases. The fixture checks selection clearing, Back, hierarchy size, modifier path, override values and absence of authoring writes. The scene-history suite separately covers material listeners and emitter teardown.

### Retaining paths

MobX 6.13.7 creates an `initializedObjects` WeakSet per observable accessor in `src/types/observableannotation.ts`. The getters on long-lived prototypes keep these sets alive. V8 can collect their keys while keeping the table capacity. In the 200-cycle snapshot the tables for [override](../src/Renderer/Properties/PropertyBase.ts) and [value](../src/Renderer/Properties/Property.ts) occupied 4 MiB each. [SceneObject.components](../src/Scene/Types/SceneObject.ts) and five [SceneNode](../src/Scene/Types/SceneNode.ts) fields (children, parent, modifierNode, parentModifierNode and newItemType) accounted for another 0.5 MiB each.

A separate paired snapshot run followed the original scaling workload of 3 warm, 30 measured and 10 profiled trips after setup. Across the two disposed states the eight tables grew from 1.375 to 5.500 MiB, accounting for 4.125 MiB of the 4.172 MiB increase. This explains why the original 2.633 MiB reading alone was inconclusive. Capacity grows in steps and varies across browser launches and collection schedules.

A second 200-cycle run left 12.683 MiB after disposal at 512 nodes. A longer exploratory run with different checkpoints grew again around 700 trips and left 12.70 MiB after 1,000. Cached switching settled near the loaded size. **A stable upper bound for repeated reconstruction remains unverified.** Use object lifetime assertions as the regression check and keep byte counts diagnostic. Evaluate changes to observable initialization separately against construction time, heap and editor reactivity.

## Milestone 10.5.5 — Scaling verification

On December 16, 2026 the [verification sequence](scene-history-testing.md#scaling-verification) ran on `bb35ad5` with Apple M1, macOS (Darwin 25.5.0), Chrome 159.0.8154.59 and V8 15.9.128.52. TypeScript passed along with 3 property, 58 animation, 15 benchmark and 149 scene-history tests. Both mounted and saved Inspector suites passed. WebGPU verified 45 frames and 11 lighting uploads.

### Runtime budgets

The first `npm run check:runtime` passed both sets of unchanged limits. Each suite used three browser launches. Where two references exist, the runner compared the same measurements against both.

| Suite | Original | Milestone 10.0 |
| --- | ---: | ---: |
| Properties | 8/8 | 8/8 |
| Animation | 5/5 | 5/5 |
| Particles | 5/5 | 5/5 |
| Particle editing | 5/5 | No reference |
| Total | 23/23 | 18/18 |

The runtime workload took 0.9 ms median and 1.0 ms p95 for 1,048,576 scalar reads. Script writes took 3.7 ms median and 3.9 ms p95, below the 10.0 limits of 3.96 and 4.5 ms. Neither workload recorded sampled allocations or garbage collections. Partial channels, shader parameters and billboard pose preparation sampled 31.3, 23.2 and 82.5 KiB per step respectively. The previous misses did not recur. Keep these measurements in the final 10.6 comparison given the variation across earlier runs.

### Scaling comparisons

All 69 cases matched the committed output checksums across three launches per suite. The tables show reference → current at the largest size. The 21 [general cases](#milestone-1050--scaling-baseline), 18 [fan-out cases](#milestone-1052--animation-fan-out) and 30 [paused cases](#milestone-1053--paused-updates) retain their own controls and batch sizes. Their timings are diagnostic.

| General workload | Median ms | p95 ms |
| --- | ---: | ---: |
| Independent players | 0.250 → 0.225 | 0.500 → 0.475 |
| Nested blends | 0.825 → 0.575 | 1.225 → 1.025 |
| Binding refresh | 2.1 → 2.2 | 3.2 → 3.2 |
| Paused tint | 0.0231 → 0.0215 | 0.0323 → 0.0292 |
| Replay 90 ticks | 0.14 → 0.16 | 0.20 → 0.24 |
| Prefab Back | 37.8 → 38.0 | 61.3 → 58.3 |
| Cached switch | 0.1719 → 0.1750 | 0.1813 → 0.1906 |

| Active playback, 512 destinations | Median ms | p95 ms | Sampled KiB/frame |
| --- | ---: | ---: | ---: |
| Independent | 0.250 → 0.250 | 0.500 → 0.450 | 335.6 → 170.3 |
| Nested only | 0.350 → 0.350 | 0.725 → 0.650 | 735.4 → 241.2 |
| Layer only | 0.750 → 0.475 | 1.100 → 0.875 | 1617.9 → 518.1 |
| Nested blend | 0.850 → 0.575 | 1.275 → 1.000 | 1776.5 → 613.8 |
| Crossfade | 0.800 → 0.550 | 1.300 → 0.900 | 1363.6 → 561.1 |
| Conflicting players | 0.200 → 0.175 | 0.475 → 0.500 | 387.3 → 208.7 |

| Paused playback, 512 destinations | Median ms | p95 ms |
| --- | ---: | ---: |
| Idle tint | 0.0215 → 0.0215 | 0.0308 → 0.0292 |
| Visible tint edit | 0.0231 → 0.0246 | 0.0308 → 0.0308 |
| Masked tint edit | 0.0231 → 0.0215 | 0.0323 → 0.0308 |
| Visible position edit | 0.0246 → 0.0292 | 0.0292 → 0.0338 |
| Masked position edit | 0.0169 → 0.0200 | 0.0215 → 0.0231 |
| Light color edit | 0.0169 → 0.0200 | 0.0215 → 0.0246 |
| Nested position edit | 0.0231 → 0.0277 | 0.0262 → 0.0308 |
| Layer with unkeyed edit | 0.0738 → 0.0354 | 0.0800 → 0.0431 |
| Layer using live base | 0.0831 → 0.0369 | 0.0908 → 0.0431 |
| Replace clip and refresh pose | 2.2 → 2.7 | 3.3 → 3.6 |

Active nested blending reduced the median by 32% and sampled allocation by 65% against the fan-out reference. Paused blends saved 52% and 56% against the paused reference. The same run showed higher medians for unblended position and light edits and for refreshing the entire paused pose.

### Setup and lifetime checks

The [setup procedure](#setup-and-teardown-checkpoints) passed all pose, Stop and disposal checks in three launches. These pairs compare the 10.5.1 measurements of the editor at that milestone with the current run. Binding time is included in Play. The last column shows the current post-disposal heap delta.

| Fixture | Play ms | Binding ms | Heap after pose MiB | Disposed MiB |
| --- | ---: | ---: | ---: | ---: |
| Dense | 14.9 → 16.7 | 11.5 → 13.3 | 12.19 → 12.24 | 0.071 |
| Players | 9.5 → 9.2 | 8.1 → 7.6 | 8.05 → 7.85 | −0.008 |
| Nested | 11.8 → 11.2 | 10.2 → 8.9 | 11.25 → 10.87 | 0.016 |
| Emitters | 15.8 → 16.6 | 10.5 → 12.6 | 147.83 → 147.82 | 0.043 |

The nested fixture used 0.38 MiB less heap after posing. Dense and emitter binding took longer. Emitter component construction still dominated setup at 453.6 ms and 144.06 MiB, before any playback.

All six [navigation cases](#milestone-1054--navigation-memory) passed their lifetime checks. After 200 trips at 512 nodes, the disposed delta was 4.187 MiB for prefab reconstruction and 0.054 MiB for cached switching. The shorter general scaling run left 2.634 MiB for reconstruction. The residual was smaller than in 10.5.4 even with unchanged runtime code. The upper bound remains open.

### Follow-up on timing differences

A separate diagnostic used the same current fixture on three temporary source trees. Each revision ran once in each launch position across three rounds, rotating the order. Each case warmed a disposable fixture, ran three warmup batches on the measured fixture, forced collection, then timed 30 batches without allocation sampling. All three groups of ten batches matched checksums across all nine launches. Longer batches reduced timer rounding for replay (31 operations) and paused edits (131 frames). Active frames kept four operations per batch and structural refresh kept one. Compare these medians in milliseconds within this table only.

| Case | Before scaling (`664087a`) | After fan-out (`01b1f28`) | Current (`bb35ad5`) |
| --- | ---: | ---: | ---: |
| 32 independent players | 0.050 | 0.050 | 0.025 |
| 512 active nested blends | 1.025 | 0.625 | 0.625 |
| Refresh 512 bindings | 2.4 | 2.5 | 2.5 |
| Replay 30 ticks | 0.0548 | 0.0581 | 0.0548 |
| Replay 90 ticks | 0.1323 | 0.1323 | 0.1323 |
| Visible position, 512 targets | 0.0260 | 0.0244 | 0.0252 |
| Masked position, 512 targets | 0.0160 | 0.0160 | 0.0160 |
| Light color, 512 targets | 0.0168 | 0.0183 | 0.0168 |
| Nested position, 512 targets | 0.0260 | 0.0252 | 0.0260 |
| Paused blend, 512 targets | 0.0977 | 0.0786 | 0.0351 |
| Live base blend, 512 targets | 0.1206 | 0.0893 | 0.0359 |
| Clip replacement and pose, 512 targets | 2.4 | 2.5 | 2.5 |

The higher medians for small player counts and replay did not recur. Unblended paused edits stayed within 0.0015 ms of the fan-out control. Clip replacement measured 2.5 ms median and 3.5 ms p95 on both the fan-out and current revisions. Binding refresh alone also matched at 2.5 ms median and 3.4 ms p95. Both structural medians remained 0.1 ms above the pre-scaling control. Keep that difference and dense and emitter startup visible in 10.6. The active and paused blend savings persisted.

## Milestone 10.6 — Cleanup verification

The final editor at `8269e85` ran on December 16, 2026 on the [same host and browser as 10.0](#milestone-100--cleanup-baseline). TypeScript passed. The 225 passing tests comprised 3 property, 58 animation, 15 benchmark and 149 scene-history tests. Both Inspector suites passed, including PostgreSQL persistence. All five 32-update particle gestures built zero full component snapshots. WebGPU verified 45 frames and 11 lighting uploads. See the [final audit](property-cleanup.md#milestone-106--final-audit) for runtime isolation and persistence boundaries.

### Runtime comparison

The first `npm run check:runtime` passed **23/23 original checks and 17/18 additional 10.0 checks**. Only sampled allocation for partial channels exceeded its 10.0 limit. The tables preserve that first capture. Each pair shows **before → after**, using `dac6575` for the 18 cleanup workloads and the [10.2.0 reference](#milestone-1020--particle-authoring-baseline) for the five later editing workloads. Each suite used three fresh Chrome launches. The [budget checks](../tests/performance/budgets.mjs) also compare outputs, collection counts and GC time. All references and thresholds are unchanged.

- Direct and runtime reads both took 0.9 ms per 1,048,576 reads. The runtime row is checked against the plain field budget. The getter reads its stored number directly. Allocation sampling found zero bytes for both.
- Script-like writes took 3.8 ms per 1,048,576 translations, up from 3.3 ms. Median and p95 stayed under the 10.0 limits of 3.96 and 4.5 ms. The workload includes invalidation and checks world transforms outside timing. It recorded zero sampled bytes and zero collections.
- Prefab instantiation took 42% less median time and retained 3.10 MiB less heap. All five particle previews became faster. The largest change was emission rate, from 0.175 to 0.0031 ms per preview.

**Properties and scene operations**

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Sampled KiB/step |
| --- | ---: | ---: | ---: | ---: | ---: |
| plain | 0.9 → 0.9 | 1 → 1.3 | 0.1 → 0.1 | 0.03 → 0.03 | 0.0 → 0.0 |
| property | 18.2 → 15.6 | 18.6 → 16 | 4.7 → 2.1 | 1.56 → 0.76 | 0.0 → 0.0 |
| runtime | 0.9 → 0.9 | 1 → 1 | 0.3 → 0.2 | 0.07 → 0.07 | 0.0 → 0.0 |
| instantiate | 24.2 → 14.1 | 29.7 → 25.2 | 0.2 → 0.2 | 13.67 → 10.57 | 25301.2 → 15794.6 |
| staticScene | 4.578e-6 → 3.815e-6 | 5.341e-6 → 4.578e-6 | 67.7 → 54.3 | 24.74 → 16.90 | 0.0 → 0.0 |
| animation | 0.2 → 0.1 | 0.3 → 0.2 | 31.2 → 25.1 | 7.57 → 5.59 | 35.2 → 36.1 |
| script | 3.3 → 3.8 | 3.6 → 3.9 | 35.6 → 27.3 | 12.44 → 8.52 | 0.0 → 0.0 |
| particles | 0.4 → 0.4 | 0.5 → 0.5 | 25.8 → 25.4 | 6.30 → 6.26 | 311.0 → 311.8 |

**Animation**

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Sampled KiB/step |
| --- | ---: | ---: | ---: | ---: | ---: |
| denseTracks | 0.8 → 0.7 | 1.1 → 1 | 81.8 → 58.3 | 16.99 → 13.01 | 108.9 → 102.5 |
| partialChannels | 0.2 → 0.1 | 0.2 → 0.2 | 25.6 → 19.7 | 7.45 → 5.48 | 30.5 → 39.3 |
| layerBlend | 0.2 → 0.2 | 0.3 → 0.3 | 26 → 20.9 | 7.59 → 5.62 | 55.3 → 28.8 |
| shaderParameters | 0.0375 → 0.0375 | 0.0625 → 0.0625 | 128 → 119.2 | 40.91 → 37.71 | 23.2 → 22.4 |
| materialSwap | 0.1 → 0.1 | 0.2 → 0.3 | 122.2 → 112.9 | 40.56 → 37.39 | 85.3 → 76.9 |

**Particle simulation and presentation**

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Sampled KiB/step |
| --- | ---: | ---: | ---: | ---: | ---: |
| burstBirths | 0.3 → 0.3 | 0.8 → 0.8 | 7.3 → 7.1 | 1.04 → 1.02 | 342.3 → 379.5 |
| lifetimeMotion | 0.3 → 0.3 | 0.4 → 0.4 | 3.8 → 3.7 | 0.79 → 0.77 | 153.7 → 146.5 |
| groundImpacts | 0.1 → 0.2 | 0.3 → 0.3 | 4 → 4.5 | 1.60 → 1.58 | 257.1 → 249.1 |
| billboardPose | 0.2 → 0.2 | 0.3 → 0.3 | 17.6 → 17.2 | 1.39 → 1.37 | 76.9 → 84.9 |
| billboardDraw | 1.7 → 1.7 | 4.9 → 5.3 | 5.4 → 5.7 | 1.40 → 1.38 | 355.7 → 374.3 |

**Particle previews against 10.2.0**

| Workload | Median ms | p95 ms | Setup ms | Retained MiB | Sampled KiB/step |
| --- | ---: | ---: | ---: | ---: | ---: |
| emissionRate | 0.175 → 0.0031 | 0.225 → 0.0109 | 12.6 → 13.7 | 1.35 → 1.23 | 89.8 → 5.6 |
| lifetimeCurve | 0.2125 → 0.0375 | 0.25 → 0.075 | 5.9 → 5.7 | 0.97 → 0.91 | 95.3 → 21.6 |
| sizeCurve | 0.2375 → 0.0875 | 0.275 → 0.1125 | 5.7 → 5.2 | 0.93 → 0.86 | 123.3 → 53.7 |
| gradientKey | 0.2125 → 0.0625 | 0.25 → 0.075 | 6.2 → 5 | 0.93 → 0.79 | 99.2 → 26.5 |
| burstCurve | 0.225 → 0.0625 | 0.2625 → 0.0875 | 5.2 → 5.2 | 0.95 → 0.88 | 110.5 → 40.9 |

### Animation allocation review

The [three-launch repeat](scene-history-testing.md#cleanup-verification) passed all five original animation comparisons. It again passed four of five against 10.0, this time missing shader parameters. Both standard captures used the same 16,384-byte sampling interval and 20 allocation steps. The table shows sampled KiB per step, rounded after comparison.

| Workload | 10.0 limit | First | Repeat |
| --- | ---: | ---: | ---: |
| Partial channels | 35.0 | **39.3** | 32.8 |
| Shader parameters | 27.2 | 22.4 | **30.4** |

For diagnosis, temporary copies of `dac6575` and `8269e85` ran the same current animation harness with a 512-byte sampling interval, three launches each and 20 allocation steps. The paired comparison passed all five workloads. Partial channels rose from 29,467.4 to 31,750.2 bytes per step (+7.7%). Shader parameters rose from 27,037.0 to 27,119.6 (+0.3%). Neither increase exceeded the paired allowance. The finer estimates help assess the magnitude of the changes. Both standard misses remain on record.

### Scaling and startup review

All 21 general, 18 fan-out and 30 paused cases matched the output checksums in their [respective references](#milestone-1055--scaling-verification). The table shows selected results at 512 destinations. Times are per operation. The general suite measures binding refresh separately from the paused suite's synchronous clip replacement and pose update.

| Suite | Operation | Median ms | p95 ms |
| --- | --- | ---: | ---: |
| General | Binding refresh | 2.1 → 2.1 | 3.2 → 3.0 |
| Fan-out | Nested blend | 0.850 → 0.575 | 1.275 → 0.900 |
| Fan-out | Crossfade | 0.800 → 0.575 | 1.300 → 0.975 |
| Paused | Position edit | 0.0246 → 0.0292 | 0.0292 → 0.0338 |
| Paused | Blend with unkeyed edit | 0.0738 → 0.0354 | 0.0800 → 0.0415 |
| Paused | Blend using live base | 0.0831 → 0.0369 | 0.0908 → 0.0462 |
| Paused | Replace clip and refresh pose | 2.2 → 2.4 | 3.3 → 3.4 |

The active nested blend used 605.8 sampled KiB per frame, down from 1,776.5. The two paused blends retained the 52% and 56% median reductions seen in 10.5.5. Ordinary position edits and full clip replacement remained slower than their stored controls. In the [three-revision diagnostic](#follow-up-on-timing-differences), the last two revisions had identical structural refresh medians and p95. Those checks and this run used the same production code for the final revision.

The [setup fixtures](#setup-and-teardown-checkpoints) passed pose, simulation, Stop and disposal checks. Each pair below compares the 10.5.1 editor with the final editor. Binding is included in Play. The final column shows the collected heap delta after disposal in this run.

| Fixture | Component construction ms | Play ms | Binding ms | After pose MiB | Disposed MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dense | 12.5 → 12.5 | 14.9 → 15.4 | 11.5 → 12.5 | 12.19 → 12.24 | 0.059 |
| Players | 10.2 → 10.7 | 9.5 → 8.1 | 8.1 → 6.7 | 8.05 → 7.85 | −0.005 |
| Nested | 18.8 → 21.3 | 11.8 → 10.5 | 10.2 → 8.4 | 11.25 → 10.86 | 0.006 |
| Emitters | 418.1 → 441.9 | 15.8 → 15.7 | 10.5 → 11.8 | 147.83 → 147.80 | 0.040 |

Dense and emitter binding times improved from 13.3 and 12.6 ms in 10.5.5 but remained above 10.5.1. Emitter component construction alone added 144.06 MiB. The [editable curve diagnostic](#particle-property-allocation-diagnostic) identifies the main opportunity for reducing that cost.

All six [navigation checks](#milestone-1054--navigation-memory) passed. With 512 nodes, 200 prefab trips left 5.690 MiB above baseline after disposal. Cached switching left 0.058 MiB. All sampled scene objects cleared after disposal. The upper bound on MobX table capacity remains open.
