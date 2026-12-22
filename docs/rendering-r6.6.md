# R6.6 — Runtime indirect lighting

December 21, 2026 · [R6 plan](rendering-r6.md) · [Paired measurements](../tests/performance/rendering-r6.6.json)

## Using a completed bake

After drawing the scene, await `renderer.setIndirectLighting(root, bake)` with the [R6.5 result](rendering-r6.5.md). Pass false as the third argument for probes alone. The renderer prepares bindings and pipelines before swapping results. A superseded request returns false. Invalid placements reject installation. Call `renderer.clearIndirectLighting()` to release the result. With nothing installed the original pipelines run without extra textures or draws. The study uses an isolated browser and leaves the saved Music Room unchanged. Editor controls, persistence and full input invalidation belong to R6.7.

- [Receiver preparation](../src/Renderer/Indirect/Receivers.ts) resolves scene and prefab instance references once. Mesh identity and the chart index within that geometry select the surface. Placements retain their own transforms and tile offsets independently of material batches. The renderer checks mapped nodes for changes in activity, mobility and geometry and compares transforms when world revisions change. Node removal, canvas teardown and device invalidation clear the result. Callers must still clear for other input changes such as light or occluder edits.
- A depth-equal pass reads existing depth and samples the padded RGBA16F atlas. It shares each indexed chart stream across placements of the same geometry and winding. Missing charts clip out. The 49 mapped placements use six extra indexed draws for 450 charts. There are no splits in the main geometry batches.
- [Deferred PBR shading](../src/Renderer/Indirect/ReceiverShader.ts) prefers valid atlas samples. Remaining pixels use directional probes with world-space normals. The stored irradiance already includes division by π and visibility. Apply diffuse color, Fresnel attenuation and coat transmission once. Suppress live environment diffuse only for a valid sample from a bake that included the environment. Direct lighting, shadows and specular reflections stay live. Absent coverage leaves the live result intact.
- Each probe cell contains 4 × 4 × 4 visibility masks. Each byte records which of eight neighbors can see the subcell center. Bake time includes these segment tests. Playback renormalizes trilinear weights over visible neighbors without tracing rays. Subcells span roughly 7.7 × 6.9 × 7.6 cm here. Visibility can change within a subcell near a thin wall or opening. Check these boundaries in R6.8.

## Playback costs

The combined environment and local reflection variant uses four bind groups and 15 of 16 sampled textures. Reception adds a uniform, two read-only storage buffers and one sampled texture. The G-buffer remains at 32 bytes/sample. At 1400 × 1050 the extra target occupies 11,760,000 bytes. One full write and read total 22.43 MiB/frame or 1.31 GiB/s at 60 Hz. This estimates logical traffic excluding depth, atlas and probe fetches, caching and compression.

Probe-only resources occupy 167,480 bytes including 84,480 bytes of masks. Hybrid resources total 23,040,468 bytes including the 10.5 MiB atlas and target. Two such sets plus one staged atlas fit under 64 MiB. These counts exclude driver allocations and CPU bake data. The 32 MiB resident limit disables the target at 2000 × 1500, leaving probes or live fallback. Returning to 1400 × 1050 restores the pass without another upload.

The [runtime study](../tests/performance/indirect-runtime.mjs) uses the calibrated 3000 K fixture for bounce, a 32 texel/m atlas with 12 samples per texel and 128 samples per probe on a 12 × 9 × 16 grid. The live path includes local reflections and the zero-intensity global environment. Two runs reverse mode order. Each case records 21 full GPU frames and 180 playback intervals after 30 warmup frames with the table fixed or moving 15 cm. Times are milliseconds, listed in trial order.

| Mode | Table | GPU median | GPU p95 | Host p95 | Draws |
| --- | --- | --- | --- | --- | --- |
| Disabled | Fixed | 10.289 / 11.928 | 15.598 / 15.663 | 2.5 / 2.2 | 253 |
| Probes | Fixed | 13.304 / 12.190 | 16.384 / 16.450 | 2.3 / 2.1 | 253 |
| Hybrid | Fixed | 13.107 / 13.042 | 16.384 / 16.122 | 2.2 / 2.2 | 259 |
| Disabled | Moving | 14.418 / 12.714 | 16.122 / 16.187 | 3.5 / 2.5 | 373 |
| Probes | Moving | 14.680 / 13.697 | 16.777 / 16.843 | 2.8 / 2.8 | 373 |
| Hybrid | Moving | 14.090 / 14.942 | 16.908 / 16.646 | 2.3 / 2.5 | 379 |

**GPU timing remains open.** Moving hybrid exceeded 16.67 ms once. Moving probes exceeded it twice. Probes alone added 0.65–0.79 ms at p95 in both orders, above the 0.50 ms investigation threshold. Profile the eight-neighbor lookup and deferred shading before expanding coverage. Host p95 stayed below 5 ms, queue drain ranged from 7.5 to 11.7 ms and no interval exceeded 25 ms. Every mode retained 755 buffer writes totaling 198,964 bytes and zero texture writes per measured frame. Bakes took 45.75–46.57 s. First installation took 47.2 ms for probes and 73.4 ms for hybrid in their respective first runs. Keep installation off the playback path.

Both trials matched the three R6.0 control hashes. Clearing restored the original pixels. Hybrid differed from probes at 289,924 pixels. The shared WGSL lookup agreed on validity at all 128 points along the table track with aggregate relative RGB error 2.17 × 10⁻⁷ against exact CPU neighbor tests. This checks interpolation along one path. Final room appearance remains for R6.8.

## Reproduction

Run `npm run test:indirect` for controlled CPU/GPU comparisons and archived report checks. With the Music Room available from the editor server on port 3000, use fresh filenames for the read-only study.

```sh
node tests/performance/run-indirect-runtime.mjs /tmp/lifecycle.json --smoke
node tests/performance/run-indirect-runtime.mjs /tmp/forward.json
node tests/performance/run-indirect-runtime.mjs /tmp/reverse.json --reverse
node tests/performance/indirect-runtime-results.mjs /tmp/forward.json /tmp/reverse.json
```

The short run checks camera reuse, resizing, nonzero sky replacement, empty masks, atlas-only operation and stale placement rejection. Run the longer trials separately on an idle machine.
