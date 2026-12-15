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
| instantiate | Populate a fresh scene cache from prepared descriptors and expand 64 placements through four prefab levels with inherited scale and placement-specific translation. Each placement has 16 nodes, for 1,024 expanded nodes. |
| staticScene | Update world transforms for an unchanged 2,048-node tree with eight children per branch. |
| animation | Advance one looping player by a 60 Hz tick, sample 512 bound linear translation tracks and update the 513-node hierarchy. |
| script | Perform 1,048,576 read-modify-writes through cached live translation vectors across 1,024 nodes. This estimates direct access cost. A future script host, API checks and matrix updates would add work. |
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

Allocation estimates include the full measured workload and harness. In particular, investigate the traversal and matrix work in [SceneGraph.updateTransforms](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) before attributing static-scene allocations to properties. Use allocation call stacks to establish causes before optimizing.
