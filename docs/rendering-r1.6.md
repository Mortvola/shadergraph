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
