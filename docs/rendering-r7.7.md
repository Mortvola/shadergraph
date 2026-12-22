# R7.7 — Music Room workflow review

December 22, 2026 · [Matched views](rendering-comparisons/bounce/index.html) · [Recorded results](../tests/performance/rendering-r7.7.json) · [R7 workflows](rendering-r7.md)

## Night controls and visual findings

**The Music Room — Lighting Calibration** (project 21, scene 260) supplied the saved control. The two working copies, **Forward** and **Reverse**, lived in separate temporary Chrome profiles behind a GET-only proxy. Both used the [R6.8 setup](rendering-r6.8.md) with neutral replacements for five wall and carpet textures. This deliberately removes some surface color and texture. Keep the original room for judging finishes.

Each row links the direct and Full bounce frames. The three scene-local camera references have empty instance paths. Preserve the individual vertical fields of view when reproducing this study.

| Camera and node | FOV | Night reference | Pair | Observations |
| --- | ---: | --- | --- | --- |
| Reference Photo · 403978098 | 52.3° | IMG_6756 | [Direct](rendering-comparisons/bounce/direct-1.webp) / [Full](rendering-comparisons/bounce/baked-1.webp) | The piano and pictures line up well. The sofa fills more of the right side, the stand is farther into frame and the book looks pink. Floor contact is easier to read with bounce. The carpet lacks the photograph's warm grain. |
| Reference Photo 2 · 158554910 | 52.2° | IMG_6757 | [Direct](rendering-comparisons/bounce/direct-2.webp) / [Full](rendering-comparisons/bounce/baked-2.webp) | The table's drawer side stays dark. The California map and stand sit close to their photo positions but the paper and map are much dimmer. More of the cabinet enters at left. |
| Reference Photo 3 · 1506094774 | 54° | IMG_6763 | [Direct](rendering-comparisons/bounce/direct-3.webp) / [Full](rendering-comparisons/bounce/baked-3.webp) | More piano and bench enter the foreground. The sofa lacks the bright leather creases. The mirror wall has a strong orange patch and the blinds look blue. IMG_6762 shows a broad bright reflection on the tabletop that is missing here. |

Keep IMG_6761 for daylight. In these night tests the hallway and window contribute no light. The physical entrance fixture is 1,800 lm at 3000 K. The two existing spill lights represent the adjoining room above the partition and through the passage. Environment intensity is zero and local reflections are off. The camera uses Linear HDR, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder. Capture at 1400 × 1050, 1×, Display P3, playback stopped, scene edit revision 0.

**Keep bounce optional.** Investigate the fixture's orange spill on the entrance separately from the cool shaded walls and seating. Compare neutral and original finishes under the same light before adjusting white balance. Check reflection and roughness on the table and leather after diffuse lighting is calibrated.

## Workflow results

- **Lighting.** Temporary presets targeted just the two adjoining lights. Forward used Fixture → Night → Fixture and Reverse used Night → Fixture. Fixture suppressed both spill sources and visibly changed every view. Night and Exit each reproduced the original direct frame exactly. No application to the authored scene was needed.
- **Reference and capture.** The editor fitted each local JPEG to the Output canvas. Raising opacity from 50% to 100% left the third camera's PNG identical to a separate capture without the overlay, both with and without bounce. For every pair the Output comparison found zero framing mismatches and only the bake metadata changed. PNG hashes repeated across runs. The linked WebPs use R6.8's separate encoding and all six matched that archive byte for byte. The photographs remain local.
- **Integrity.** Each workflow restored the frame, edit revision and undo/redo counts. Both browser copies read identical API payloads. The unchanged control reopened with the same default camera, photo views, fixture on/off samples, geometry inventory and resource counts. The temporary profile and its local bake were discarded.
- **Geometry Study.** A separate read-only scan of **The Music Room — Geometry Study** (14, scene 252) returned 203 items, 1,360 links and zero eligible assets. For example, `/Room finishes/Cream moulding` (material 65) uses `shaderId` to select `/Room finishes/Lit • Interior surfaces` (shader 35). Its `Graph default.properties[0] (Surface).value` protects `/Textures/English walnut` (texture 85). This is the texture's only incoming link. The shader has 100 material assignments. A saved default remains a dependency even when overridden.
- **Disposable cleanup.** The [database](../tests/inspector/cleanup.mjs) and [browser](../tests/inspector/cleanup.jsx) tests passed using temporary PostgreSQL and upload storage. Cancellation cleared the selection. A concurrent duplicate delete produced one success and one conflict. A forced failure rolled back the whole selection. Deleting texture 20, material 98 and texture 21 exposed shader 55 for a later review and preserved the file shared with texture 22. Retry drained the cleanup queue. After confirming texture 24 in the UI, reload showed it gone and protected texture 7 intact. Neither Music Room project received a delete request.

## Performance

Apple M1, 8 GiB, headless Chrome 159.0.8154.113, same machine and browser as [R6.8](../tests/performance/rendering-r6.8.json). All times below are milliseconds unless marked otherwise. Review controls were closed for playback. On camera 3 the harness collected 21 GPU timestamps separately from 180 playback intervals after 30 warmup frames. Table and camera motion use a 15 cm horizontal excursion. The saved control retains its original shadow workload. Compare each row to the corresponding R6.8 workload and run order.

