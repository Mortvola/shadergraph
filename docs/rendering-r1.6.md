# R1.6 — Music Room conversion

December 18, 2026 · [Rendering plan](rendering-system.md) · [Clear coat measurements](rendering-r1.5.md#r155--regression-and-performance)

## R1.6.0 — Independent working copy

| Purpose | Project and scene name | Local project | Local scene |
| --- | --- | ---: | ---: |
| Preserve as control | The Music Room — Geometry Study | 14 | 252 |
| Edit from R1.6.1 onward | The Music Room — PBR Study | 17 | 255 |

Open the PBR Study project and its scene in the local editor. Select Output to see **Reference Photo**, the saved default camera. At this checkpoint both projects should look identical. The project data and texture files live in the local editor installation. The repository contains the measurements, references and verification code.

### Isolation and content

The copy was created in a new database transaction with fresh folder entries, scene, node, scene object, component, shader, material and texture records. Each texture has a distinct new filename. All 101 PNGs were compared byte for byte during copying. The shader default references English walnut, accounting for the extra texture beyond the 100 assigned by materials.

The [read-only audit](../tests/performance/room-copy.mjs) walks both project folders and hashes even the textures the renderer skips. It resolves references against each project's own IDs, then compares asset paths, shader data, material properties, texture hashes and orientation, ordered child links, object names, component values, shadow slots and the default camera. The original and copy have disjoint asset, folder, node and object IDs. Their raw API digests differ because serialized IDs differ.

Each scene has 1,244 nodes and 2,425 components, including 846 Mesh, 313 Cube, 19 Light, three Camera and 1,244 Transform components. The 100 materials still use **Lit • Interior surfaces**. Preserve the saved evening lighting and existing baked texture detail for the initial comparisons.

### Output baseline

The reopened copy matched all three existing WebPs byte for byte at 1400 × 1050 with a vertical field of view of 52.7855°. The links below point to the shared reference captures.

| Output camera | Compare |
| --- | --- |
| [Reference Photo](rendering-comparisons/room-1.webp) | Coffee table, piano and sofa |
| [Reference Photo 2](rendering-comparisons/room-2.webp) | Drawer side, California map and music stand |
| [Reference Photo 3](rendering-comparisons/room-3.webp) | Window, bench and entrance |

The [41-frame run](../tests/performance/rendering-r1.6.0.json) used renderer revision `db15d7de`, Chrome 159 and Apple M1 Metal 3. The default view retained 1,159 placements, 230 batches, 1,192,120 geometry bytes, 102,681,840 sampled texture bytes and 191,604 bytes of warm buffer writes. Median / p95 times were 1.6 / 2.8 ms for CPU submission, 9.4 / 11.6 ms through queue completion and 6.554 / 11.469 ms for the GPU frame. Repeat comparisons on the same machine before attributing timing differences to a material.

### Reproduce before conversion

With the local editor server running, use the commands below from the repository root. Substitute local project and scene IDs if needed. The benchmark reads through a GET-only proxy. The audit expects the Geometry Study structure and requires matching materials. Once conversion starts, use these results as the historical baseline and expect intentional differences in the working copy.

```sh
node tests/performance/run-rendering.mjs --verify --frames 3 14 252
node tests/performance/run-rendering.mjs --frames 41 17 255 > /tmp/music-room-copy.json
node tests/performance/room-copy.mjs 14 17 /tmp/music-room-copy.json
```

The final command checks the live projects and compares the supplied copy benchmark with the R1.4 reference. Omit its JSON argument for the live data audit alone on another browser or GPU. Exact encoded images can vary across platforms.

## R1.6.1 — Piano and table

Open **The Music Room — PBR Study** and select Output. The shader and materials are in **Room finishes → PBR wood**. The [selection and finish settings](../tests/performance/room-wood.mjs) cover 42 upright piano parts and 103 coffee table parts. The piano bench, metronome, keys, sheet music, brass, side tables and decorations retain their original materials.

| Camera | R1.6.0 | R1.6.1 | Inspect |
| --- | --- | --- | --- |
| Reference Photo | [Original](rendering-comparisons/room-1.webp) | [Converted](rendering-comparisons/wood-room-1.webp) | Piano case, lettering, table inlay and front lip |
| Reference Photo 2 | [Original](rendering-comparisons/room-2.webp) | [Converted](rendering-comparisons/wood-room-2.webp) | Drawer veneers, moulding and carved knees |
| Reference Photo 3 | [Original](rendering-comparisons/room-3.webp) | [Converted](rendering-comparisons/wood-room-3.webp) | Light across the tabletop and piano cheek |

### Material decisions

Applying the original textures directly to Standard PBR made the wood much darker than the photographs. The legacy lighting adds a constant ambient term and samples the images differently. **PBR • Finished wood** samples Veneer as sRGB and scales its linear RGB by Gain before PBR shading. Gain is calibrated for this room. Bright texels can reach the albedo clamp. Revisit the gains when adding indirect light.

Nine lacquer and nine varnish materials share the graph. BaseRoughness shapes the underlying wood highlight. ClearCoat and CoatRoughness control the finish. Carvings have a softer coat than polished edging. The existing maps preserve the piano nameboard, marquetry, grain and baked shadows. They also retain some fixed highlights. The coat responds to direct lights and does not reflect nearby objects or windows.

The original 100 materials remain available for comparison and rollback. Eight no longer have placements. Ten remain in use alongside their new wood variants. No texture files were added or changed. The saved project lives in the local editor database.

### Verification and cost

The reopened project matched all three tuned preview WebPs byte for byte. The [live audit](../tests/performance/room-copy.mjs) reconstructs the expected changes from the independent control and compares the entire normalized project. All 101 texture hashes, object relationships, cameras and transforms matched. The [browser test](../tests/performance/rendering.mjs) found one shared wood pipeline. Setting the 18 coverage values to zero in memory changed 215,526, 180,671 and 206,855 pixels respectively. Restoring coverage restored every raw pixel in each view. These checks run after the timed frames.

[Two pairs of 41-frame runs](../tests/performance/rendering-r1.6.1.json) on Apple M1 Metal 3, Chrome 159 at 1400 × 1050. Each cell gives median / p95 milliseconds for the default view. The first pair ran converted then original. The repeat reversed the order. The JSON includes the per-camera coverage counts from the repeat, also confirmed in a short run.

| Run | CPU submission | Through queue completion | GPU frame | GPU deferred lighting |
| --- | ---: | ---: | ---: | ---: |
| Converted | 2.5 / 3.3 | 13.3 / 16.9 | 6.488 / 15.794 | 5.243 / 11.993 |
| Original | 2.1 / 4.0 | 10.8 / 16.2 | 6.685 / 10.617 | 5.243 / 8.520 |
| Original repeat | 1.8 / 2.7 | 9.9 / 13.8 | 5.898 / 11.010 | 4.784 / 8.585 |
| Converted repeat | 1.9 / 2.7 | 10.2 / 14.6 | 6.554 / 11.862 | 5.243 / 9.437 |

The GPU median difference changed sign. Frame and lighting p95 rose in both pairs, with a smaller gap on the repeat. Use longer runs before attributing the difference to any single pass. Recheck after R1.6.2.

| Resource | Original | Converted |
| --- | ---: | ---: |
| Assigned materials | 100 | 110 |
| Mesh batches | 230 | 240 |
| Allocated instance bytes | 36,800,000 | 38,400,000 |
| Sampled texture bytes | 102,681,840 | 111,332,592 |
| Warm buffer writes | 692 | 722 |
| Warm bytes written | 191,604 | 191,604 |

Ten maps now serve both legacy and explicit sRGB sampling, which use separate GPU allocations. Geometry remained at 1,192,120 bytes across 1,159 placements. Avoid merging unrelated materials to save draws. Review the extra texture allocations as more surfaces move to PBR.

### Repeat the wood checks on an R1.6.1 snapshot

For the current PBR Study project use the R1.6.2 commands below. These earlier commands require the wood-only snapshot. The original room uses the existing reference. The converted room uses the R1.6.1 reference. Both commands read through a GET-only proxy. For a live data check independent of the recorded browser, run the last command without the JSON argument.

```sh
node tests/performance/run-rendering.mjs --verify 14 252
node tests/performance/run-rendering.mjs --wood --verify 17 255 > /tmp/music-room-wood.json
node tests/performance/room-copy.mjs --wood 14 17 /tmp/music-room-wood.json
```

## R1.6.2 — Representative surfaces

Open **The Music Room — PBR Study** and look under **Room finishes → PBR surfaces**. Fourteen materials use one **PBR • Interior finishes** graph and one shared render pipeline. The graph samples the original Surface texture as sRGB, applies Gain to linear RGB and exposes Metallic and Roughness. The [assignment rules and values](../tests/performance/room-surfaces.mjs) select parts within furniture groups so other uses of the same original assets remain intact.

| Category | Materials | Placements | Saved selection |
| --- | ---: | ---: | --- |
| Metal | 3 | 33 | Piano hinges, pins and pedals, drawer pulls and smoked chrome stool parts |
| Fabric | 6 | 27 | Sofa cushions, instrument case shell, canvas, pockets and welting |
| Paint | 2 | 18 | Black finish on the music stand and five wall picture frames |
| Floor | 3 | 3 | Main carpet, carpet extension and striped entry mat |

Each category was previewed separately before tuning the combined room. PBR shading made the walls and cream moulding gray under the current direct lights. Those trials were discarded. The saved paint examples use darker finishes. The first carpet trial clipped the lighter fibers and reduced contrast. Lowering the gain restored the weave. The carpet still contains baked shadows, and reflective metals have no environment reflections.

### Matched Output views

| Camera | R1.6.1 | R1.6.2 | Inspect |
| --- | --- | --- | --- |
| Reference Photo | [Before](rendering-comparisons/wood-room-1.webp) | [After](rendering-comparisons/surfaces-room-1.webp) | Carpet around the bench, cushion folds and picture frames |
| Reference Photo 2 | [Before](rendering-comparisons/wood-room-2.webp) | [After](rendering-comparisons/surfaces-room-2.webp) | Drawer pulls, stool tubing, music stand and instrument case |
| Reference Photo 3 | [Before](rendering-comparisons/wood-room-3.webp) | [After](rendering-comparisons/surfaces-room-3.webp) | Both cushions, carpet extension and entry mat |

All three reopened WebPs matched the combined preview exactly. The audit checked all 1,244 nodes, 2,425 components and 101 texture hashes against the independent Geometry Study control with the expected wood and surface changes applied in memory. It also checked the graph and saved material properties. The scene uses 116 of 132 material assets. The original materials remain available for rollback.

After timing, the test temporarily set Metallic to zero on the three metal finishes and separately set Roughness to 0.15 on all fourteen finishes. It restored the raw image exactly after each change. The three cameras showed 5, 1,358 and 0 changed pixels respectively for Metallic. Use the second view to inspect metal. Roughness changed 407,433, 362,480 and 326,504 pixels. The wood coat checks reproduced their R1.6.1 counts.

### Cost and reproduction

[Recorded measurements](../tests/performance/rendering-r1.6.2.json) on Apple M1 Metal 3, Chrome 159, 1400 × 1050, default camera. Times are median / p95 milliseconds. The 41-frame pair used the live project before and after conversion. The 81-frame repeat reversed the order and replayed the saved pre-conversion tree through the read-only proxy. The replay matched the R1.6.1 API digest and captures.

| Run | GPU frame | Deferred lighting | CPU submission |
| --- | ---: | ---: | ---: |
| R1.6.1, 41 | 6.029 / 11.338 | 4.850 / 8.978 | 2.0 / 2.7 |
| R1.6.2, 41 | 6.095 / 11.862 | 4.719 / 10.420 | 2.1 / 2.7 |
| R1.6.2, 81 | 6.685 / 14.156 | 5.505 / 12.517 | 1.9 / 2.7 |
| R1.6.1 replay, 81 | 5.898 / 11.993 | 4.850 / 10.945 | 3.3 / 4.5 |

Frame and lighting p95 increased in both pairs. The magnitude varied. Check again in R1.6.4 before converting more surfaces. Batches rose from 240 to 244 and instance allocation increased by 640,000 bytes. Six additional maps now have both legacy and explicit sRGB uploads, adding 2,621,440 sampled texture bytes. Warm writes rose from 722 to 734 with the same total of 191,604 bytes per frame. Geometry remained at 1,192,120 bytes for 1,159 placements.

Run these commands with the local editor server available. The exact image and input digest checks assume the recorded browser, adapter and local IDs. For the live project audit alone omit the JSON argument on the second command.

```sh
node tests/performance/run-rendering.mjs --surfaces --verify 17 255 > /tmp/music-room-surfaces.json
node tests/performance/room-copy.mjs --surfaces 14 17 /tmp/music-room-surfaces.json
```

## R1.6.3 — Editor and runtime regression

The [scene history suite](../tests/scene-history/scene-history.test.cjs) exercises **PBR • Finished wood** and **PBR • Interior finishes** on both Mesh and Cube. Each of the four cases creates a project, shader, two materials, a clip and two instances of a prefab in disposable PostgreSQL. The fixture uses the same graph builders as the room audit. Texture IDs exercise persistence here. The browser check uses the actual images.

- Save edited material parameters through the material manager. Reopen with an empty cache and verify the graph, texture reference, scalar values and untouched original.
- Override one placement's material assignment. Check Revert, Apply to the prefab, undo and redo against both live and reloaded placements. The prefab override applies to the material selection. Scalar edits on a material asset are shared by its users.
- Reload a clip with one linear track per numeric field. Sample both placements at 0, 1 and 1.5 seconds. The wood tracks cover Gain, BaseRoughness, ClearCoat and CoatRoughness. The other graph covers Gain, Metallic and Roughness.
- Write through the public runtime parameter handles while a redo is pending. Check sibling isolation, restoration of each placement's authored values on stop, zero scene or material saves, unchanged history and a successful subsequent redo.

The [WebGPU probe](../tests/performance/room-runtime.mjs) runs after timing and capture in the isolated browser. It selects a Cube with a shared wood finish and a Mesh with a shared interior finish. For each placement it changes all scalar fields together, checks the values submitted to the private uniform buffer and repeats the same writes. Each changed set requires one upload. Repeated values require none. The sibling keeps the shared binding, subsequent edits reuse the private binding and the pipeline stays shared. Reset must restore the original batch count, material sharing and final view pixels.

### Reproduction

Run the history suite with the sibling game server repository available. The last two checks require the local R1.6.2 projects and editor server. The browser uses a GET-only proxy and the audit issues only reads. Three frames suffice for regression verification. Use longer runs for the R1.6.4 timing review.

```sh
npm run test:scene-history
node tests/performance/run-rendering.mjs --surfaces --frames 3 --verify 17 255 > /tmp/music-room-runtime.json
node tests/performance/room-copy.mjs --surfaces 14 17 /tmp/music-room-runtime.json
```

All 187 history tests passed on December 18, 2026. The WebGPU probe passed on the reference M1, all three captures matched R1.6.2 and the project audit confirmed the saved scene and assets were unchanged. No renderer or persistence changes were needed.
