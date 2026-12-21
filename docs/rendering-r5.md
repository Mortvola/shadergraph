# R5 — Advanced geometry

**R5.7 complete · December 21, 2026** · [Rendering roadmap](rendering-system.md#r5--advanced-geometry) · [Mesh and Geometry](mesh-and-geometry.md) · [Camera controls](rendering-r4.md#r46--room-review)

**Goal.** Give the coffee table its photographed scalloped silhouette and a continuous moulded edge. An artist should be able to change the outline without repositioning each corner, veneer and lip. Keep the measured dimensions, editable materials, scene references, picking, shadows and geometry sharing intact.

R5.0 records the original assembly. R5.2 and R5.3 add Extrusion and Sweep as Mesh shapes. The room and baseline remain unchanged.

## Delivery plan

| Status | Milestone | Deliverable and evidence |
| --- | --- | --- |
| [x] | R5.0 · Architecture and baseline | Define ownership, coordinates, validation and budgets. Measure the original assembly against all three R4.6 Manual views. |
| [x] | R5.1 · Editable outlines | Implement a closed planar outline, deterministic sampling and a reusable 2D editor. Test straight, curved, concave and invalid paths. |
| [x] | [R5.2 · Extrusion](#r52--extrusion) | Turn an outline into a Mesh with caps, side walls and optional bevels. Verify the scallop silhouette, material mapping, saves and prefab edits. |
| [x] | [R5.3 · Profile sweeps](#r53--profile-sweeps) | Sweep a cross-section around the same perimeter. Test corner joins, closure, moulding and the trim repeat. Compare a textured braid with geometric strands before adding strand geometry. |
| [x] | [R5.4 · UVs and finishes](#r54--uvs-and-finishes) | Control grain direction, scale, offset and seams. Verify checker orientation, tangent-space normal maps, inlay alignment and separate wood finishes. Compare displacement with a normal map on the same carving. |
| [x] | [R5.5 · Shaping](#r55--shaping) | Compare loft, taper, bend and twist on a cabriole leg. Choose the smallest editable representation that preserves the knee, foot contact, normals and shared copies. |
| [x] | [R5.6 · Organic surfaces](#r56--organic-surfaces) | Compare subdivision, deformation and imported meshes for the cushion, instrument case and foliage. Record silhouette quality, authoring cost, dependencies, memory, picking and shadow support before selecting a workflow. |
| [x] | [R5.7 · Room review](#r57--room-review) | Rebuild the table in a separate study, reopen it and repeat the measurements below. Record remaining differences and which techniques earned their cost. |

R5.1–R5.4 form the tabletop sequence. Validate each against a small fixture before using the room. R5.5 and R5.6 are separate decisions. Neither is a prerequisite for evaluating a replacement top.

## R5.0 baseline

### Reference scene

Use Lighting Calibration, project 21, scene 260. The [read-only fixture](../tests/performance/table-baseline.mjs) selects the three Reference Photo cameras in an isolated browser. It uses 1400 × 1050 Output, the 1,800 lm physical fixture at 3000 K, no window or hall light, no local probe, Linear HDR, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder. All three WebP hashes matched R4.6. Use IMG_6756 for the piano view, IMG_6757 for the map view and IMG_6763 for the entrance view.

The furniture extends from −0.3556 to +0.3556 m on local X and −0.635 to +0.635 m on local Z. All four feet reach Y = 0 and the marquetry reaches Y = 0.4572 m. This is **50 × 28 × 18 inches**. The tabletop including its bead starts at Y = 0.41648 m. The 40.72 mm assembly depth comes from the current model. The physical board thickness remains unknown. The book and music raise the subtree to 0.54644 m. Exclude those 13 placements when measuring furniture.

### Geometry and submission cost

| Scope | Placements | Surfaces | Batches | Placed triangles | Unique triangles | Base GPU bytes | Draws removed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Full room | 1,205 | 95 | 251 | 177,560 | 33,920 | 1,354,440 | — |
| Coffee table with props | 122 | 13 | 25 | 35,176 | 6,728 | 241,528 | 21 |
| Furniture alone | 109 | 13 | 18 | 35,020 | 6,728 | 241,528 | 18 |
| Top and edge | 16 | 3 | 5 | 3,552 | 1,096 | 45,456 | 3 |

- Placements count Mesh and Cube instances. Placed triangles sum each placement's index count divided by three. Unique triangles and bytes count each geometry resource once within that row. Bytes include position, normal, UV and index buffers. Tangents, instances, textures and render targets are excluded. These scopes overlap.
- Each restored frame used 253 draws, 251 indexed, and 755 buffer writes totaling 198,964 bytes. In each view the fixture hid one group at a time, let shadow updates settle, counted another frame and restored the original image. Removing the top left 250 draws. Its five batches include shared work, so replacing 16 placements with one Mesh cannot be assumed to save 15 draws.
- The top uses four boxes and twelve cylinders. The eight part names cover the inlaid top, bullnose, bead, marquetry, four corner lips, four corner veneers, two end lips and two side lips. Use these parts to track editing effort. No operator time was recorded in R5.0.
- Use the [R4.6 timing runs](rendering-r4.md#playback-results) as historical context. The isolated Manual moving-table test took 17.37 ms GPU p95 and 3.7 ms host p95 with five changing shadow layers and 1,166 draws. The GPU result already exceeds 16.67 ms. Repeat the original and candidate together before attributing a timing difference to R5.

### Reproduction

Run the first command alone to check the [archive](../tests/performance/rendering-r5.0.json) offline. With the original projects available on the local API at port 3000, run the following two commands to capture and compare a fresh baseline.

```sh
node tests/performance/table-baseline-results.mjs
node tests/performance/run-table-baseline.mjs /tmp/r50.json
node tests/performance/table-baseline-results.mjs /tmp/r50.json
```

The [runner](../tests/performance/run-table-baseline.mjs) uses the GET-only editor proxy. Exact hashes protect the original scene on the reference setup. A different browser or GPU can require a separate visual comparison. Keep the baseline immutable. For R5.7, use a separate candidate fixture with the revised part list and placement count. Compare unchanged regions, dimensions and cost while allowing the intended silhouette to change.

## Geometry contracts

### Ownership and persistence

- Extend the existing Mesh component with proposed `extrusion` and `sweep` variants in [ShapeDefinitions](../src/Renderer/Drawables/Shapes/ShapeDefinitions.ts). Use [ShapeRegistry](../src/Renderer/Drawables/Shapes/ShapeRegistry.ts) for resolution and building. Preserve existing shape defaults, legacy Cube data, scene identities and the single material and shadow settings on each Mesh.
- Begin with inline outline data following the [Lathe profile precedent](../src/Properties/Mesh.ts). An outline is one immutable, deeply copied property for inheritance, overrides, apply/revert and undo. Keep scalar dimensions and tessellation settings independently editable. Store authored knots and handles only. Keep selection, viewport zoom, sampled points, triangles, bounds and GPU resources out of project data.
- Share the path specification and sampling code across extrusion and sweep. Equal inputs share geometry through the existing cache. Independent inline copies do not propagate edits. Before authoring a separate rim, test whether one cross-section on the extruded body can form it. If multiple finishes require coordinated objects, evaluate shared path ownership against a single Mesh with surface ranges in R5.3. Require one contour edit to update the continuous edge before claiming the workflow complete.
- Register each persisted variant in the editor schema and companion server's `app/services/MeshShapes.ts` and `Meshes.ts` together. Validate sparse overrides against the effective inherited shape. Reject unknown fields, invalid coordinates, incompatible variants and excessive counts before allocating geometry. Test old projects, nested prefabs and invalid requests with the same fixtures on both sides. No migration or automatic resave of existing scenes.

### Coordinates, sampling and topology

1. Define the first footprint as a simple closed loop in local XZ, extruded along +Y. One unit is one metre. Use a stable local origin at the base plane and keep the origin fixed on edits. Preserve Transform scale separately. Express outline coordinates relative to a width and depth reference rectangle so resizing can preserve a bevel radius specified in metres. Evaluate actual curve bounds, including extrema between anchors, when checking finished dimensions.
2. Start with ordered knots, straight edges and optional cubic Bézier segments. Use outgoing and incoming offsets relative to the respective anchors. Close the final segment implicitly. Preserve the authored first knot as the side UV seam. Accept either winding, orient emitted faces outward and keep authored order stable. Defer holes, multiple loops and arbitrary 3D rails.
3. Subdivide deterministically in local metres after applying dimensions. Bound work by knot count, recursion depth, emitted segments and final vertex and index counts. Check finite float32 output, collapsed edges, crossings, tangencies between nonadjacent edges, overlaps and zero area. Report the offending segment or limit. Validate the actual polyline used to build the mesh. Include the closing edge. Do not silently substitute a convex hull or fill a self-intersection.
4. Triangulate concave caps with consistent winding. Check cap area against the sampled polygon and ensure boundary edges agree with the side strip. Build bevels inward from the intended outer perimeter. Detect offset collisions at tight concavities. Reject invalid combinations with an actionable message and retain the last valid preview.
5. For a planar sweep, use the tangent, horizontal outward normal and +Y to place the cross-section. Define corner joins and miter limits, handle the seam explicitly and test for flipped faces and self-intersections. A closed perimeter must join in position and shading except at intentional creases. Map cap UVs in planar coordinates and side UVs by accumulated physical distance along the contour and section. Duplicate vertices at UV seams and hard edges.
6. Emit indexed triangle lists through [GeometryBuilder](../src/Renderer/Drawables/Geometry.ts). Enforce its limits of 4,194,304 vertices and 12,582,912 indices before allocation, including seam duplication. Cover the 16-bit to 32-bit index transition. Verify finite normalized normals, outward winding, bounds, mirrored transforms, picking through cutaways and tangent generation on normal-mapped surfaces.

### Editing and runtime cost

Follow the [Lathe editor](../src/Inspector/LatheProfileEditor.ts) for draft validation and gesture handling. Support numerical coordinates as well as dragging. A valid drag previews without a database write and commits once. Cancel, invalid input or a stale selection must leave the prior mesh and history intact. Keep label overrides, keyboard focus and undo consistent with the other Mesh fields.

Resolve and freeze inputs when the effective definition changes. Supply an explicit identity for structured data. Include all geometry-affecting values, seam choices and active sampling settings. Exclude editor state, materials, transforms and inactive values. Keep lookup through [GeometryManager](../src/Renderer/GeometryManager.ts), replacement through [MeshBinding](../src/Renderer/MeshBinding.ts) and batching through [MeshBatchPool](../src/Renderer/MeshBatchPool.ts). Publish a complete replacement together so rendering, bounds, shadows and picking agree. Discard stale builds and release superseded resources on cancellation, scene closure or device loss.

### Acceptance and performance gates

- **Unchanged scenes.** Follow the [M5 budgets](mesh-and-geometry.md#m50--performance-baseline-and-budgets). Require zero path sampling, triangulation, geometry cache lookups, geometry allocations or geometry uploads during steady rendering and navigation. Keep four base GPU buffers per unique surface and optional tangent data lazy. No per-frame inheritance, change notifications or database work for static geometry.
- **Sharing and editing.** Test 100 inherited copies. Change one outline, return to its original state, undo, redo and cancel. Verify unaffected placements retain their shared surface, the edited placement rejoins it and discarded previews release their leases. Record rebuilds, publication latency, bytes uploaded and peak live resources. Compare three like-for-like runs and investigate median or p95 regressions above the M5 25% threshold.
- **Table.** Preserve the measured exterior to within 1 mm per axis and all four foot contacts to within 1 mm. This proposed modelling tolerance allows sampling error. Aim to reduce the 16 top placements while keeping the room at or below 253 steady draws. Report any increase over the original 3,552 placed top triangles, 45,456 base bytes or three marginal draws alongside the visual improvement. Compare the moving table with full shadow redraws and report GPU, host, cadence and queue drain separately.
- **Editing effort.** On disposable copies of each version, widen the top from 28 to 30 inches while preserving the edge section, then adjust one scallop and restore the original. Count distinct objects touched, committed operations, manual realignments and elapsed editing time. Record unsupported tasks explicitly. Check the edge after undo, redo, save and reload. Keep the measured 28-inch version for final image comparisons.

## R5.1 — Editable outlines

- [x] **R5.1.0** Defined the outline contract, units, handle convention, limits and fixtures below.
- [x] **R5.1.1** [Validated and sampled outlines](#r511--validation-and-deterministic-sampling) in local metres without a GPU.
- [x] **R5.1.2** Built and tested the [reusable outline editor](#r512--outline-editor) in isolation.
- [x] **R5.1.3** Verified editing and sampling together on the [table fixture](#r513--table-fixture).

### R5.1.0 — Outline contract

**December 21, 2026.** [OutlineDefinition](../src/Renderer/Drawables/Shapes/OutlineDefinition.ts) defines a renderer-independent closed loop. The authored `outline` field is an ordered array of knots. Width, depth and tolerance remain separate scalar fields. Extrusion uses this contract in the Mesh registry, Inspector and storage.

- **Coordinates.** Each anchor has finite `x` and `z` values. Multiply X by width and Z by depth to obtain local metres. The unit reference rectangle spans −0.5 to +0.5 on both axes. The reference rectangle sets scale. Curves can extend outside it. Resizing keeps the origin and knot order fixed.
- **Edges.** Edge i starts at knot i and ends at the next knot, wrapping back to knot zero. Omit both handles for a line. For a cubic, supply `outgoing` on the start and `incoming` on the end. Both are relative XZ vectors in the same units as the anchors. Add each offset to its own anchor before scaling. A zero offset places a control at the anchor. An unpaired handle is invalid. The incoming and outgoing directions at a knot are independent.
- **Ownership.** Decode a fresh frozen snapshot of every knot and handle. Preserve authored precision through JSON round trips. Keep knot zero as the side UV seam for either winding. Do not repeat it at the end. Public edge indices start at zero and diagnostic labels start at one.

| Parameter | Default | Limit |
| --- | --- | --- |
| Width and depth | 1 m each | Positive and finite after float32 conversion |
| Maximum chord error | 0.25 mm | Positive and finite after float32 conversion. The default leaves room within the 1 mm table tolerance. |
| Knots | Four rectangle corners | 3–256 per loop |
| Subdivision depth | Adaptive | At most 12 binary splits along a branch |
| Sampled segments | Adaptive | At most 4,096 across the loop, including closure |

The decoder checks structure, handle pairs and scalar ranges. Edge conversion checks the scaled controls for float32 overflow. R5.1.1 rejects degenerate geometry and intersections, enforces both subdivision limits and reports a limit error if the tolerance cannot be met. Do not publish a truncated perimeter.

Run `npm run test:outlines` without a GPU. The [contract tests](../tests/rendering/outline.test.mjs) also run under `npm run test:rendering`. The [shared JSON fixtures](../tests/rendering/outline-fixtures.json) supply these checks for subsequent stages.

| Fixture | Expected result |
| --- | --- |
| Rectangle and reversed rectangle | The 0.7112 × 1.27 m footprint has the same seam and edges in opposite order. |
| Scallop | At 2 × 4 m, the inward cubic reaches Z = −1.25 m halfway along the edge. |
| Curved closure | At 2 × 4 m, the final cubic reaches X = −1.375 m between anchors at X = −1 m. |
| Unpaired closure | Structural decoding rejects edge 4. |
| Crossing | The closing edge intersects edge 2. Reject during R5.1.1 topology checks. |
| Float32 collapse | With unit dimensions, the endpoints of edge 2 become identical at GPU precision. Reject during R5.1.1. |

### R5.1.1 — Validation and deterministic sampling

**December 21, 2026.** [sampleOutline](../src/Renderer/Drawables/Shapes/sampleOutline.ts) takes a complete definition and returns an immutable loop in local metres. It runs on the CPU when geometry changes. The outline editor uses this loop for its preview. Extrusion uses the same samples for the side walls and cap boundaries.

- **Samples.** Each point stores float32 XZ coordinates, its zero-based outgoing source edge, the cubic or line parameter `t` in [0, 1) and cumulative chord distance in metres. Each authored knot occurs once at `t = 0`. Knot zero starts at distance zero. The perimeter includes the return to the seam. Boundaries use the sampled coordinates. Signed area is positive for counterclockwise traversal when plotting X right and Z up. Both windings retain authored order.
- **Error bound.** After scaling, solve the cubic derivative on both axes and split at distinct interior extrema. Skip redundant extrema that coincide with a neighboring extremum or endpoint at GPU precision. Recursively halve the remaining spans with de Casteljau subdivision until all four controls lie within the tolerance of the finite rounded chord. Convexity bounds the entire span. Both kinds of splits count toward the depth limit. Stop with an error if rounding or the work limits prevent meeting tolerance.
- **Topology.** Validate the actual float32 loop, including the closing edge. Reject collapsed segments, backtracking, zero area, nonadjacent crossings, touches and overlaps. A separate list sorted by minimum X prunes disjoint segment pairs without reordering samples. Diagnostics identify authored edges with one-based labels. The test covers the sampled polygon. Features smaller than the tolerance can disappear between samples, so tighten tolerance for fine features.

Run `npm run test:outlines`. The [sampling tests](../tests/rendering/outline-sampling.test.mjs) check the original fixtures, off-center extrema, metre scaling, JSON repeatability, chord error against independent Bernstein evaluation, tangencies, both work limits and a 256-knot scalloped ring.

### R5.1.2 — Outline editor

Run `npm start` and open the [standalone editor](http://localhost:3000/tests/inspector/outline.html). Undo, Redo and Reset affect only this page. Choose the coffee table or square. Switching fixtures clears the in-memory history.

- Select a knot by clicking it or using the arrows. The gold edge runs from that knot to the next, wrapping back to the first. Drag knots and green handles or enter local X and Z values in metres. Handles are offsets from the selected knot.
- **Curve** adds handles at thirds along the edge. **Straighten** removes that pair. **Split** inserts a midpoint while preserving the curve. **Add** lets you place that new knot with a click. **Delete** joins the two neighbors with a straight edge.
- The [editor](../src/Inspector/OutlineEditor.tsx) previews the validated sample and perimeter against a stable committed definition. Release the pointer, press Enter or leave a field to commit a valid change once. Escape cancels. Invalid geometry clears the preview and reports the problem. Changing the owner, replacing the definition or switching to read-only drops a pending edit.

Run `npm run test:outlines` for the geometry checks, including cubic preservation across the seam. Run `npm run test:outline-editor` for the isolated browser checks, also included in `npm run test:inspector`. See [Extrusion](#r52--extrusion) for production editing.

### R5.1.3 — Table fixture

The [fixture](../tests/rendering/table-outline.json) uses the measured width of 28 inches along X and length of 50 inches along Z. Four illustrative scallops and four rounded corners alternate with straight shoulders. The exact corner radii and scallop profiles remain unmeasured. At 0.25 mm chord tolerance the 16 authored knots produce 136 sampled segments and a perimeter of 3.807 m.

Run `npm start` and open the [standalone editor](http://localhost:3000/tests/inspector/outline.html). Choose **Widen to 30 in**. The selected knot moves from X = 0.3556 m to 0.381 m while Z stays at −0.2794 m. Change **Outgoing X** to −0.06 m and press Enter to deepen the right scallop. Undo twice to restore the measured footprint. Redo twice to restore the edit. Drag the green handle and press Escape to discard the drag.

- `npm run test:outlines` checks both sizes, the seam, the four scallop midpoints, unchanged neighboring edges and repeatable sampling after JSON round trips.
- `npm run test:outline-editor` compares the displayed polygon point by point with the sampled loop and checks the perimeter during previews, resizing, invalid edits, cancellation, commits, splitting, undo, redo and reset.

## R5.2 — Extrusion

**December 21, 2026.** Use **Add scene item → Create Extrusion** or select **Extrusion** in an existing Mesh’s **Shape** field. Start with the unit square. Set Width to 0.7112, Depth to 1.27 and Height to 0.04072 for the model’s tabletop dimensions in metres. Choose **Curve** and drag the green handle inward. Set Bevel Radius to 0.005 and compare one segment with three. Toggle each cap separately. Try a radius greater than half the height with both caps enabled, then undo, redo and reopen the scene.

- **Shape.** The [builder](../src/Renderer/Drawables/Shapes/extrusion.ts) extrudes one simple XZ loop from Y = 0 to Height. Ear clipping preserves collinear boundary samples and checks the signed area. Both windings produce outward faces. Each enabled cap gets an optional inward quarter-circle rim. Radius is in metres and remains fixed when Width or Depth changes. The two caps share the same radius and segment count.
- **Limits.** The [planner](../src/Renderer/Drawables/Shapes/ExtrusionDefinition.ts) requires a positive straight wall, 1–64 bevel segments, miters no longer than four radii and a simple inset without folded strips. Reduce the radius or soften a corner if an offset fails. With both caps off, bevels are inactive. Holes and multiple loops remain outside this shape.
- **Mapping.** Cap UVs use local X and Z. Side U starts at knot zero and advances by outer perimeter distance. Side V follows the straight wall and circular arcs from bottom to top. Both use metres. Curves share their interior vertices. Authored corners, the seam and caps have separate vertices. The Mesh retains its material and shadow settings.
- **Editing.** Outline is a single override. Dimensions, chord tolerance, caps and bevel controls are independent. The Inspector previews valid edits live and commits once. An invalid draft cannot save a preceding valid value. Escape abandons the gesture. The server checks nested sparse overrides against the effective geometry. Only authored settings are saved.
- **Deployment.** Update the companion `game-server` alongside the editor. No database migration is needed. The API carries a standalone copy of the pure validators. After editing the outline contract, sampler, extrusion planner or sweep planner, run `node tests/scene-history/extrusion-validator.mjs --write` from the editor checkout. Set `GAME_SERVER_DIR` if the server is outside `../game-server`. The history suite checks synchronization.

### Fixture cost

The [table fixture](../tests/rendering/table-outline.json) has 136 sampled segments at 0.25 mm tolerance. With both caps, each cap has 134 triangles. Counts below use 40 bytes per base vertex and two bytes per index. These are isolated geometry costs. The fixture omits the original assembly’s trim and separate finishes.

| Rim | Vertices | Triangles | Base GPU bytes |
| --- | ---: | ---: | ---: |
| None | 576 | 540 | 26,280 |
| 5 mm, one segment | 880 | 1,084 | 41,704 |
| 5 mm, three segments | 1,488 | 2,172 | 72,552 |

The three-segment version uses 27,096 more base bytes than the original 45,456-byte assembly and 1,380 fewer placed triangles. R5.7 still needs to measure actual room draws, appearance and frame times.

### Verification

- `npm run test:outlines` checks sampling, collinear cap boundaries, single-ended rims, resizing and narrow-neck collisions.
- `npm run bench:geometry` checks [extrusion geometry](../tests/rendering/extrusion.mjs), welded edges, tangents, UV seams, both windings, picking, index width and cache sharing across 100 copies.
- `npm run test:inspector-saved` checks creation, editing, cancellation, history, reload, prefab Apply and Revert, mirrored bounds, shadow submission, picking and resource release in a temporary project.
- `npm run test:scene-history` checks API rejection, nested inheritance and compatibility with previous shapes on temporary PostgreSQL.

## R5.3 — Profile sweeps

**December 21, 2026.** Use **Add scene item → Create Sweep**, or switch an existing Mesh from **Extrusion** to **Sweep**. The conversion preserves the outline, dimensions, tolerance, caps and sampled bevel positions. A flat extrusion produces a two-point section. Switching back to Extrusion preserves the common settings and resets the bevel to zero. Undo restores the custom section.

### Editing a moulding

1. In **Section**, drag a point to the left to increase its inward offset. Enter **Inset** and **Y** in metres for precise placement. The dashed vertical line is the authored perimeter. A zero inset touches that line.
2. **Insert** bisects the next span, or the last span when the top point is selected. **Sharp** splits the shading at an interior point. Remove an interior point to join its neighbors. The first and last Y positions follow the base and Height.
3. Edit the **Outline** below the section. All ledges and both caps follow the same contour. Escape cancels a drag or numeric edit. Each completed gesture makes one history entry. The blue Section and Outline labels provide independent Apply and Revert actions.
4. Set **Trim Repeats** to a whole number from 1 to 4,096 to fit that many horizontal texture periods around the perimeter. Zero keeps U in metres. Use a repeating texture sampler. This field controls UVs only. It does not assign a texture or a second material.

### Geometry and ownership

The [section](../src/Renderer/Drawables/Shapes/SweepDefinition.ts) is one immutable array of 2–256 points. Heights are stored as increasing fractions from 0 to 1. Insets are nonnegative metres. Resizing width or depth keeps the physical moulding depth. This version supports a continuous side wall with optional independent caps. It excludes undercuts, horizontal shelves, closed tubular cross-sections and arbitrary 3D rails.

The [shared builder](../src/Renderer/Drawables/Shapes/extrusion.ts) offsets along the XZ miter at each sample. The maximum inset must pass the same four-to-one miter limit, intersection and fold checks as the extrusion rim. Each cap uses its own endpoint inset. Smooth outline joins share normals across the UV seam. Corners and sharp section rows split normals. U follows accumulated outer distance, V follows physical distance along the section, and caps use planar XZ coordinates.

**One contour per Mesh.** The table study uses one swept body for the bead, central band, upper lip and caps. A single outline edit moves them together. R5.4 adds a second finish while keeping one shadow setting. Separate Mesh objects would need a shared path asset, dependency tracking and coordinated rebuilds. Defer that ownership model until independently placed trim requires it.

### Table fixture and braid comparison

The [illustrative section](../tests/rendering/table-section.json) uses ten points with five creases over the existing model’s 40.72 mm height. On the measured [footprint](../tests/rendering/table-outline.json), the 136 sampled segments give 2,432 vertices, 2,716 triangles and 113,576 base bytes. This saves 836 placed triangles and costs 68,120 more base bytes than the R5.0 assembly. These counts exclude tangents, finishes and any added strand geometry. Room timing and visual matching remain R5.7 work.

Run `npm start` and open the [interactive braid comparison](http://localhost:3000/tests/rendering/trim.html). Vary the viewing angle from face-on to grazing. The test projects the same two strands onto a tile and compares it with the faceted strands on a straight run. At 96 repeats the sampled perimeter gives a 39.66 mm pitch.

| Treatment | Added geometry | Added data | Viewing result |
| --- | ---: | ---: | --- |
| Repeating 256 × 64 RGBA tile | None | 64 KiB before mipmaps | Preserves the front pattern and flattens toward grazing angles |
| Two strands with 16 steps per turn and 8 sides | 49,152 triangles | About 1.34 MiB of base buffers before corner refinement | Retains depth and changes which strand is visible |

Use a texture on the formed band for the first room study. Consider geometric strands for a close shot that needs parallax or a raised silhouette. The comparison is a local projection and cost estimate. It does not measure room lighting, occlusion or GPU time. No production strand generator or room edits were added.

### Verification

- `npm run test:outlines` covers cap and ring updates, section validation, spacing, collision rejection, conversion and repeat placement.
- `npm run bench:geometry` checks winding, closed topology, seam normals, UVs, tangent frames, cache identity and picking.
- `npm run test:inspector-saved` exercises drag, Escape, sharp points, numeric edits, history, persistence, prefab Apply and Revert, mirrored picking, shadow replacement and returning to a shared surface.
- `npm run test:scene-history` checks the companion validator against the editor and tests nested overrides and invalid API requests. Deploy both repositories together. The R5.2 validator synchronization command includes Sweep.

## R5.4 — UVs and finishes

### Placing a pattern

Select an **Extrusion** or **Sweep** Mesh and expand **Texture mapping**. Each surface has an angle in degrees, positive U and V scales and signed offsets in texture repeats. The builder rotates the axes first, then scales the coordinates and adds the offsets. Increasing a scale makes a repeating feature smaller. Defaults preserve the previous mapping.

- **Caps** share a planar projection in local XZ metres. At 0° the U axis follows +X. At 90° it follows +Z and V follows −X. Both offsets at 0.5 put the centre of a single inlay tile at the local origin. A change to the perimeter clips the texture in place. For one tile over the measured 28 × 50 inch footprint at 0°, use scales of 1/0.7112 and 1/1.27. Transform scaling still stretches the finished object.
- **Edge** includes the bevel or the entire swept section. U starts at knot 1 and follows the outer perimeter. V follows distance up the profile. Sweep **Trim Repeats** replaces metre-based U with the chosen whole repeat count before the UV transform. At zero angle, an integer product of repeats and U scale closes a repeating pattern. An arbitrary rotation or fractional scale can expose a seam.
- Select an existing outline knot and click **Set seam** to make it knot 1. This cyclic reorder preserves the handles, winding and cap projection. It is one undoable outline edit. Use the edge offsets to shift the pattern without renumbering knots.

### Two finishes on one Mesh

**Material** covers the whole shape by default. Select **Edge Material** to change the finish on the side. Choose **Use Mesh material** to rejoin it, including on a prefab with an inherited edge assignment. Both caps share the primary material. Only the primary slot has live script and animation parameters. Switching away from the outline shapes retains the inactive assignment so it can be cleared or reused.

The [builder](../src/Renderer/Drawables/Shapes/extrusion.ts) writes edge triangles before cap triangles. A split uses two index ranges with independent instance batches, sharing vertex, index and tangent buffers. The table fixture has 2,448 edge triangles and 268 cap triangles. A split costs one extra draw per visible batch in passes that include both finishes. An open strip uses a single draw. Both ranges pick the same node and obey **Cast Shadows**. Capture dependencies include both visible finishes. No additional contour, scene object or per-frame UV calculation is required.

### Carving study

Open the [interactive comparison](http://localhost:3000/tests/rendering/carving.html) with the development server running. The [CPU study](../tests/rendering/carving.mjs) samples a 160 × 40 mm strip every 0.25 mm. A common height field supplies normals for both views. Only the displaced surface projects the 3 mm relief into the silhouette. At 0° the images agree. At 70° the raised petals hide portions of the grooves, and at 90° the flat surface disappears. This isolates parallax and occlusion under fixed light, excluding cast shadows and reflections.

A uniform grid at this spacing would require 640 × 160 × 2 = 204,800 triangles for this strip. A repeating 160 × 160 RGBA8 normal tile would use 100 KiB before mipmaps. Use normal maps for shallow interior carving and keep the existing section for the rim silhouette. Reserve extra geometry for relief that visibly breaks the outline in the target view. The study adds no displacement shader or room changes.

### Verification

- `npm run test:outlines` checks the directional checker coordinates, centred inlay, trim phase, inactive mappings and invalid values.
- `npm run bench:geometry` checks rotated tangents, cap coordinates, picking and shared geometry.
- `npm run test:inspector` and `npm run test:inspector-saved` cover editing, seam undo, reload, a maple and walnut pixel comparison, shadow flags, open trim and batch release.
- `npm run test:scene-history` checks nested prefab patches, invalid references and validator parity. Deploy the companion API with the editor. Regenerate the API validator with `node tests/scene-history/extrusion-validator.mjs --write` after changing the shared planners.

## R5.5 — Shaping

**Decision.** Use a loft of horizontal circular sections with a sideways offset at each height for the cabriole leg. A bend puts the knee in the right place but leaves the ankle too thick and the knee too narrow. The loft gives independent control over the foot, ankle, knee and shoulder. One local plane suffices for this profile. A placement transform sets the direction of the bend on each corner.

### Reproduce the study

Run `npm start` and open the [cabriole comparison](http://localhost:3000/tests/rendering/cabriole.html). Increase **Knee radius** and watch the loft widen while its foot stays planted. Change **Knee offset** to move the centreline. Rotate **View angle** to 90° to see where twisting moves the knee. **Reset study** restores the initial dimensions. The [preview](../tests/rendering/cabriole-view.mjs) projects the generated triangles and shades their vertex normals under fixed light.

The [fixture](../tests/rendering/cabriole.mjs) places the sole at Y = 0 and the upper attachment at the R5.0 tabletop underside, Y = 416.48 mm. The leg proportions and attachment inset are illustrative. The 50 × 28 × 18 inch measurements constrain the furniture envelope, but give no individual leg dimensions. The study edits stay in the browser. It adds no persisted Mesh type, migration or room edits.

### Comparison

The eight target sections each specify height, outward centre offset and radius in millimetres. The knee is 323 mm above the floor. Taper linearly interpolates the endpoint centres and radii. Bend adds the curved centreline. Twist turns that bent taper through a quarter turn about the vertical axis. Loft retains the planar bend and varies the radius independently.

| Method | Knee centre X, Z (mm) | Knee radius (mm) | Worst section error (mm) |
| --- | ---: | ---: | ---: |
| Taper | 3.14, 0 | 25.65 | 39.89 |
| Bend | 26, 0 | 25.65 | 11.58 |
| Twist | 8.98, 24.40 | 25.65 | 39.10 |
| Loft | 26, 0 | 35 | 0 |

At each target height the check adds centre distance and absolute radius error. This measures the largest difference between ideal circular outlines over horizontal viewing directions. The check uses the sampled centre and radius, excluding angular tessellation error. It measures agreement with the eight design targets, not accuracy against the photographs or between stations.

Keeping both ends fixed, the best of all 63 proper subsets of the six interior stations missed by 3.13 mm. Keep all eight stations for the 1 mm study tolerance. This establishes the smallest passing subset of this fixture. Other station positions, noncircular sections or measured profiles could change the choice.

### Geometry and sharing

- Interpolate offset and radius with monotone cubic segments. Flat slopes at reversals preserve the knee and ankle. Use six intervals per span, 24 sides per ring, a duplicated side seam and separate flat cap vertices. The normal derives from the centreline and radius slopes. The sole stays horizontal throughout.
- The loft costs 1,125 vertices, 2,064 triangles and 57,384 base buffer bytes. Four placements would submit 8,256 triangles and share the same base buffers with a common finish. Tangents and instance buffers are additional.
- Run `npm run bench:geometry` and inspect `cabriole`. The [checks](../tests/rendering/cabriole-checks.mjs) exercise the editor’s GeometryBuilder, tangent generation, closed topology, face winding, seam continuity and picking. Four reflected placements with attachment axes 70 mm inside the reference rectangle keep every sole on the floor and stay inside the table envelope.
- The WebGPU check reserves 100 copies in one MeshBatchPool, moves one to an edited resource, releases it and rejoins the original batch. This tests resource sharing directly. Scene cache identity, saved editing, shadows and room timing still require a production shape if the study is adopted. Recheck against the scalloped perimeter and apron in R5.7 before placing the legs.

## R5.6 — Organic surfaces

### Workflow decision

- **Cushions.** Use a deformed grid for the shell. Width, depth, thickness and seat depression are natural controls. The simple version kept the depression but lost the projecting welt in the overhead view. Add a seam with a normal map or a fitted edge strip where it affects the outline.
- **Instrument case.** Start with a fitted mesh from an external modeller for a single distinctive case. Check its waist and shoulders in an oblique view. The simplified deformation filled the waist. If many case sizes need editing, retain a fitted indexed profile in the editor. The matched source test below shows that this can preserve the same silhouette.
- **Foliage.** Use a small set of shared, bent leaf meshes. Bake curl, fold and taper into the vertices once per variant. Vary placement and orientation with instance transforms. The thin, closed leaf casts a solid shadow from either side. Transparent cutout cards, stems, wind and whole plants were outside this test.
- **Subdivision.** Defer a general cage editor. Two refinement levels smoothed away the case waist and reduced the leaf curl. Support loops or a fitted cage could improve these results at an additional authoring cost.

### Reproduce and inspect

Run `npm start` and open the [interactive comparison](http://localhost:3000/tests/rendering/organic.html). Rotate the view from 0° to 90°. Enable **Show silhouette differences** to see missing coverage in blue and excess coverage in orange. Toggle **Use indexed source instead of FBX** to compare the same triangles before and after importing. The [preview](../tests/rendering/organic-view.mjs) projects the actual mesh buffers on the CPU. The quantitative test uses WebGPU.

Run `npm run bench:geometry` and inspect `organic`. Each line reports the subject, method, vertex count, triangle count, base bytes, overlap at 0°, 45° and 90°, and the mean. The [fixtures](../tests/rendering/organic.mjs) are illustrative closed surfaces with fixed dimensions and a common frame per subject. The study adds no project assets, saved Mesh variants or runtime deformation work.

### Silhouette and cost

The [geometry checks](../tests/rendering/organic-checks.mjs) render each mesh with the editor’s ShadowDepthPass into a 512 × 512 depth texture. The score is the area of the intersection of the two projected masks divided by their union, averaged equally across three angles. Each reference samples the detailed surface with 96 longitudinal spans and 64 sides. Scores measure agreement with this synthetic target. The photographs provide no ground truth for hidden surfaces.

| Method | Cushion | Instrument case | Leaf | Vertices | Triangles | Base bytes per subject |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Subdivision | 90.14% | 87.44% | 83.05% | 1,155 | 2,112 | 58,872 |
| Deformation | 97.64% | 95.56% | 97.40% | 247 | 408 | 12,328 |
| Detailed indexed source | 99.54% | 99.35% | 99.45% | 595 | 1,056 | 30,136 |
| Same detail through FBX | 99.54% | 99.35% | 99.45% | 2,144 | 1,056 | 92,096 |

Base bytes count positions, normals, UVs and indices once per unique surface. They exclude textures, instance storage, tangents, file size and temporary parser allocations. The detailed surface includes the cushion welt, case waist and leaf edge ripples. Its higher scores reflect those extra features. The [FBX converter](../src/Fbx/Geometry.ts) expands polygon corners, costing 3.06 times the indexed storage here. Any future vertex sharing must preserve UV seams and hard normals.

### Authoring and dependencies

| Approach | Authoring work in this study | Dependencies and limits |
| --- | --- | --- |
| Subdivision | Start with nine rings of eight control points. Apply two cubic B-spline subdivision passes along and around the cage. | Regular grids with clamped ends. A production tool would need cage selection, support loops and validation. |
| Deformation | Shape a 16-span, 12-sided grid with subject-specific functions for the seat depression, body taper or leaf fold. | Small indexed output through GeometryBuilder. Each new shape family needs its own controls and bounds checks. |
| Fitted mesh | Bake 32 spans and 16 sides, cap both ends and export normals and indexed UVs. Rerun the export after changing the source. | The fixture writes ASCII FBX in memory and loads it through the existing reader. Real assets need an external source file and export workflow. |

These are operation and input counts. No human modelling times were measured. The FBX comparison uses mesh-local geometry, so it does not cover project persistence, scene unit conversion or reimport. The installed ASCII parser treats tokens without a decimal point as integers and rejected `-5e-9`. The fixture writes decimal fractions explicitly. Keep this compatibility issue open for external assets.

All candidates passed a central hit and an outside miss and wrote shadow depth at all three angles. The matched import check allows up to four pixels of mask variation per angle. Each leaf variant also produced twelve separate shadows using one mesh, twelve transforms and one indexed draw. These checks establish geometry support. Room lighting, material appearance and frame time require a separate scene comparison.

## R5.7 — Room review

**Decision.** Use a single Sweep for the scalloped body and keep the marquetry as a separate panel. Open the [three-camera comparison](rendering-comparisons/table/index.html), choose a camera and move the divider. The original is on the left. Turn off **Table detail** for the full 1400 × 1050 Output frame. The comparison also works offline with the six WebP files beside the page.

### What changed

The [candidate](../tests/performance/table-candidate.mjs) replaces the top, bullnose, bead and twelve cylindrical patches in a disposable copy of Lighting Calibration. It retains the existing wood material on the caps and the bullnose material on the edge. The edge wraps eight times. The inverse of the table's nonuniform scale lets the sweep use metres directly. The body runs from Y = 416.48 mm to the previous support plane at 456.87 mm, leaving the top of the original inlay at 457.20 mm.

- **Piano view.** The near end curves inward between continuous rounded shoulders. The scallop is visible below the album. The rectangular inlay stays centred as the width of the wooden border varies.
- **Map view.** The long edge and near corner now meet without the raised edges of the overlapping corner veneers. The smooth rim has a softer highlight than the original. The eight repeats approximate moulded wood. They do not resolve individual strands of the photographed braid.
- **Entrance view.** The reflection crosses the panel while the long side curves above the apron. The shaded end still loses detail. The warm doorway and cool sofa remain lighting issues for R6.

The inlay, apron, drawers, legs, feet, music and album keep their original transforms. The R5.5 leg and R5.6 organic surfaces remain studies. The measured dimensions constrain the envelope. Scallop depth, moulding and corner radii remain estimates.

### Geometry and rendering

The first candidate reused all ten section points, five sharp joins and the 0.25 mm outline tolerance from R5.3. Including the panel it needed 122,512 base bytes and 2,872 triangles. The selected version uses seven smooth section points and 0.95 mm chord tolerance. This retains the lower bead, recess and rolled lip within the original top's buffer budget.

| Measurement | Original | Sweep and panel |
| --- | ---: | ---: |
| Top placements / batches | 16 / 5 | 2 / 3 |
| Top placed / unique triangles | 3,552 / 1,096 | 1,160 / 1,160 |
| Top base bytes | 45,456 | 43,120 |
| Top marginal draws | 3 | 3 |
| Furniture placements / triangles | 109 / 35,020 | 95 / 32,628 |
| Room placements / triangles | 1,205 / 177,560 | 1,191 / 175,168 |
| Room unique triangles / base bytes | 33,920 / 1,354,440 | 34,048 / 1,355,208 |
| Steady draws / bytes written | 253 / 198,964 | 253 / 196,884 |

The original cylinders shared resources elsewhere in the room. The new sweep saves 2,336 bytes when counting the top alone and adds 768 bytes across the whole room. Both assemblies measure 711.2 × 1,270 × 457.2 mm and all four feet contact the floor. The original matched the full R5.0 archive. With the top hidden, the three images matched between assemblies. A fresh browser reopened the serialized candidate and reproduced all three candidate hashes, bounds and counts.

### Editing and sharing

The [editing exercise](../tests/performance/table-editing.mjs) widens the top to 30 inches while keeping the inlay size and edge section fixed. It uses the editor’s property commands and history with a browser-local property store. Times measure scripted work through mesh publication, excluding human input, network and database latency.

- The original needed 15 edits on 15 objects. Three boxes widened, ten corner or side pieces moved and two end lips lengthened. It has no independently adjustable scallop.
- The candidate needed one width edit on one object and no realignment. A second edit set the first outgoing X handle to −60 mm. Cancel restored the widened image. Undo, redo and final undo reproduced the expected renders. Width and scallop changes rebuild the swept surface.
- Across three paired runs the width commands took 9.8, 8.2 and 13.8 ms on the assembly and 7.5, 15.9 and 7.2 ms on the sweep. Scallop edits took 2.3, 3.1 and 2.2 ms. The sweep reduces the number of commands reliably. It still rebuilds geometry and did not finish first in every trial.
- The [saved prefab test](../tests/rendering/sweep-study.mjs) exercises 100 inherited copies against temporary PostgreSQL. Three trials each produced three builds and 103,884 uploaded geometry bytes across preview cancellation, commit, undo, redo and restoration. The other 99 copies retained the original resource. The peak was two surfaces, one original and one replacement. Preview publication took 2.4, 2.4 and 1.7 ms including readiness polling. Closing each scene released all tracked buffers.

### Playback

The [archived run](../tests/performance/rendering-r5.7.json) uses the R5.0 lighting and cameras. The entrance camera follows the R4.6 test procedure with a 15 cm table excursion over a 60-frame cycle. GPU p95 uses 21 timestamp samples. Host and interval p95 use 180 frames after 30 warmup frames. Queue drain is the wait after the last submission. All times are milliseconds.

| Assembly | Motion | Draws | GPU p95 | Host p95 | Interval p95 | Drain |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Original | Still | 253 | 15.73 | 2.1 | 16.8 | 9.9 |
| Sweep | Still | 253 | 14.68 | 1.8 | 16.8 | 9.5 |
| Original | Moving | 1,166 | 15.47 | 2.8 | 16.8 | 10.9 |
| Sweep | Moving | 1,155 | 15.53 | 2.6 | 16.8 | 8.2 |

Each version passed 16 comparisons against forced redraws of all 13 shadow layers. Normal playback rebuilt zero layers when stationary and five on the measured return movement. The moving GPU times are too close to claim a speedup. The main gains are fewer edits and a continuous silhouette. Keep the earlier R4.6 timing investigation open.

The archived pair was the middle of three trials. Moving GPU p95 ranged from 14.94 to 15.47 ms for the original and 15.07 to 15.53 ms for the sweep. In the last trial moving host p95 rose from 2.7 to 3.4 ms, crossing the 25% investigation threshold. The host median fell from 2.2 to 2.1 ms, neither case had a frame interval over 25 ms, and draw and upload counts matched the earlier trials. The other two host p95 comparisons favoured the sweep. The cause of that isolated tail increase remains unresolved.

### Reproduction

Run the archive check offline. For a fresh comparison, start the editor and local API with the original project 21, scene 260. Choose a new output directory. The [runner](../tests/performance/run-table-review.mjs) reads the tree once, saves a separate candidate JSON and serves it through the GET-only proxy. The snapshot references existing project assets and is local to the runner. It does not create a database project or change the source scene.

```sh
node tests/performance/table-review-results.mjs
node tests/performance/run-table-review.mjs /tmp/table-review
node tests/performance/table-review-results.mjs /tmp/table-review
npm run test:inspector-saved
```

The [checker](../tests/performance/table-review-results.mjs) requires exact R5.0 hashes on the reference system. Other GPU or browser versions may need visual review. Compare timings on an idle machine.
