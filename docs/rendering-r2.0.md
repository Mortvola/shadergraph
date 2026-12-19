# R2.0 — Environment rendering architecture and baseline

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Music Room control](rendering-r1.6.md#r164--visual-and-performance-review)

R2 adds indirect lighting to the opaque PBR path. R2.0 fixes the design and measures the current renderer. The asset, controls and shader changes start in subsequent milestones. Keep both existing Music Room projects unchanged and use another independent copy for environment experiments.

## Asset and scene contracts

- **R2.1** adds a reusable Environment project item with a stable ID, original bytes, revision, dimensions and importer version. Start with Radiance RGBE HDR, 2:1 equirectangular panoramas in linear sRGB primaries. Support the standard top-to-bottom, left-to-right orientation first. Reject unsupported encodings, invalid dimensions, nonfinite or unrepresentable radiance and truncated inputs before publishing the asset. Validate bounds before allocating decoded memory. Preserve the source for reimport. Defer EXR and color profile conversion.
- Implement server storage, folder operations, copy and deletion checks alongside the editor importer. Map references on project duplication. Keep derived GPU data disposable and exclude it from scene serialization and undo. Bypass the [ordinary texture upload](../src/Renderer/Textures/TextureManager.ts) to preserve values above one. Test a labeled panorama with distinct poles, cardinal directions and a bright patch across the seam.
- **R2.2** adds optional scene settings. Store an environment asset ID (default null), finite nonnegative lighting intensity (1), yaw in radians (0, degrees in the Inspector), and background mode (existing background by default). R2.5 adds the environment background choice and independent background intensity (1). Share orientation so reflections and the visible panorama align. Zero lighting intensity can leave the sky visible. Hiding the sky leaves illumination intact. Cameras inherit the scene settings.
- Use the editor property and history mechanisms for authored values. Resolve IDs when the reference or asset revision changes. Runtime numeric writes update only dirty uniforms, never persistence or history. Combine multiple edits before submission. No resource lookup, inheritance walk, map filtering or bind group creation on unchanged frames. Rotation and intensity never regenerate maps.
- Old scenes without these fields open without a migration or save. Null, missing, loading and failed assets use the existing lighting and background paths. Show a diagnostic for missing or failed assets and preserve the reference for repair. Clear stale lighting immediately on reassignment. Publish a replacement revision atomically after validation. Scene and Output use the same lighting. Keep isolated material previews independent.

## GPU and color contract

1. Upload linear radiance to a transient 2D half-float texture. Convert to a world-space cube with +Y up, panorama center at −Z, increasing U toward +X, top at +Y. Apply inverse yaw to world lookup directions. Transform view-space normals and reflections as directions, excluding translation. Check perspective and orthographic cameras, cube edges and poles.
2. **R2.3** precomputes a low-resolution diffuse cube storing irradiance divided by π. Apply base diffuse color, Fresnel energy conservation and material occlusion once. Read occlusion from ordinary PBR albedo alpha or decoded coated base Z using the existing unfiltered payload. Leave direct lighting unchanged. A uniform white environment must remain uniform across faces.
3. **R2.4** filters the radiance cube with GGX for each perceptual roughness level, with the unfiltered source at level zero. Use explicit fractional mip selection and one shared split-sum BRDF lookup indexed by view cosine and roughness. Match the [R1 roughness and Fresnel conventions](../src/Renderer/shaders/functions/pbr.ts). Use the original perceptual roughness before conversion to the GGX distribution. Evaluate the coat separately with its own roughness and coverage, attenuating the underlying layer. Skip coat work at zero coverage. Initially occlusion affects indirect diffuse only. Test chrome, matte dielectric, grazing angles, black radiance and a white furnace for energy gain.
4. Sum direct and indirect contributions in linear sRGB in [deferred combine](../src/Renderer/shaders/deferredCombine.ts) before the existing Display P3 conversion. Preserve values above one through filtering and lighting. The current display function clamps before transfer even with half-float attachments. R2 retains that final limitation. R4 owns exposure, tone mapping and the wider composite transition. Verify HDR with pre-display numeric samples as well as screenshots.
5. **R2.5** samples level zero for the visible background using the same orientation and display conversion. Preserve geometry, transparency ordering, picking, overlays and editor guides. Legacy lit and unlit materials keep their existing equations. With no environment use the original pipeline and allocate no environment textures or extra G-buffer attachments. With one enabled, bind per view and share across materials. The deferred fragment path currently declares four scene textures and six shadow textures. Budget three more for global lighting. Check actual device limits and pipeline layouts before adding probes.

## Ownership and proposed memory limits

Use a device-scoped manager keyed by asset ID, content revision, filter version and resolution. Each active scene or preview acquires a lease. Share in-flight work and immutable resources. On close, reassignment or project switch, release the consumer, cancel unneeded jobs and discard stale completions using a generation check. Retire resources after their last submitted use without waiting on the frame loop. Drop zero-owner environment entries immediately. Keep only the shared BRDF table for the device lifetime after first use. On device loss invalidate all handles and rebuild live requests from source.

| Allocation | Format and size | Logical MiB |
| --- | --- | ---: |
| Source upload, transient | 2048 × 1024 RGBA16F | 16 |
| Radiance and filtered specular, full mip chain | 512² × 6 RGBA16F | 16.00 |
| Diffuse | 32² × 6 RGBA16F | 0.047 |
| Shared BRDF table | 256² RG16F | 0.25 |
| One optional filtered local probe | 256² × 6 RGBA16F with mips | 4.00 |

Count every level as width × height × faces × bytes per texel. These are logical allocations before driver overhead. Start with a 2048 × 1024 import ceiling and one preparation job at a time. Reserve **24 MiB steady and 64 MiB peak** for additional environment GPU data per device, including pending retirement, staging, scratch and probe captures. A single global set plus one probe fits the steady target. Replacing a global while the old one is in flight leaves roughly 15 MiB for scratch after both global sets and the source upload. Use small scratch targets or defer the build. Budget decoded CPU working storage separately at 32 MiB using half-float output and scanline decoding. Release source buffers after upload.

These are initial engineering targets. Share first, then reduce resolution or defer optional probes with a visible diagnostic before exceeding the budget. Never evict a live resource. Test simultaneous consumers, abandoned imports, rapid replacements, repeated switches between distinct projects and loss during preparation. Count peak bytes, owners and destruction. The R1 texture cache retained 206.6 MiB across two projects. Track that separately and investigate its ownership before expanding imports. Avoid putting HDR assets into that unbounded cache.

## Interior reflections

**R2.6** starts with a manually refreshed box probe. Capture six linear faces from one origin without editor overlays, self-sampling or recursive probes. Use box projection inside the influence bounds and fade to the global environment at the boundary. Start with one probe and record capture, filtering and steady costs separately. Mark stale captures on relevant edits. Fall back to global lighting when unavailable and direct lighting when neither source exists.

**R2.7** compares screen-space reflections against that result, including disocclusion, screen edges and off-screen objects. Require a smooth fallback to the probe or global map. Evaluate a planar hall mirror separately with its extra camera cost. Keep both optional pending evidence from the room.

## Overlapping playback baseline

[Recorded trials](../tests/performance/rendering-r2.0.json) on Apple M1, 8 GiB, Metal 3, Chrome 159, 1400 × 1050. The [runner](../tests/performance/run-room-review.mjs) uses a fresh headless browser per trial and a GET-only proxy. Start the local editor API with the [two reference projects](rendering-r1.6.md#r160--independent-working-copy) available. Run on an idle machine.

```sh
npm run --silent bench:room -- --playback --frames 180 --verify 14 252 17 255 > /tmp/room-playback.json
```

Pair A ran Geometry then PBR in camera order 1, 2, 3. Pair B reversed both orders. All four input hashes matched the R1 references. Playback uses the static saved scenes with their Output cameras and no editor UI. For each camera the [probe](../tests/performance/rendering.mjs) follows the renderer's animation callback and timer scheduling, warms up for 30 intervals, then samples 180 more. It checks active playback and one submitted frame per callback. It waits for queue completion only at the end of each view. The older [R1.6.4 benchmark](rendering-r1.6.md#r164--visual-and-performance-review) still measures serialized completion, GPU timestamps, edits, capture hashes and resource counts separately.

Times in milliseconds. Each cell lists views 1, 2, 3 in that order regardless of execution order.

| Pair | Project | Callback interval p95 | CPU submission p95 | Final queue drain |
| --- | --- | --- | --- | --- |
| A | Geometry | 16.7 / 16.7 / 16.7 | 2.7 / 2.4 / 2.8 | 19.0 / 21.0 / 9.8 |
| A | PBR | 16.7 / 16.7 / 16.7 | 3.0 / 2.7 / 2.7 | 19.5 / 24.8 / 21.3 |
| B | Geometry | 16.7 / 16.8 / 16.7 | 3.0 / 2.4 / 2.2 | 19.6 / 30.9 / 16.6 |
| B | PBR | 16.7 / 16.7 / 16.8 | 4.2 / 3.6 / 2.9 | 12.4 / 27.4 / 32.2 |

Each view had a median interval of 16.7 ms. None of the 2,160 intervals exceeded 25 ms. Chrome reported display-link initialization warnings in headless mode. Callback cadence measures scheduling. It cannot establish physical presentation rate, input latency or GPU headroom. The queue still took up to 32.2 ms to drain. Check a visible editor session before drawing conclusions about smoothness.

### Proposed performance checks for R2.8

- Repeat both orders on the same device. Compare environment off and on in the same working copy. Keep R1 controls, camera framing and light settings fixed. Capture all views with the environment disabled and require identical pixels, batches and buffer uploads. Verify the default shader path stays available with no HDR asset loaded.
- For a 60 Hz target investigate repeated GPU frame p95 above 16.67 ms, CPU submission p95 above 5 ms, callback p95 above 17 ms or more than 1% of intervals over 25 ms. Compare queue drain across longer runs to detect growing backlog. These are review thresholds, not test failures. R1's worst GPU p95 was 14.35 ms. Start with a 2 ms allowance for global lighting and remeasure each pass.
- Record decode, upload, first compilation, filtering, capture and refresh individually. Check steady playback for zero environment buffer writes, prefilter passes and asset queries with static settings. Measure rotation and intensity edits separately from asset swaps. Repeat disposal checks with active previews and record peak and retained bytes.
