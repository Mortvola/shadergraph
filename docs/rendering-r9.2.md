# R9.2 — GPU buffer uploads

December 22, 2026 · [Plan](rendering-r9.md) · [Measurements](../tests/performance/rendering-r9.2.json) · [Raw samples](../tests/performance/rendering-r9.2.samples.json.gz)

**The unchanged Calibrated Night view now submits one 4-byte write per frame.** The [R9.1 baseline](rendering-r9.1.md) submitted 761 writes totaling 198,964 bytes. The frame retained its 255 draws, image hash and shadow cache hits. The paired experiment could not resolve a frame-time improvement.

## Where the bytes went

The 1,205 visible placements occupy 253 batches in project 22, scene 261. Each batch previously uploaded three complete active prefixes. The two matrix streams each contributed 253 calls and 77,120 bytes. Packed color, ID and padding contributed 253 calls and 38,560 bytes. An empty range-circle list cost another 6,160 bytes. Shader time accounts for the remaining four bytes. Camera, light, shadow, environment and material buffers already avoided writes on the unchanged frame.

[InstanceUpload](../src/Renderer/InstanceUpload.ts) keeps the last submitted words for each drawable stream. After packing, it compares the active prefix bit for bit and sends one interval from the first through the last changed word. This includes gaps between distant changes and bounds queue calls to one per stream. Packing order, mirrored winding, animation, parent transforms and shared material batch transitions are reflected in those final bytes. No editor property notifications are needed.

The mirror grows with occupancy, retains valid trailing slots across shrinkage and initializes the active prefix on growth beyond capacity or a different GPU target. A throwing queue call leaves the new data uncommitted. Each renderer remembers which circle buffer was last empty. First use and clearing write the count, visible overlays retain their full update, and the shader clock continues to advance.

## Diagnostic frames

The [audit](../tests/performance/upload-audit.mjs) reconstructs every active instance prefix from the actual queue arguments. It compares the result with CPU staging data after each submission. Counts include shader time. They exclude asset loading, texture writes, command-encoder copies and GPU-internal traffic.

| Workload | Calls | Bytes | What changed |
| --- | ---: | ---: | --- |
| First room draw | 782 | 196,140 | 192,800 instance bytes, 260 camera, 2,224 lights, 832 shadow matrices, 16 environment, 4 circle count, 4 time |
| Still | 1 | 4 | Time |
| One color channel | 2 | 8 | One packed word and time |
| Table parent translated 15 cm | 51 | 13,316 | 25 model ranges and 25 inverse ranges |
| Camera translated 15 cm | 5 | 2,372 | Three camera writes and view-space lights |
| All 1,205 green channels | 254 | 31,480 | One range per color stream |
| 1,205 independent translations | 507 | 125,524 | Both matrix streams in every batch |
| First local material override | 7 | 808 | Private uniforms and regrouped instances |
| Hold override | 1 | 4 | Time |
| Change private Gain | 2 | 16 | One 12-byte material block and time |
| Reset override | 3 | 636 | Rejoined shared batch |
| Stress arena tick 35 | 42 | 92,396 | 65,312 billboard bytes, 24,472 cube matrix bytes, 2,224 lights, 384 shadow matrices and time |

The stress capture matched R9.1. Its prior upload was 122,212 bytes. Room graphs can ignore vertex color, so the color tests check the actual packed words. The motion tests also require a changed view and exact image restoration. The material check verifies the sibling and shared binding. Separate readbacks checked initialization, reuse and partial edits across four buffers on two WebGPU devices.

## Cost and decision

| Median diagnostic ms per iteration | Room | Stress arena |
| --- | ---: | ---: |
| Collect, pack and discard pending instances | 0.258 | 0.100 |
| Compare unchanged streams with a dummy queue | 0.087 | 0.038 |
| Queue full prefixes from packed data | 0.182 | 0.050 |
| Submit unchanged streams with the real queue | 0.080 | 0.035 |

The isolated loops reused a single packed frame for uploads, with 20 iterations per block and ten measured blocks after one warmup. Queue drains occurred outside timing. These overlapping diagnostics cannot be summed. The arena loop measures unchanged tick 35 data. Live particles usually change every tick.

The room retained 192,800 additional CPU bytes across 759 mirror arrays. Stress retained 113,440 bytes across 51 arrays. This counts typed payloads only. The source views share staging memory. GPU buffer sizes are unchanged. Stable occupancy reuses storage. Growth can temporarily retain both old and new arrays until garbage collection. Process memory and total JavaScript allocation rates were not sampled.

The [pilot](../tests/performance/upload-pilot.mjs) used revision `d1a8a025` plus this change, Chrome 159.0.8154.113 on metal-3, 1400 × 1050 Output camera 3 and the saved direct settings. Power conditions were unavailable. Each of six blocks contained a full-write reference, an identical repeat and the candidate, covering all six permutations. The reference replays full instance writes and the empty circle payload. Each trial used 120 warmups and 600 measured frames. All 10,800 GPU samples matched and no interval exceeded 25 ms.

| Metric in ms | Full median p95 | Range median p95 | Maximum A/A difference | Full first delta | Range first delta |
| --- | ---: | ---: | ---: | ---: | ---: |
| Host | 1.95 | 1.85 | 1.2 | −0.1 | −0.1 |
| GPU | 10.617 | 11.174 | 1.245 | −0.196 | +0.983 |
| Interval | 16.7 | 16.7 | 0.1 | 0 | +0.1 |

Deltas are candidate minus full. All trials met the host and GPU targets. Keep the bounded range updates for their measured reduction in redundant calls and bytes. Avoid more elaborate sparse tracking until a dynamic workload justifies it. [R9.3](rendering-r9.md#r93--transform-updates-and-scene-traversal) should examine the collection work that remains even with zero instance uploads.

## Reproduction

Run `npm run test:uploads` for the offline tests and archive verification. For a fresh run use the [R9.1 prerequisites](rendering-r9.1.md#reproduction) and unused file names. Run the pilot alone to avoid competing GPU work.

```sh
npm run bench:upload-pilot -- /tmp/pilot.json
npm run bench:upload-audit -- /tmp/audit.json
node tests/performance/upload-results.mjs /tmp/pilot.json /tmp/audit.json
```

An optional third path prefix writes a report and compressed samples for review. The comparison requires timestamp support and matching reference images. Historical reports retain their original upload counts.
