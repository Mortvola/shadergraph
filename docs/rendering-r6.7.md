# R6.7 — Managing baked lighting

December 21, 2026 · [R6 plan](rendering-r6.md) · [Solver](rendering-r6.5.md) · [Runtime reception](rendering-r6.6.md)

## Using the editor

1. Open a scene at its top level. Mark the lights and opaque meshes that contribute to the bake **Static** on their transforms. Include fixed occluders such as walls. Leave moving props movable. Use PBR materials on receivers.
2. Stop playback and animation preview, finish edits, and click the **Scene Settings** gear in the Scene toolbar. Under **Indirect lighting**, choose **Preview** or **Full** and click **Bake**.
3. Closing Scene Settings leaves the bake running. Reopen it to check progress or use **Cancel bake** to abandon the job. A previously valid bake stays visible during a rebake. **Ready** shows the quality of the installed result.
4. Change a static wall or light. **Stale** means the scene uses live lighting. Undo the change to recover a matching saved result or choose **Rebake**. **Clear bake** removes the saved result and returns to **Missing**. Bake operations do not enter scene history.
5. Close and reopen the scene in the same browser profile. **Loading** covers retrieval and GPU preparation. **Failed** includes a diagnostic. Repair missing inputs, retry or clear the bake.

| Quality | Texels/m | Samples/texel | Samples/probe |
| --- | ---: | ---: | ---: |
| Preview | 16 | 2 | 32 |
| Full | 32 | 12 | 128 |

Both use one bounce, one 1024² page with two reduced levels, and a probe grid covering static mesh bounds plus 0.15 m on each side. The grid targets 0.3 m spacing with 3–16 sites per axis. Meshes whose two largest world bounds span at least 0.5 m² qualify for lightmaps. Small surfaces, unmapped charts and moving receivers use the [R6.6 probe fallback](rendering-r6.6.md). Very large scenes can have coarse probe spacing.

Direct lighting, shadows, environment lighting and reflections stay live. The editor bakes reflected light from active static analytic sources and recognizes constant RGB emission in the material's `emission` field. The [material approximation](rendering-r6.5.md) averages recognized base color maps (`baseColorMap` and `Surface`). It cannot evaluate arbitrary shader graphs. Avoid counting a fixture twice with both emission and an analytic source. The editor does not convert a panorama to a uniform sky.

## Lifetime and persistence

[SceneIndirectRuntime](../src/Scene/SceneIndirectRuntime.ts) owns one job per displayed scene. The renderer prepares GPU resources before the storage transaction. Dependency changes abort pending work. Publication checks scene ownership, generation, device, placement transforms and current inputs before replacing the binding. The previous complete record survives cancellation before commit or a failed transaction.

[IndirectStorage](../src/Scene/IndirectStorage.ts) stores one versioned record per project and scene in IndexedDB on the editor origin. It includes a content revision of the resolved inputs, placement and asset identities, quality, grid, skipped charts, atlas levels, probe coefficients, valid sites, visibility masks and a checksum. Loading verifies the record and reconstructs chart bindings from current geometry without tracing rays. Incompatible or damaged data cannot bind. Deleting a scene through the editor also retires its local data after server acceptance. Duplicates have separate scene keys.

**Storage is browser-local.** The server scene and materials contain no bake payload. Other devices, origins or profiles need their own bake. Site-data clearing or browser eviction can remove it. Simultaneous tabs do not synchronize installed results. Project-wide backup and sharing would require a server asset store.

[Dependency tracking](../src/Scene/IndirectInputs.ts) starts only for a saved result or explicit bake. It observes resolved placement and prefab identity, ancestry, visibility, mobility, shape, material and texture inputs, static lights and environment settings. The content revision permits undo to return to an earlier result. Since bounce paths can connect distant objects, any relevant authored change invalidates the whole result. Camera grading, shadow casting flags and unrelated movable transforms do not affect it.

At runtime, motion, activation and material changes notify only watched inputs. The renderer checks the resulting validity flag and live static lights and environment without walking the hierarchy, hashing or reading storage each frame. Temporary overrides suspend reception without modifying the saved result. Resetting the runtime can resume reception. Device and canvas replacement can require re-upload.

## Verification

- `npm run test:indirect` runs the [management checks](../tests/rendering/indirect-management.mjs) in an isolated browser. They cover the panel, cancellation, rebake, stale publication, runtime reset, prefab placements, an ancestor edit and undo, duplication, removal, reopening, format and checksum failures, and clearing. The history test uses a local echo for the component save endpoint.
- `npm run test:scene-history` exercises scene persistence and undo against a disposable server and database.
- With the Music Room available on port 3000, run `node tests/performance/run-indirect-runtime.mjs /tmp/lighting.json --management` using a new filename. The browser uses a read-only API proxy and a temporary profile. It marks fixed geometry and the calibrated fixture static in memory. It compares the baked view with the reopened view and compares the cleared view with the live control.

The [Music Room run](../tests/performance/rendering-r6.7.json) took 4.40 s for Preview and 340 ms to reopen and restore on the same loaded scene. Both image comparisons matched. The stationary frame used 259 draws, 755 buffer writes totaling 198,964 bytes and no texture writes. These are lifecycle checks. R6.8 still needs the full three-view review, playback timings and inspection of light leakage.