| Run | Motion | GPU median / p95 | Host median / p95 | Interval median / p95 | Draws | Δ p95 GPU / host |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Control before | Still | 11.338 / 13.304 | 1.5 / 1.9 | 16.7 / 16.8 | 253 | −10.289 / −0.6 |
| Control before | Table | 12.845 / 15.860 | 2.0 / 2.3 | 16.7 / 16.7 | 1166 | −5.701 / −1.5 |
| Forward direct | Still | 10.879 / 14.942 | 1.6 / 2.8 | 16.7 / 16.8 | 253 | −7.537 / +0.1 |
| Forward direct | Table | 12.255 / 16.056 | 1.8 / 2.1 | 16.7 / 16.8 | 373 | −9.700 / −1.3 |
| Forward Full | Still | 13.173 / 15.335 | 1.5 / 1.8 | 16.7 / 16.7 | 259 | −10.093 / −1.4 |
| Forward Full | Table | 12.714 / 15.270 | 1.9 / 2.3 | 16.7 / 16.7 | 379 | −7.733 / −0.4 |
| Reverse Full | Still | 12.452 / 15.598 | 1.8 / 2.3 | 16.7 / 16.8 | 259 | −8.912 / +0.2 |
| Reverse Full | Table | 13.894 / 16.712 | 2.2 / 3.8 | 16.7 / 16.8 | 379 | −6.946 / +0.5 |
| Reverse direct | Still | 11.141 / 14.811 | 1.8 / 2.3 | 16.7 / 16.8 | 253 | −9.699 / −0.2 |
| Reverse direct | Table | 12.386 / 15.532 | 2.1 / 2.6 | 16.7 / 16.8 | 373 | −9.241 / −0.2 |
| Control reopened | Still | 11.862 / 14.877 | 1.6 / 2.2 | 16.7 / 16.7 | 253 | −8.716 / −0.3 |
| Control reopened | Table | 12.517 / 15.204 | 2.2 / 3.0 | 16.7 / 16.7 | 1166 | −6.357 / −0.8 |
| Forward direct | Camera | 11.862 / 14.025 | 1.65 / 3.4 | 16.7 / 16.7 | 253 | New |
| Forward Full | Camera | 13.369 / 15.925 | 1.5 / 1.9 | 16.7 / 16.8 | 259 | New |
| Reverse direct | Camera | 9.896 / 14.287 | 1.6 / 2.2 | 16.7 / 16.8 | 253 | New |
| Reverse Full | Camera | 11.796 / 15.204 | 1.9 / 2.6 | 16.7 / 16.8 | 259 | New |

Only the main still/table timing blocks reverse. Camera checks run during capture preparation in direct then Full order in both profiles. R6.8 had no equivalent camera series. All 16 series stayed below 5 ms host p95 with zero intervals over 25 ms. Full with the moving table exceeded 16.67 ms GPU p95 by 0.042 ms in Reverse. Forward stayed within budget. No repeated timing regression appeared against R6.8. Its saved control already missed the GPU budget at 23.593 / 21.561 ms p95 (still / moving). The control also ran much faster this session, so attributing the timing improvements to R7 would be misleading.

All comparable draw and upload counts matched R6.8. The sampled frames used 755 buffer writes (198,964 bytes) for still/table and 759 (201,332 bytes) for camera motion. No texture writes occurred. The control has 251 batches and 1,354,440 bytes of mesh buffers. Full retained 23,232,276 bytes of GPU lighting resources. Peak sampled Chrome process-tree RSS was 1,262 / 1,266 MiB (Forward / Reverse). One-second sampling can miss spikes and count shared pages twice. WebGPU does not expose a whole-device allocation peak.

### One-time and interactive costs

| Operation | Forward | Reverse |
| --- | ---: | ---: |
| Start through first direct view and patch readback | 3,316.3 | 3,282.1 |
| Full bake | 44,737.2 | 43,641.2 |
| Reopen bake | 525.7 | 301.4 |
| Fixture / Night / Exit, median through GPU completion | 13.3 / 25.7 / 22.9 | 12.1 / 19.2 / 20.6 |
| Reference mount and decode / opacity, direct median | 118.1 / 32.9 | 112.4 / 33.4 |
| Direct / Full PNG, median | 76.5 / 87.3 | 73.8 / 73.8 |

Opacity includes two animation frames for UI settlement. Decode excludes local JPEG transfer. PNG includes frame stabilization and encoding. The Geometry Study API scan alternated request order six times. Dependency and cleanup scans took 315.22 and 99.56 ms on first request, then 73.66 and 76.38 ms median including transfer and JSON parsing.

## Reproduction

Run `npm run test:workflow-review` offline for image hashes, settings, recorded comparisons and timing deltas. Run `npm run test:inventory` with the companion server repository for the isolated cleanup checks.

For fresh measurements, use the local editor API on port 3000 and the original projects and browser version. The [runner](../tests/performance/run-workflow-review.mjs) requires Chrome, WebGPU timestamp support and macOS `ps`. Give the temporary directory local JPEG conversions of IMG_6756, IMG_6757 and IMG_6763. Keep the highlight reference for visual inspection. Run from the repository root in sequence.

```sh
D=$(mktemp -d)
for n in 6756 6757 6763 6762; do
  sips -s format jpeg "$HOME/Downloads/IMG_$n.HEIC" --out "$D/$n.jpg"
done
node tests/performance/run-indirect-baseline.mjs "$D/before.json"
node tests/performance/run-workflow-review.mjs "$D" "$D/forward.json"
node tests/performance/run-workflow-review.mjs "$D" "$D/reverse.json" --reverse
node tests/performance/run-indirect-baseline.mjs "$D/after.json"
node tests/performance/workflow-inventory.mjs > "$D/inventory.log"
node tests/performance/workflow-results.mjs "$D" "$D/results.json"
```

The live runner checks the complete R6.8 image hashes, patch values, placement inspection and table shadow results. The collector checks all capture settings before retaining the enabled lights and shared settings once. Keep the local photos outside version control. Repeat visual inspection against the linked images when camera poses, scene assets or lighting change.
