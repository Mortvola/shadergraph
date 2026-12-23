# R9.3 — Transform updates and scene traversal

December 22, 2026 · [R9 plan](rendering-r9.md) · [Measurements](../tests/performance/rendering-r9.3.json) · [Browser study](../tests/performance/transform-study.mjs)

**One leaf edit now visits 3 of 515 nodes in the wide fixture and 259 of 771 in the deep fixture.** In both cases the renderer recomputes one world matrix, its inverse and one requested world bound. Moving the common parent still invalidates its entire subtree.

## Implementation

- [RenderNode](../src/Renderer/Drawables/SceneNodes/RenderNode.ts) records which child branches need work when a clean branch becomes dirty. It keeps the existing immediate descendant invalidation so world-space reads before a frame remain valid. Parent changes supersede pending child work. Structural changes discard stale queue references and allow a full walk. Presentation still owns manual particle transforms.
- [SceneGraph](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) keeps breadth-first instance order. A disabled node stops traversal, so children only need a local enabled check. The collection queue releases references on success and failure. Attaching and removing a subtree advance an index through one queue instead of copying its remaining elements at each step.
- Picking checks ancestor activation once at entry. [Mesh](../src/Renderer/Drawables/Mesh.ts) tests the local ray against the existing geometry bounds before visiting triangles. The slab test handles parallel directions and pads bounds for float32 rounding. Surviving candidates still use the original triangle test, index range and nearest-hit ordering.

All decisions use live nodes, packed transforms and resident geometry. No new authoring reads, property notifications, inheritance checks, static flags or asset lookups occur during traversal.

## Work counts

Both fixtures use 512 cube bindings. The wide group holds the cubes and an empty reparenting destination. The deep version places two cubes at each of 256 nested levels. Each graph also includes its root. The edit sweep starts at the last leaf. Visits count calls to the transform update routine, including clean early exits. Matrix counts include lazy evaluations. Bound counts measure requested caches refreshed after the change.

| Change | Wide visits before → after | Deep visits before → after | World matrices after, wide / deep | Bounds refreshed |
| --- | ---: | ---: | ---: | ---: |
| Idle | 1 → 1 | 1 → 1 | 0 / 0 | 0 |
| One leaf | 515 → 3 | 771 → 259 | 1 / 1 | 1 |
| Eight leaves | 515 → 10 | 771 → 266 | 8 / 8 | 8 |
| 64 leaves | 515 → 66 | 771 → 322 | 64 / 64 | 64 |
| 512 leaves | 515 → 514 | 771 → 770 | 512 / 512 | 512 |
| Parent motion | 515 → 515 | 771 → 771 | 514 / 770 | 512 |
| 100 writes to one leaf | 515 → 3 | 771 → 259 | 1 / 1 | 1 |
| Runtime write masked by animation | 1 → 1 | 1 → 1 | 0 / 0 | 0 |

Each ordinary sparse update visits the union of changed paths. Depth still matters. Dense changes still require per-placement work. The renderer continues collecting every enabled placement for submission, including on idle frames. This milestone adds no camera frustum culling.

## CPU and allocation measurements

The [runner](../tests/performance/run-transform-study.mjs) substitutes the three original renderer modules from `e9c34324` for the reference build. Each build ran in its own headless Chrome 159.0.8154.113 profile on metal-3. The table shows median microseconds per operation over seven timed blocks after one warmup block. Timing excludes the reference checks, counters, heap profiler and GPU submission. Visibility includes actual instance packing into a recording pass. Bounds reads cover all 512 warm caches. Picking measures one ray through a cube.

| Operation | Wide before | Wide after | Deep before | Deep after |
| --- | ---: | ---: | ---: | ---: |
| Edit one leaf and update | 3.2 | 0.2 | 10.4 | 7.6 |
| Edit 64 leaves and update | 11 | 8 | 19 | 16 |
| Edit all leaves and update | 67 | 66 | 80 | 75 |
| Move parent and update | 61 | 63 | 104 | 94 |
| Read cached bounds | 8.0 | 8.2 | 8.6 | 7.8 |
| Collect visible instances | 61 | 51 | 1063 | 56 |
| Pick | 925 | 75 | 1925 | 75 |

A separate Chrome heap sampling pass used a 1,024-byte interval and included collected objects. Samples include harness work and can miss small allocations. Twenty picks sampled about 75.7 MB before and 4.2 MB after in the wide scene, and 75.6 MB before and 4.6 MB after in the deep scene. Avoiding triangle scratch vectors on obvious misses was the largest observed reduction. The final deep single-leaf loop sampled 12,384 bytes over 500 edits. An earlier queue prototype truncated arrays between updates and sampled about 9.8 MB in that loop. The retained slot arrays now clear references individually and retain capacity up to the observed high-water mark.

These are single-order CPU diagnostics. Small timing differences are unresolved. Use the [R9.0 paired protocol](rendering-r9.0.md) for frame-time claims. Recursive invalidation and picking remain subject to the JavaScript stack limit. Depths beyond this fixture were not characterized.

## Validation and reproduction

Each layout checks 26 transitions against full composition from local channels. The study inspects dirty state before getters can repair stale nodes, checks inverse validity and active state, projects eight corners for bounds and compares packed placement membership with the expected visible set. Reference picks bypass the new box rejection and test triangles directly. Another 2,078 local rays per layout cover parallel, inside, grazing, reverse and seeded oblique cases. The transition list includes masked animation samples, runtime edits, lazy reads, negative and singular scales, post-transforms, hidden descendants, reparenting, partial flushes, removal and restoration. A failed collection must release queued references.

Run these commands from the repository root using Node 24. The offline suite includes 4,000 seeded hierarchy operations. The browser study requires Chrome with WebGPU, the R9.2 commit in local history and an unused report path. It needs no project database.

```sh
npm run test:transforms
npm run bench:transforms -- /tmp/transforms.json
npm run test:rendering
```

The [R9.2 audit](rendering-r9.2.md#reproduction) also reproduced the room and stress arena upload rows and the stress arena capture on the local projects. The live [Calibrated Night review](rendering-r8.6.md) matched all three direct Output PNG hashes.
