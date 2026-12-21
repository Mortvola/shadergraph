# Mesh and Geometry design and implementation plan

**Status — M1 through M6 complete.** The [final Music Room comparison](#m65) records the visual results, rendering cost and remaining work.

**Goal.** Model a coffee table with a rounded top and turned legs in the editor. Change its dimensions without distorting the edge radius, reuse the legs across several tables, then save and reopen the scene with the same appearance. Once the geometry is ready, rendering an unchanged scene should incur no mesh generation or geometry upload work.

[R5 — Advanced geometry](rendering-r5.md) continues this work with editable outlines, extrusion and profile sweeps. Its [baseline](rendering-r5.md#r50-baseline) measures the later Lighting Calibration assembly separately from M6.

## Progress

Check off a milestone when its acceptance checks pass. Record the date, decisions, tests, measurements and remaining issues under that milestone. Keep each stage independently reviewable.

- [x] [M1 — Mesh architecture and reusable geometry resources](#m1)
- [x] [M2 — Configurable box with bevel support](#m2)
- [x] [M3 — Cylinder, cone, sphere and capsule](#m3)
- [x] [M4 — Profiles and lathe geometry](#m4)
- [x] [M5 — Caching, sharing and performance validation](#m5)
- [x] [M6 — Rebuild and evaluate The Music Room](#m6)

## Current implementation

- Mesh supports Box, [Cylinder](#m32), [Cone](#m33), [Sphere](#m34), [Capsule](#m35) and [Lathe](#m43). Create a shape in the scene toolbar or switch shapes in the Inspector. Add Component → Mesh still starts with Box.
- The [unit cube](../src/Renderer/Drawables/Shapes/cube.ts) uses the [box generator](../src/Renderer/Drawables/Shapes/box.ts) with unit dimensions. Each face has separate vertices for flat normals and a full UV square.
- [GeometryData](../src/Renderer/Drawables/Geometry.ts) holds immutable CPU geometry. [GeometryResource](../src/Renderer/Drawables/GeometryResource.ts) owns its four GPU buffers. [Mesh](../src/Renderer/Drawables/Mesh.ts) owns the instance buffers for one render batch.
- [CubeProps](../src/Renderer/Properties/CubeProps.ts) and [CubeRuntime](../src/Renderer/CubeRuntime.ts) already separate authored properties from live material and shadow state. Follow the [property system](property-system.md) and preserve existing Cube scenes, prefabs, material bindings and animation tracks.
- The editor has an FBX import entry point. Check imported meshes for regressions. Evaluate glTF separately. PBR materials, softer shadows, environment lighting and camera post-processing have separate visual goals and can proceed independently.

## Proposed design

| State | Owner | Responsibilities |
| --- | --- | --- |
| Shape definition | Authored component | Persist the shape type, dimensions, detail settings and optional profile. Use defaults and validation shared by the inspector and loader. |
| Placement | Scene node | Keep Transform, material, shadow settings, selection and prefab overrides independent for each placement. |
| Generated geometry | Geometry resource | Hold immutable positions, normals, UVs, triangle indices and local bounds. Keep CPU data required by picking. |
| GPU buffers | Renderer device | Share buffers between consumers of the same geometry. Release safely after the last consumer and recreate on device replacement. |

Prefer storing shape parameters on the component initially. Two identical definitions can share generated geometry without linking their edits. Explicitly linked, user-editable mesh assets are a separate decision. Save the parameters and any format version needed to reproduce them. Keep generated arrays and GPU handles out of scene data.

### Editing and runtime behavior

- Use local scene units. Dimensions describe the finished outer shape. Transform scale affects the complete mesh, including its bevels. Expose dimensions directly so an author can widen a tabletop while keeping its edge radius constant.
- Resolve inherited values when inputs change. Validate and normalize the effective definition once, then acquire the corresponding geometry. Keep the previous valid mesh visible during an incomplete numeric edit. Explain invalid combinations in the inspector.
- Follow existing preview, commit, cancel, undo, redo and prefab apply/revert behavior. A continuous drag produces one undo entry. Coalesce intermediate geometry requests and discard obsolete results.
- Changing placement, material, shadow flags or the viewing camera must leave geometry intact. A geometry swap updates bounds, picking, outlines, shadow data and render bindings together.
- During steady rendering, read the prepared resource directly. Avoid per-frame property traversal, cache key construction, tessellation and geometry uploads. Any future script or animation writes must remain runtime-only and restore authored values on stop. Defer continuous topology animation until its cost is measured.

<a id="m1"></a>
## M1 — Mesh architecture and reusable geometry resources

**First deliverable.** Trace one existing Cube from the saved scene through loading, instancing, rendering, picking and disposal. Record the baseline before adding a new shape.

- [x] **M1.1** Inventory the cube, box and imported mesh paths. Document buffer ownership, renderer consumers, server validation and compatibility constraints. Decide whether to extend Cube or introduce a separate procedural component with an explicit conversion command.
- [x] **M1.2** Define the generator input and output contract. Specify local axes, origin, winding, normals, UV seams, index width, bounds and limits on vertex and index counts. Validate sizes before allocation.
- [x] **M1.3** Implement acquisition, sharing, replacement and disposal for the unit cube. Keep per-placement state separate. Reuse existing renderer facilities where they satisfy the contract.
- [x] [M1.4](#m14) Exercise the complete path with an existing scene, a prefab with two placements and an imported model. Capture baseline counts for generation, upload, live resources and draw calls.

**Acceptance.** Existing scenes open without a rewrite. The unit cube retains its silhouette, face textures, selection, shadows and material behavior. Two placements can share buffers. Removing one leaves the other drawable. Reopening the scene repeatedly does not accumulate live resources.

<a id="m11"></a>
### M1.1 — Geometry audit and baseline

Completed 2026-12-17 against editor revision `cce0eb87`. The tests exercise the existing implementation. No changes to runtime behavior, persisted data or the server were required.

**Component decision.** Use a separate **Mesh** component for new procedural shapes in M2. Keep Cube as a supported unit cube with its existing descriptor, inspector, prefab overrides, material targets and animation channels. Both components should acquire geometry from the same renderer service. The first Mesh definition should group shape inputs under geometry and keep material and shadow properties on the placement. Identical definitions share immutable geometry automatically. Defer linked assets and automatic migration. Any later conversion command must preserve references and explicitly handle children, scale, overrides and animation.

#### Paths and ownership at the M1.1 baseline

| Path | Findings and implications |
| --- | --- |
| Load and edit | [SceneObject](../src/Scene/Types/SceneObject.ts) constructs CubeProps from the component descriptor and applies modifications. [Component metadata](../src/Properties/Components.ts) exposes materialId and castShadows. Transform supplies size. [Animation](../src/Properties/Animation.ts) targets cubeEnabled. Register Mesh separately across loading, property metadata, editing, the inspector and animation support. |
| Placement and lifetime | [SceneNode](../src/Scene/Types/SceneNode.ts) caches a module-wide promise for the unit Mesh. Default cubes use that drawable directly. A selected material creates a separate batch. A request counter rejects stale async bindings. [Scene](../src/Scene/Types/Scene.ts) calls releaseBindings on subtree removal. Reparenting retains the placement. Removing a cube clears its binding but leaves the shared promise alive. M1.3 must cover failed requests, late completions, permanent removal, scene replacement and device replacement. |
| CPU geometry | `SurfaceMesh` stores four numbers per position and normal, two per UV and triangle indices. Quads split along the second-to-fourth corner diagonal. The legacy box supplies positions and indices only. No active production caller of that helper was found. Preserve picking dimensions while deciding whether to retire it. |
| GPU resources | [Mesh](../src/Renderer/Drawables/Mesh.ts) maps three vertex buffers and one index buffer at creation. separateBatch shares these four buffers and the CPU surface. [Drawable](../src/Renderer/Drawables/Drawable.ts) allocates instance matrices, color data and a bind group per batch. No explicit last-consumer disposal exists for the shared geometry. Track batch and geometry lifetimes separately. |
| Rendering and picking | [RenderPass](../src/Renderer/RenderPasses/RenderPass.ts) updates instance buffers and submits batches. [ShadowDepthPass](../src/Renderer/RenderPasses/ShadowDepthPass.ts) and [OutlinePass](../src/Renderer/RenderPasses/OutlinePass.ts) bind mesh buffers and use the CPU index count directly. [DrawableComponent](../src/Renderer/Drawables/DrawableComponent.ts) transforms rays to local space and returns world-space hits. Keep CPU triangles, draw counts and GPU geometry consistent. |
| Models and previews | [LoadFbx](../src/Fbx/LoadFbx.ts) expands polygon vertices. [ModelManager](../src/Renderer/Models/ModelManager.ts) caches pending requests and loaded model trees by ID and calls the Mesh constructor directly. [ParticleResources](../src/Renderer/ParticleSystem/ParticleResources.ts) borrows the first drawable and separates its batch. Shader previews and the renderer floor use [planes](../src/Renderer/Drawables/Shapes/plane.ts). Keep these paths working when changing buffer creation. |

**Server boundary.** In the sibling game-server repository, `app/validators/scene_object.ts` accepts component type strings and open property objects. Property edits use guarded paths, with up to 32 changes per batch. `app/Controllers/Http/SceneObjectsController.ts` checks previous values and validates references. `app/services/AssetReferences.ts` recognizes materialId. These checks do not enforce procedural shape limits. Add validation for shape type, finite dimensions, topology budgets and effective merged values before enabling Mesh writes. `app/services/AnimationClips.ts` explicitly recognizes cubeEnabled and restricts material tracks to Cube and ParticleSystem. Preserve those names and coordinate server support before advertising Mesh animation.

#### Reproducible baseline

Run `npm run bench:geometry` in WebGPU-enabled Chrome. It also runs at the end of `npm run test:rendering`. The [browser fixture](../tests/rendering/geometry.mjs) uses an isolated scene and an in-memory ASCII FBX response. It needs no database, project or external model. Timings below are observations from one run on macOS arm64, Chrome 159.0.8154.108, V8 15.9.128.73. Count checks are assertions. Timing thresholds are intentionally unset.

| Workload | Observed result |
| --- | --- |
| Generate 1,000 independent CPU unit cubes, median of nine batches after one warm-up | 9.5 ms |
| 64 default cubes, 320 × 200, floor disabled, first draw | One generateBuffers call, four mapped buffers totaling 1,032 bytes, one cube draw with 64 instances |
| 21 subsequent frames including transform update, submission and queue completion | 1.5 ms median per frame, one cube draw per frame |
| Move one cube, disable its shadows and bind a different material | Two cube draws, same CPU surface and GPU geometry, distinct instance buffers |
| Remove that placement | One draw for 63 survivors, remaining cube pickable |
| All frames after the first combined | Zero additional geometry builds, vertex/index allocations or queue writes to those buffers |

The buffer total is 384 bytes each for positions and normals, 192 for UVs and 72 for 36 unsigned 16-bit indices. It excludes instance uniforms, CPU heap overhead and driver allocations. The timing includes waiting for submitted GPU work and is not a GPU-only timestamp. The import check runs outside the measured workload. It verifies concurrent and cached requests, quad triangulation, normals, UVs, picking and batch sharing. Binary FBX, unsupported attribute mappings, repeated scene disposal, prefab expansion and device recreation still need integration coverage in M1.4 or M5.

<a id="m12"></a>
### M1.2 — Geometry data contract and construction

Completed 2026-12-17. [GeometryBuilder and GeometryData](../src/Renderer/Drawables/Geometry.ts) replace SurfaceMesh. The generator supplies exact vertex and triangle-list index counts before allocation. The builder writes directly into typed arrays, validates each input and computes local bounds from the stored float32 positions. Calling finish requires complete buffers. GeometryData keeps the arrays private and copies bytes directly into mapped GPU memory. Picking reads the same CPU triangles.

| Contract | Behavior |
| --- | --- |
| Coordinates | Right-handed local space, Y up. Boxes are centered on the origin. The centered XY plane faces +Z. FBX keeps model-local positions and node transforms. |
| Positions and normals | Four float32 values each. Position W is 1 and normal W is 0. Normals are normalized. Reject zero normals, non-finite values and float32 overflow. |
| UVs and seams | Two finite float32 values per vertex. Duplicate vertices across hard edges and UV seams. The box retains the original cube's six face orientations. |
| Faces | Emit counterclockwise front faces. Supply three or four already emitted vertex indices. A quad splits into (0,1,3) and (1,2,3). |
| Indices | Choose 16 bits through maximum referenced index 65,535 and 32 bits starting at 65,536. Round GPU allocation up to four bytes without changing the draw count. |
| Bounds and centroid | Store local XYZ minima and maxima. Compute the arithmetic mean of all emitted positions on demand, including duplicates at seams. This can differ from the center of the bounds. |
| Per-surface limits | At most 4,194,304 vertices and 12,582,912 indices. These implementation limits bound each position or normal buffer to 64 MiB, UVs to 32 MiB and indices to 48 MiB. They apply to the expanded FBX geometry too. Revisit with large model workloads in M5. |

[FBX construction](../src/Fbx/Geometry.ts) preflights polygon boundaries and position indices before allocating output. Missing, incomplete or zero normals use the face normal. Missing or unsupported UV mappings and invalid UV references use (0,0). The builder marks these coordinates so [tangent preparation](rendering-system.md#r144-mesh-tangents--december-18-2026) can distinguish them from valid UV origins. Malformed polygons or a degenerate face that needs a generated normal fail the import. Polygons with more than four corners remain unsupported and are skipped with a console warning. Supported faces in the same mesh are retained. Imported surfaces now use the same Mesh.create path as generated surfaces.

**Verification.** The [geometry checks](../tests/rendering/geometry.mjs) cover capacity and attribute validation, an asymmetric centroid, bounds, picking, winding, UVs, 16/32-bit boundaries, sparse and dense index lists, GPU padding, FBX fallbacks and mixed polygon sizes. The build counter now tracks GeometryBuilder.finish. The comparison uses the M1.1 browser and workload. Timings vary between runs.

| Measurement | M1.1 | M1.2 sample |
| --- | --- | --- |
| Median CPU time for 1,000 independent cubes | 9.5 ms | 2.5 ms |
| Median warm frame with queue completion | 1.5 ms | 1.1 ms |
| Default cube geometry for 64 placements | 1 build, 4 buffers, 1,032 bytes | Unchanged |
| Default / mixed material draws | 1 / 2 | Unchanged |
| Additional geometry builds, allocations and writes | 0 | 0 |

<a id="m13"></a>
### M1.3 — Shared geometry lifetime

Completed 2026-12-17. [GeometryManager](../src/Renderer/GeometryManager.ts) caches the one effective Cube definition on the current GPU device. Each [SceneNode](../src/Scene/Types/SceneNode.ts) holds a lease on its batch. The scene releases the lease on permanent removal, including a failed or superseded tree expansion. Lease acquisition and release happen outside the frame loop.

| Event | Behavior |
| --- | --- |
| Acquire a default cube | Share one instance batch and one geometry resource across placements. |
| Assign a material | Acquire a separate batch before releasing the previous lease. This preserves the geometry even for a single cube. Material parameters and shadow state stay local to each placement. |
| Cancel or supersede a material request | Release the old lease immediately. Only the current lease can attach a drawable or report a failure. A failed allocation destroys the buffers already created. |
| Reparent or switch cached scenes | Retain the lease. A cached scene releases its placements on final disposal. |
| Release a batch | Destroy its three instance buffers and drop its geometry reference. Independent batches can outlive the source batch. Mesh particles retain a presented batch until its replacement reaches the particle nodes. |
| Release the last cube lease | Evict the cache entry immediately. The final geometry reference destroys the position, normal, UV and index buffers. Reacquisition builds fresh geometry. |
| Replace or lose the device | Invalidate managed cube leases and detach obsolete drawables. A new acquisition creates buffers and an instance layout for the current device. Full renderer recovery and automatic scene restoration remain separate work. |

**Verification.** Run `npm run test:rendering` or `npm run bench:geometry` for the [WebGPU lifetime checks](../tests/rendering/geometry-lifetime.mjs). The fixture counts actual buffer destruction, injects geometry and instance allocation failures, exercises stale material completions and switches to a second WebGPU device before destroying it. The original device released all 62 tracked buffers exactly once across these scenarios. The 64-cube benchmark retained one build, four geometry buffers (1,032 bytes), one default draw, two mixed-material draws and zero subsequent geometry uploads. The inspector and scene-history suites cover component changes, failed expansion, cached navigation, reparenting, emitter replacement and final disposal.

<a id="m14"></a>
### M1.4 — Compatibility and resource lifetime

Completed 2026-12-17. The existing Cube descriptor and renderer passed the compatibility checks without a migration. The [test instrumentation](../tests/rendering/geometry-probe.mjs) counts geometry builds, mapped vertex and index allocations, subsequent queue writes and main mesh draws. Live counts track buffers from creation until an explicit destroy call. Driver memory, shadow passes and outline passes are outside these counts.

| Workload | Builds and geometry upload | Live geometry / instance buffers | Main mesh draws per frame |
| --- | --- | --- | --- |
| The Music Room, 331 Cube placements | 1 build, 1,032 bytes | 4 geometry buffers, 331 batches | 331 |
| Two placements of the same prefab | 1 build, 1,032 bytes | 4 / 3 | 1 with 2 instances |
| Change one placement's material | No additional work on geometry | 4 / 6 | 2 |
| Remove one placement after restoring the default material | No additional work on geometry | 4 / 3 | 1 with 1 instance |
| 100 fresh loads of two nested prefab placements | 100 builds, 103,200 bytes total | 4 / 3 per load, 0 / 0 after every disposal | 1 with 2 instances |
| Binary FBX, two meshes, two frames | 2 builds, 472 bytes total | 8 / 6, then 0 / 0 after explicit teardown | 2 |

**Existing project.** Open The Music Room read-only and capture the Reference Photo camera in Output at 1400 × 1050. Compare the decoded pixels with the pre-M1 capture at the same size. The comparison found zero differing pixels. A ray hit the coffee table's Inlaid top. The component count (706) and checksum of stored properties were unchanged. This check uses the local project and reference capture, separate from the automated fixtures.

**Saved scenes.** Run `npm run test:inspector-saved` with PostgreSQL, the sibling game-server and WebGPU Chrome. The [saved fixture](../tests/rendering/saved-geometry.mjs) uses a temporary database. It checks independent transforms, picking, the selection outline, shadow flags, ten material changes, pixel stability after deleting an offscreen sibling, undo, redo and cached scene switching. The source Cube row retained its values and row version. The 100 reloads plus the editing sequence required 101 builds, 404 geometry buffers and zero subsequent geometry writes. Closing the project released all tracked buffers.

**Imports.** Run `npm run test:rendering` for the rendering suite or `npm run bench:geometry` for the [geometry checks](../tests/rendering/geometry.mjs) alone. Alongside the ASCII cases, the original [binary FBX 7.4 fixture](../tests/rendering/fixtures/fold.fbx) exercises compressed arrays, winding, hard edges, a UV seam, nonuniform scale, rotation, picking, cache reuse and index padding. The test explicitly clears its model cache and disposes both meshes. Automatic model eviction and broader FBX mapping support remain outside this check.

**M5 follow-up.** The Music Room used 24 materials across 331 batches. Measure whether compatible placements can batch together while preserving per-placement material overrides, shadows and picking. Measure immediate eviction during editing and undo before changing retention. Imported model and preview caches retain their existing ownership policies.

<a id="m2"></a>
## M2 — Configurable box with bevel support

- [x] [M2.1](#m21) Generate a centered box with positive width, height and depth. Start with unit dimensions, zero radius and three segments per rounded edge. Preserve flat faces and existing UV orientation at zero radius.
- [x] [M2.2](#m22) Add a local bevel radius and integer segment count. One segment produces a chamfer. Additional segments approximate a rounded edge. Join faces, edges and corners without cracks, inverted faces or unintended shading seams.
- [x] [M2.3](#m23) Define behavior at half the smallest dimension, where flat regions can collapse. Test thin boards, extreme aspect ratios, invalid inputs and reducing dimensions below an existing bevel diameter. Never silently rewrite inherited inputs.
- [x] [M2.4](#m24) Integrate creation, inspector editing, persistence, prefab overrides and history. If conversion is needed, keep it explicit and undoable. Preserve placement, children, references, materials and existing animation behavior.
- [x] [M2.5](#m25) Test the tabletop, a piano panel and a sofa cushion under grazing light. Compare flat and rounded versions with the same camera and material.

**Acceptance.** Widening the tabletop preserves its specified local radius. A checker texture reveals no accidental flips. Clicking through a cut-away corner selects the object behind it. Shadows and outlines follow the rounded silhouette. Undo, redo, cancel, prefab revert and reopening restore the expected geometry.

<a id="m21"></a>
### M2.1 — Flat box dimensions

Completed 2026-12-17. The [box generator](../src/Renderer/Drawables/Shapes/box.ts) accepts a `BoxDefinition` or positional dimensions. Width, height and depth are full local X, Y and Z sizes centered on the origin. Omitted positional dimensions now default to 1 instead of 2. Cube uses the shared unit definition. Its geometry and saved representation are unchanged.

The default bevel radius is 0 and the default segment count is 3. Each half-extent must remain positive and finite in float32. The generator validates these values and a positive integer segment count before allocating geometry. It rejects nonzero radii until M2.2. Every flat box uses 24 vertices and 36 indices with one full UV square per face, independent of segment count. Inspector editing and persistence are scheduled for M2.4.

**Verification.** Run `npm run test:rendering` for the [box checks](../tests/rendering/geometry.mjs). These cover the unit box, a 2 × 4 × 6 box and a 4 × 0.125 × 2.5 tabletop, including bounds, centroid, winding, normals, UVs, hits and misses from all six directions, segment counts of 1, 3 and 64, and invalid inputs. The 64-cube baseline retained one geometry build, four buffers totaling 1,032 bytes, one default draw and zero subsequent geometry writes.

<a id="m22"></a>
### M2.2 — Chamfered and rounded boxes

Completed 2026-12-17. The [box generator](../src/Renderer/Drawables/Shapes/box.ts) accepts 1–64 segments and a local radius from zero up to, but excluding, half the smallest dimension. A zero radius retains the 24-vertex flat path. Positive radii inset the six flat faces while preserving the outer dimensions. One segment gives each chamfer and corner a flat normal. Higher counts use radial normals that meet the face normals at the joins.

Twelve quarter-cylinder strips and eight spherical corner grids share the same angular samples along their boundaries. Each patch projects its linear chamfer coordinates onto an adjacent face with the original UV orientation. This leaves intentional texture seams. The generator allocates exact buffers once per build. A three-segment bevel uses 200 vertices and 468 indices. At 64 segments the 18,744 vertices still fit 16-bit indices.

**Picking.** The old fixed determinant threshold missed small triangles on a 64-segment corner with radius 0.01. [Ray intersection](../src/Renderer/Math.ts) now scales the parallelism check by triangle area and ray length.

**Verification.** Run `npm run test:rendering`. The [geometry checks](../tests/rendering/geometry.mjs) compare joins by exact stored position, pair oppositely directed edges and check winding, UV orientation, normals, outer bounds, radius after widening, and ray hits and misses. They cover 1, 2, 3, 6 and 64 segments. A WebGPU check draws the same rounded mesh twice, including an outline, with one build and no subsequent geometry writes.

<a id="m23"></a>
### M2.3 — Bevel limits and precision

Completed 2026-12-17. Call [resolveBoxDefinition](../src/Renderer/Drawables/Shapes/box.ts) after resolving inheritance. The effective radius is the smaller of the authored radius and half the smallest dimension. Keep the original value in the component. For example, reducing the height of a unit box to 0.3 limits a radius of 0.2 to 0.15. Restoring the height restores the effective radius to 0.2 without a radius override or history entry.

The generator computes the inset before converting coordinates to float32. An axis collapses when its dimension equals the effective bevel diameter. Omit flat faces that lose a tangent span and edge strips that lose their length. All eight corner sections remain.

| Collapsed axes | Flat faces | Edge strips | Result with rounded bevels |
| --- | ---: | ---: | --- |
| 0 | 6 | 12 | Rounded box |
| 1 | 2 | 8 | Rounded slab |
| 2 | 0 | 4 | Capsule |
| 3 | 0 | 0 | Sphere |

**Precision policy.** Reject a positive inset that rounds to zero or loses its UV span. For a positive radius, require the effective radius divided by the segment count to be at least twice the larger of the half-extent times 2⁻²³ and 2⁻¹⁴⁹ on each axis. This conservative margin can reject borderline meshes. Validation runs before buffer allocation. M2.4 should display the reason and keep the previous valid mesh bound during invalid edits.

**Verification.** Run `npm run test:rendering`. The [geometry checks](../tests/rendering/geometry.mjs) cover all 64 segment counts across the seven combinations of collapsed axes, decimal dimensions, resizing and restoration, thin boards and extreme proportions. They reject the three precision failures found during planning, including a unit box with radius 0.499999999, a radius of 0.0000001 at 64 segments and a 10000 × 0.1 × 10000 board with radius 0.001 at 64 segments. The WebGPU fixture draws a clamped slab, rejects an invalid replacement and draws the original mesh with an outline.

<a id="m24"></a>
### M2.4 — Mesh component integration

- [x] [M2.4.0](#m240) Define the Mesh descriptor, property schema and runtime state.
- [x] [M2.4.1](#m241) Generalize GeometryManager to share resources by effective geometry, including equivalent unit Cubes. Retain existing lease, replacement and device invalidation guarantees.
- [x] [M2.4.2](#m242) Implement server validation, serialization and persistence for definitions and merged prefab values. Validate material references. Check for legacy imported-model descriptors before enabling writes.
- [x] [M2.4.3](#m243) Bind loaded Mesh components to the renderer, bind materials and shadows, and update bounds, rendering, picking and outlines together. Acquire a valid replacement before releasing the previous mesh.
- [x] [M2.4.4](#m244) Add creation commands and inspector controls. Show the effective radius when constrained and explain invalid input.
- [x] [M2.4.5](#m245) Integrate live editing, cancellation, per-field prefab overrides, apply/revert and undo/redo. Keep the previous valid preview on invalid input. Group a continuous edit into one history entry.
- [x] [M2.4.6](#m246) Verify saved scenes, nested prefabs, Cube compatibility, performance and resource lifetime through repeated editing and reopening.

<a id="m240"></a>
#### M2.4.0 — Mesh descriptor and runtime

Completed 2026-12-17. The [Mesh schema](../src/Properties/Mesh.ts) defaults to the following authored values. An omitted material uses Default lit on a base component and inherits the parent material on a placement. A placement can explicitly select Default lit with `materialId: 0`.

```json
{
  "geometry": {
    "type": "box",
    "width": 1,
    "height": 1,
    "depth": 1,
    "bevelRadius": 0,
    "bevelSegments": 3
  },
  "castShadows": true
}
```

[MeshProps](../src/Renderer/Properties/MeshProps.ts) tracks individual fields. A width override stores only `{"geometry":{"width":4}}`. Validate individual overrides as sparse values, then check the complete merged definition with the [box resolver](../src/Renderer/Drawables/Shapes/BoxDefinition.ts) before accepting changes. Preserve the requested radius and segment count in authored data.

[MeshRuntime](../src/Renderer/MeshRuntime.ts) keeps an immutable effective geometry snapshot per placement. It limits the radius and uses one canonical segment count for flat boxes. Equivalent edits keep the current snapshot and skip geometry notifications. [Placement state](../src/Renderer/MeshPlacementRuntime.ts) handles material and shadow changes independently for both Cube and Mesh. Runtime writes leave authored descriptors unchanged. No GPU allocations, render-loop property traversal or database operations are required by these classes.

The existing `ComponentType.Mesh` name also appears in legacy model code. Scene loading and creation remain disabled for procedural Mesh at this stage. Keep Cube supported, defer conversion and leave Mesh animation channels and script bindings for separate work.

**Verification.** Run `npm run test:properties` for schema and type checks, `npm run test:scene-history` for [descriptor, inheritance and runtime checks](../tests/scene-history/scene-history.test.cjs), and `npm run test:rendering` for existing Cube and box regressions.

<a id="m241"></a>
#### M2.4.1 — Shared procedural geometry

Completed 2026-12-17. [GeometryManager](../src/Renderer/GeometryManager.ts) caches each active geometry definition on the current device. The key uses shape type, exact dimensions, effective radius and effective segment count in a fixed order. The [box resolver](../src/Renderer/Drawables/Shapes/BoxDefinition.ts) limits the radius and maps flat boxes to one segment for both the runtime and cache. Cube uses a precomputed unit-box key. The renderer reads the acquired batch directly during steady frames.

Default placements share a batch. Independent material batches share the CPU surface and four geometry buffers while owning their instance buffers. The last lease immediately evicts its entry. Acquire the replacement before releasing a previous lease so a failed allocation leaves the previous resource usable. Device invalidation detaches all affected entries before notifying callers. A callback can acquire replacement geometry without a stale release evicting it.

**Verification.** Run `npm run test:rendering` or `npm run bench:geometry`. The [mixed fixture](../tests/rendering/geometry.mjs) checks equivalent Cube and Mesh definitions, clamped radii, distinct dimensions one floating-point step apart, independent batches, eviction and reacquisition. Seven distinct definitions and one rebuild after eviction produced eight builds, 32 geometry buffers, 53,584 bytes and zero subsequent geometry writes. Both frames drew the same rounded mesh. The 64-cube baseline retained one build, four geometry buffers totaling 1,032 bytes and one default draw. The [lifetime fixture](../tests/rendering/geometry-lifetime.mjs) released all 98 tracked original-device buffers exactly once across allocation failures, material changes, removal, device replacement and reacquisition.

The tests acquire procedural geometry directly. M2.4.3 covers scene binding. M5 will measure whether retaining unused resources improves interactive editing.

<a id="m242"></a>
#### M2.4.2 — Server validation, serialization and persistence

Completed 2026-12-17. The local database audit found no existing Mesh components or Mesh prefab overrides. The editor and server use the existing component and override JSON storage without a migration. Unrecognized imported-model fields and unsupported shape types are rejected. An empty definition selects the unit box defaults.

[SceneObject](../src/Scene/Types/SceneObject.ts) loads stored Mesh data into [MeshProps](../src/Renderer/Properties/MeshProps.ts). Full descriptors serialize authored geometry, material and shadow values through the schema. Sparse descriptors include only overridden fields, including an explicit material ID of zero. Resolved radii, runtime changes, errors and GPU resources stay out of storage.

The sibling game-server service `app/services/Meshes.ts` checks component creation, presence changes, whole and grouped property edits, prefab operations and subtree restoration. The existing asset checks verify material references. Changes to geometry overrides use the base geometry plus each inner prefab layer and the proposed local fields. Validate the combined geometry after merging all changes. Keep the server rules aligned with [BoxDefinition](../src/Renderer/Drawables/Shapes/BoxDefinition.ts) when adding shapes or changing precision limits.

**Conflict handling.** A parent edit can invalidate a descendant's effective geometry. Keep the descendant's authored fields for repair, expose `geometryError` and retain the last valid runtime geometry. When reopening, the last valid inherited geometry provides the fallback. Reverts and unrelated placement changes remain available. A valid correction clears the error. M2.4.3 renders the fallback and M2.4.4 displays validation feedback.

**Verification.** Run `npm run test:scene-history` with the matching game-server checkout. The [integration tests](../tests/scene-history/scene-history.test.cjs) use temporary PostgreSQL data to compare editor and server validation, verify stale and invalid writes leave saved values intact, reopen authored settings, restore components and subtrees, and exercise nested prefab edits, transfer, apply, undo, redo and conflict repair.

<a id="m243"></a>
#### M2.4.3 — Scene rendering and replacement

Completed 2026-12-17. [SceneNode](../src/Scene/Types/SceneNode.ts) uses one [MeshBinding](../src/Renderer/MeshBinding.ts) for either a legacy Cube or a procedural Mesh. The editor and server reject combining both on one object. The server locks the object during additions so concurrent requests cannot bypass this rule. Separate child objects can each render a shape.

Geometry and material changes prepare a replacement while the current drawable remains visible. Only the latest request can install its drawable. Failed replacements retain the previous drawable. Rendering, triangle picking, outlines and shadows use the same geometry. World bounds project the local bounding box through the world transform and update when the geometry or transform changes. These bounds can be conservative for rotated rounded boxes.

Instances share geometry buffers and maintain independent runtime material parameters and shadow flags. Runtime reset restores authored settings. No geometry lookup or property resolution is needed per frame for unchanged geometry. M2.4.4 adds creation and inspector controls.

**Verification.** Run `npm run test:scene-history`, `npm run test:rendering` and `npm run test:inspector-saved` with the matching game-server checkout. Coverage includes concurrent additions, transformed bounds, failed and superseded replacements, live material uploads, saved prefab sharing, picking through a cut corner, outline and shadow changes, and buffer release.

<a id="m244"></a>
#### M2.4.4 — Box creation and Mesh inspector

Completed 2026-12-17. **Create Box** replaces **Create cube** in the scene toolbar. It creates and selects a unit box under the selection or scene root. Existing Cubes retain their inspector and data. **Add Component → Mesh** adds the same defaults to an eligible object. A Cube blocks this command and a Mesh already on the object is omitted from the menu.

The [Mesh inspector](../src/Inspector/Mesh.tsx) initially displayed Box as the only shape. M3.2 enables the selector. Edit Width, Height and Depth in local units. Bevel Radius preserves the requested value and shows the effective radius and limiting dimensions when constrained. Zero radius disables Bevel Segments while retaining its authored count. Material and Cast Shadows use the existing property controls.

M2.4.4 initially used deferred property edits. Enter or blur commits a valid value. Escape or an invalid draft restores the previous value. Validation uses the box resolver, reports invalid combinations inline and keeps the previous drawable visible. M2.4.5 adds continuous geometry previews.

**Verification.** Run `npm run test:inspector-saved` with the matching game-server checkout. The [browser test](../tests/inspector/mesh.jsx) covers creation, the legacy Cube restriction, constrained and restored radii, segment retention, invalid input, shadows, save and reopen, removal, re-addition and undo.

<a id="m245"></a>
#### M2.4.5 — Live Mesh editing and prefab history

Completed 2026-12-17. [Mesh numeric fields](../src/Inspector/Mesh.tsx) use the existing live property edit session. Each valid value updates the selected placement immediately. Incomplete or invalid text keeps the last valid preview visible and blocks saving that draft, including through a history command. Correcting the text resumes the same edit. Enter or blur commits a valid change in one save and one undo entry. Escape or ending an invalid edit restores the starting value and override membership. Cancelling a repair also restores the geometry that was visible before the repair.

The inspector shows pending overrides in blue and enables Undo during a changed preview. Each dimension, bevel setting, material and shadow flag has its own override. A constrained radius remains derived. For example, setting Height to 0.4 on a placement inheriting a radius of 0.25 gives an effective radius of 0.2. Only Height becomes a local override. A flat box keeps its segment count and the label still offers Apply and Revert for a local segment override.

**Verification.** Run `npm run test:inspector-saved`, `npm run test:inspector` and `npm run test:scene-history`. The [browser checks](../tests/inspector/mesh.jsx) exercise live bounds, shared geometry, cancellation, invalid drafts, sparse saved overrides, label actions and history. The [scene history tests](../tests/scene-history/scene-history.test.cjs) check write counts, nested material overrides, invalid input during Undo and cancellation of a precision repair. M2.4.6 covers repeated edits and resource lifetime.

<a id="m246"></a>
#### M2.4.6 — Integration and geometry lifetime verification

Completed 2026-12-17. The [saved WebGPU fixture](../tests/rendering/saved-geometry.mjs) recreates the renderer on the same device and runs the [Mesh stress test](../tests/rendering/mesh-stress.mjs) against temporary PostgreSQL data. Each of 100 Rack placements contains a Panel with radius 0.25 and three bevel segments. The fixture drives the inspector property targets and the production save queue.

| Workload | Observed result |
| --- | --- |
| Open 100 identical nested panels | One geometry, four geometry buffers, three instance buffers and one main draw |
| Ten stationary frames, ten navigation frames and ten material and shadow changes | Zero extra geometry builds or uploads |
| Increase the requested radius 100 times after reaching the maximum | No additional builds. Cancel returned to the original shared batch. |
| Preview 300 distinct widths, waiting for every fifth replacement | 300 builds and 1,200 geometry buffers allocated cumulatively. One undo entry. Unchanged siblings retained the original batch. |
| Undo, redo and transfer the width to Rack | Undo reused the shared original. Transfer converged on one geometry. Undo and redo restored the expected inheritance. |
| Reopen 20 times, alternating Revert and a new width edit | Each load restored the preceding saved values. Every close left zero tracked geometry and instance buffers. |

The Mesh workload recorded 345 builds, 3,077,616 bytes uploaded at creation and zero subsequent geometry writes. The 300 previews took 359 ms in one local headless Chrome run on macOS arm64. This includes asynchronous waits. Timing is informational. The assertions check work counts and ownership. After a replacement request returned, at most three geometries remained held across all placements (shared original, visible edit and pending edit). The probe counts explicit buffer destruction and excludes renderer initialization, driver memory and unrelated allocations. M5 will evaluate caching against these measurements.

**Failure recovery.** The [lifetime fixture](../tests/rendering/geometry-lifetime.mjs) injects allocation failures, delayed and rejected material requests, device replacement with a pending edit and device loss. A recovered binding previously left a stale scene warning. The scene now tracks failures by placement and removes each warning on successful replacement or disposal. Unrelated hierarchy errors survive recovery. Device replacement verifies fresh acquisition and stale request rejection. Full renderer recovery after device loss is outside this check.

**Cube compatibility.** A read-only check of The Music Room at 1400 × 1050 in Reference Photo Output found zero differing pixels against the M1.4 capture. The 331 Cube placements shared one geometry (1,032 bytes) and used 331 batches with 24 materials. Picking hit the Inlaid top. The count and checksum of 706 stored component rows, including their row versions, matched before and after. The automated fixture separately verifies 100 Cube reloads and checks the source Cube row.

**Verification.** Run `npm run test:inspector-saved`, `npm run test:rendering`, `npm run test:scene-history` and `npm run test:inspector`. The local Music Room comparison requires the saved M1.4 reference capture and is separate from these tests. M2.5 covers visual evaluation under grazing light.

<a id="m25"></a>
### M2.5 — Bevels under grazing light

Completed 2026-12-17. **Keep three segments as the default.** Use one for a deliberate chamfer, six for broad curves and twelve for close views where a six-segment silhouette still looks angular.

**Review in the editor.** Open **Mesh and Geometry Showcase** (local project 13). Each numbered folder contains five independent scenes. Select **Output** at **4:3** to use the saved Studio camera. Compare the flat control with the chamfer and the 3, 6 and 12 segment versions. Expand **Turntable** to select the subject. Only its bevel changes between views. Each series uses the same camera, lights, material, outer dimensions and support geometry. The project is separate from The Music Room.

[Full comparison](mesh-comparisons/overview.webp) · [Enlarged corners](mesh-comparisons/corners.webp)

![Four rows comparing the same tabletop, piano panel, cushion and UV checker at five bevel settings](mesh-comparisons/overview.webp)

| Subject | Dimensions (width × height × depth) | Radius | Observations |
| --- | --- | --- | --- |
| Walnut tabletop | 4 × 0.125 × 2.5 | 0.055 | Three segments soften the thin edge and preserve the flat top. Six improve the near corner slightly. The wood grain changes direction abruptly at the end. |
| Piano panel | 3.4 × 1.35 × 0.22 | 0.065 | The chamfer gives a distinct planar highlight. Three segments produce a continuous highlight. At six and twelve the profile looks nearly identical at this distance. |
| Sofa cushion | 3.2 × 0.68 × 2.15 | 0.32 | The three-segment silhouette has visible flat sections. Six smooth the broad curve considerably. Twelve help in close-up. Fabric compression and folds need additional modeling. |
| UV orientation | 2.8 × 1.45 × 2.1 | 0.42 | The arrow and colored registration marks retain their orientation on the visible flat faces. Checker squares stretch and break at the corner projection boundaries at every rounded setting. |

![Fixed corner crops showing edge highlights, silhouette faceting and the checker seam](mesh-comparisons/corners.webp)

**Remaining limitations.** No cracks or unintended shading discontinuities were visible on the rounded panels. The current lit shader uses fixed Blinn–Phong highlights, so the piano comparison cannot establish lacquer reflection quality. The checker seam is conspicuous on strongly patterned surfaces. Evaluate continuous UV layouts or triplanar mapping before using patterned upholstery in M6. Increasing the segment count alone does not repair texture continuity. These results leave the box generator and existing UV conventions unchanged.

**Geometry cost per distinct subject.** These counts exclude materials, instance data and supporting objects. The selected radii leave all six flat regions intact. Collapsed regions have different costs.

| Profile | Vertices | Triangles | Geometry bytes |
| --- | ---: | ---: | ---: |
| Flat | 24 | 12 | 1,032 |
| Chamfer | 96 | 44 | 4,104 |
| 3 segments | 200 | 156 | 8,936 |
| 6 segments | 416 | 444 | 19,304 |
| 12 segments | 1,064 | 1,452 | 51,272 |

**Verification.** Run `npm run test:bevels` or the full `npm run test:rendering` suite in WebGPU Chrome. The [studio fixture](../tests/rendering/showcase/studio.mjs) reproduces the scenes without database access. The [render checks](../tests/rendering/showcase/visual.mjs) verify geometry counts, visible changes between successive variants, marker orientation on three faces and WebGPU validation. Inspect the images for seam placement and highlight quality. Use `npm run test:bevels -- --capture` to regenerate both sheets. The local review also reopened all 20 saved scenes through the editor API. Each 1200 × 900 render matched its fixture pixel for pixel before WebP encoding. That database comparison was a one-time check.

<a id="m3"></a>
## M3 — Cylinder, cone, sphere and capsule

- [x] [M3.0 — Shape registration and replacement](#m30)
- [x] [M3.1 — Shared rotational geometry and generator tests](#m31)
- [x] [M3.2 — Cylinder authoring and rendering](#m32)
- [x] [M3.2.1 — Cylinder rim bevels](#m321)
- [x] [M3.3 — Cone and frustum](#m33)
- [x] [M3.4 — Sphere](#m34)
- [x] [M3.5 — Capsule](#m35)
- [x] [M3.6 — Visual, persistence and performance checks](#m36)

<a id="m30"></a>
### M3.0 — Shape registration and replacement

Completed 2026-12-17. At this stage Box was the only production shape. M3.2 enables the [Mesh Inspector](../src/Inspector/Mesh.tsx) selector. Existing Boxes and legacy Cubes need no migration.

- Register defaults, resolution and CPU generation in [ShapeDefinitions](../src/Renderer/Drawables/Shapes/ShapeDefinitions.ts). The [registry](../src/Renderer/Drawables/Shapes/ShapeRegistry.ts) derives the geometry type and dispatches by shape. Cache keys use the shape ID and effective parameter values in declaration order. Resolution and lookup run on geometry changes or acquisition. Steady frames use the existing batch.
- Add editable paths to the [Mesh schema](../src/Properties/Mesh.ts), controls to the Inspector and matching validation to `game-server/app/services/MeshShapes.ts`. Keep the two catalogs in sync. Validate complete geometry after merging sparse values and reject inactive parameters. Missing base types still default to Box.
- Changing Shape replaces the geometry group with the new defaults, including any parameters with matching names. Transform, material and shadow settings stay intact. One Undo restores the previous authored group, including any omitted defaults.
- A prefab override with a type owns the entire shape. Apply and Revert act on the group. An override without a type inherits its shape and keeps independent parameter edits. The server checks affected enclosing scenes in the same transaction. If an inherited parameter would become invalid, the save fails with the scene and instance identified. Repair or revert that override first.

**Verification.** Run `npm run test:properties`, `npm run test:scene-history`, `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering`. The [history suite](../tests/scene-history/scene-history.test.cjs) retains a local test shape with a different Height default for dispatch checks. M3.2 replaced the temporary server fixture with production Cylinder data for reload, undo, redo, nested Apply and Revert, and rejection of incompatible overrides in closed scenes.

<a id="m31"></a>
### M3.1 — Shared rotational geometry and generator tests

Completed 2026-12-17. The [revolve generator](../src/Renderer/Drawables/Shapes/revolve.ts) accepts a bottom-to-top profile of local Y coordinates and radii. It centers the height on the origin and samples one circle per build. The default is 32 radial segments, with integers from 3 through 512 supported. Bounds follow the actual sampled vertices, so some segment counts miss the full diameter along one or both horizontal axes.

- Positive-radius rings share vertices across smooth joins. Straight sections use the profile slope. Smooth joins bisect the neighboring unit normals unless the caller supplies an analytic radial and vertical normal. A sharp join generates separate rings at the same positions.
- U starts at −Z, passes through −X, +Z and +X, and repeats the first sample exactly. V follows distance along the profile from 0 at the top to 1 at the bottom. Each zero-radius endpoint emits one triangle per wedge with a midpoint U. Cone tips use the wedge direction. Sphere and capsule profiles supply vertical pole normals.
- Top and bottom caps default to enabled and can be omitted independently. Each nonzero capped end has a separate rim and center, flat normals and planar UVs. Open ends retain existing back-face culling.
- At M3.1 heights had to increase strictly. [M4.2](#m42) adds horizontal steps. Only endpoints may touch the axis. Reject collapsed float32 heights, tapers, angular spacing and side UV intervals. Equal-radius bands must use identical radii.
- The generator calculates exact vertex and index capacities before allocating geometry buffers. A closed 32-segment cylinder uses 132 vertices and 384 indices. A capped cone at the same detail uses 98 vertices and 192 indices. Both use 16-bit indices. M3.2 registers the first rotational shape and connects it to the existing cache, Inspector and persistence paths.

**Verification.** Run `npm run bench:geometry` or `npm run test:rendering`. The [rotational geometry checks](../tests/rendering/revolve.mjs) weld exact stored positions to check edge pairing and count intentional openings. They check winding, UV orientation, tip and pole topology, normals, picking, bounds, the 32-bit index transition and invalid inputs. The production sphere and capsule exercise the profile contract.

<a id="m32"></a>
### M3.2 — Cylinder authoring and rendering

Completed 2026-12-17. Choose **Add scene item → Create Cylinder** to create and select a cylinder under the selection or scene root. Alternatively, change **Mesh → Shape** between Box and Cylinder. Each switch resets geometry to the new defaults in one undoable edit. Transform, material and Cast Shadows stay intact.

| Inspector field | Stored key | Default | Valid input |
| --- | --- | --- | --- |
| Radius | `radius` | 0.5 | Positive, with enough float32 precision for the radial detail |
| Height | `height` | 1 | Positive, with a representable half-height |
| Radial Segments | `radialSegments` | 32 | Integer from 3 to 512 |
| Top Cap | `capTop` | true | Boolean |
| Bottom Cap | `capBottom` | true | Boolean |

The [cylinder definition](../src/Renderer/Drawables/Shapes/cylinder.ts) uses two equal-radius rings around local Y. Removing a cap leaves that end open. Back-face culling follows the material. The [Inspector](../src/Inspector/Mesh.tsx) and server validate numbers and booleans by field. Complete descriptors contain the active shape's fields. A sparse cap override can explicitly store false. No scene migration is required.

**Verification.** Run `npm run test:properties`, `npm run test:scene-history`, `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering`. The [saved Inspector checks](../tests/inspector/mesh.jsx) cover creation, live editing, cancellation, shape switching and reload. [Saved rendering checks](../tests/rendering/saved-geometry.mjs) cover picking under mirrored nonuniform scale, outlines, shadows and resource release. Two matching cylinders shared one batch and four geometry buffers with no rebuilds on subsequent frames. Opening one bottom cap reduced its index count from 384 to 288. The [studio check](../tests/rendering/showcase/visual.mjs) verifies texture orientation on the side and top cap using a lit material.

<a id="m321"></a>
### M3.2.1 — Cylinder rim bevels

Completed 2026-12-17. In **Mesh → Cylinder**, set **Bevel Radius** in local units and **Bevel Segments** from 1 to 64. Existing cylinders default to zero radius and three segments. The fields use the same stored paths and prefab behavior as Box. One segment produces a chamfer with sharp edges. Higher counts sample a quarter circle with analytic normals tangent to the wall and cap.

| Capped ends | Maximum effective bevel radius |
| --- | --- |
| Both | Smaller of the cylinder radius and half the height |
| One | Smaller of the cylinder radius and the full height |
| Neither | Zero. Both openings retain the full cylinder radius. |

The [Inspector](../src/Inspector/Mesh.tsx) displays the requested values and explains any limit. Resizing or changing caps recomputes the effective radius. With both ends open the controls are disabled unless the requested values need repair before restoring a cap. A zero effective radius uses the original straight cylinder and one canonical detail value for caching.

The [generator](../src/Renderer/Drawables/Shapes/cylinder.ts) omits a vanished straight wall and uses a shared ring at the join, split for a sharp chamfer. When a cap shrinks to zero radius it becomes a pole. The side UVs span the complete profile including the rims. Each remaining flat cap maps its own diameter to the texture. The editor and server reject positive intervals that would lose float32 precision, using a conservative margin at the arc tangents and on very short walls.

**Verification.** Run `npm run test:rendering`, `npm run test:scene-history` and `npm run test:inspector-saved`. The [geometry checks](../tests/rendering/revolve.mjs) cover all cap combinations, wall and cap collapse, exact edge pairing, normals, UVs, picking and the 32-bit index transition. At 512 radial segments and 64 segments per rim, a closed cylinder with a straight wall and flat caps uses 67,716 vertices. [Cache checks](../tests/rendering/geometry.mjs) compare clamped and inactive settings. The [lit studio](../tests/rendering/showcase/visual.mjs) checks UV orientation before and after beveling. History and Inspector checks cover live preview, cancellation, reopening, cap changes and nested prefab overrides.

<a id="m33"></a>
### M3.3 — Cone and frustum

Completed 2026-12-17. Choose **Add scene item → Create Cone** or select **Cone** in the Mesh Inspector. The [Cone definition](../src/Renderer/Drawables/Shapes/cone.ts) covers both pointed and truncated cones. Changing a radius preserves the other parameters and supports live preview, cancellation and undo.

| Property | Stored key | Default | Behavior |
| --- | --- | --- | --- |
| Top Radius | `topRadius` | 0 | Zero makes a tip at +Y |
| Bottom Radius | `bottomRadius` | 0.5 | Zero makes a tip at −Y |
| Height | `height` | 1 | Positive full height centered on local Y |
| Radial Segments | `radialSegments` | 32 | Integer from 3 to 512 |
| Top Cap, Bottom Cap | `capTop`, `capBottom` | Both enabled | Each cap closes its own nonzero ring |

For a lampshade, set **Top Radius** to 0.25 and turn off both caps. A material with back-face culling hides the inside faces. Equal radii give straight sides. Use Cylinder for rim bevels. To invert a pointed cone, increase Top Radius before setting Bottom Radius to zero. Both radii cannot be zero. The editor and server also reject negative radii, unrepresentable dimensions and distinct radii that collapse to one float32 value.

A tip disables the corresponding cap checkbox. The saved preference returns when that end expands. The runtime ignores that cap while its radius is zero, so toggling the inherited preference alone incurs no geometry rebuild. The shared rotational generator emits one triangle per wedge at the tip. At 32 segments a default capped cone has 98 vertices and 64 triangles. An open frustum has 66 vertices and 64 triangles.

**Verification.** Run `npm run test:properties`, `npm run test:scene-history`, `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering`. The [Inspector checks](../tests/inspector/mesh.jsx) cover creation, shape changes, tip controls, cancellation, undo and open frustum reload. [History checks](../tests/scene-history/scene-history.test.cjs) cover validation, independent cap overrides, Apply, Revert and replay. [Topology checks](../tests/rendering/revolve.mjs) cover both tip orientations, taper directions, equal radii and all cap combinations. [Saved rendering](../tests/rendering/saved-geometry.mjs) checks mirrored nonuniform scale, picking, shadows, outlines and resource sharing. The [lit studio](../tests/rendering/showcase/visual.mjs) checks texture orientation on a cone and on open and capped frustums.

<a id="m34"></a>
### M3.4 — Sphere

Completed 2026-12-17. Choose **Add scene item → Create Sphere** or **Mesh → Shape → Sphere**. The sphere is centered on the local origin with poles on Y. A shape switch preserves material, shadow settings and transform. Undo restores the previous geometry.

| Property | Stored key | Default | Valid input |
| --- | --- | --- | --- |
| Radius | `radius` | 0.5 | Positive and representable at the selected detail |
| Radial Segments | `radialSegments` | 32 | 3–512 integer wedges around Y |
| Vertical Segments | `verticalSegments` | 16 | 2–256 integer intervals from pole to pole |

The [generator](../src/Renderer/Drawables/Shapes/sphere.ts) mirrors latitude samples and supplies radial unit normals to the shared rotational generator. Each pole uses one triangle per wedge and a separate midpoint U coordinate per tip. The texture seam is at −Z, with V running from 0 at the north pole to 1 at the south pole. An odd vertical count places two equal-radius rings on either side of the equator. Bounds follow the sampled mesh, so the horizontal span can be less than the diameter. Editor and server validation guard against float32 collapse near the poles.

The default sphere uses 559 vertices and 960 triangles. Maximum detail uses 131,839 vertices and 32-bit indices. Matching placements share geometry. Editing the radius or either segment count selects a new cache entry without changing the other placements.

**Verification.** Run `npm run test:properties`, `npm run test:scene-history`, `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering`. [Topology checks](../tests/rendering/revolve.mjs) cover odd and even detail, pole UVs, winding, edge pairing, normals, precision, picking and index width. [Saved rendering](../tests/rendering/saved-geometry.mjs) checks shared buffers, mirrored nonuniform scale, outlines and shadows. The [lit studio](../tests/rendering/showcase/visual.mjs) verifies texture orientation. [Inspector](../tests/inspector/mesh.jsx) and [history checks](../tests/scene-history/scene-history.test.cjs) cover creation, live preview, cancellation, reload, prefab conflicts, Apply, Revert and undo/redo.

<a id="m35"></a>
### M3.5 — Capsule

Completed 2026-12-17. Choose **Add scene item → Create Capsule** or **Mesh → Shape → Capsule**. The capsule is centered at the local origin along Y. Rotate the object to lay a bolster on its side.

| Field | Default | Meaning |
| --- | --- | --- |
| Radius | 0.5 | Positive radius shared by both ends and the straight wall |
| Height | 2 | Positive tip-to-tip distance including both ends |
| Radial Segments | 32 | 3–512 wedges around Y |
| Hemisphere Segments | 8 | 1–128 bands from the pole to the wall on each end |

The [generator](../src/Renderer/Drawables/Shapes/capsule.ts) shares the sphere's latitude samples and normals. One straight band connects the two ends. The seam lies at −Z and V follows distance down the profile. At or below the diameter the ends share one equator and produce a sphere. The Inspector shows the effective height when constrained. Reducing Radius restores the requested height once it fits. The editor and server reject dimensions that would lose wall or pole detail at float32 precision.

The default capsule has 592 vertices and 1,024 triangles. Maximum detail with a straight wall uses 132,352 vertices and 32-bit indices. Capsules with the same effective dimensions and detail share buffers. Saving a sparse Mesh and undoing edits use the selected shape's default height.

**Verification.** Run `npm run test:properties`, `npm run test:scene-history`, `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering`. Coverage includes live edits, saved height recovery, prefab Apply and Revert, sphere equivalence, winding, normals, picking, lit texture orientation, mirrored transforms, shadows, outlines and buffer reuse.

<a id="m36"></a>
### M3.6 — Visual, persistence and performance checks

Completed 2026-12-17. The [studio](../tests/rendering/showcase/visual.mjs) renders each shape under a parent scaled by (1.25, 1, 0.8), then reflects that parent across X. The camera, lights and material stay fixed. The [five test meshes](../tests/rendering/showcase/studio.mjs) use 32 radial segments, three cylinder bevel segments, 16 sphere vertical segments and eight segments per capsule end.

![Marked checker on a cylinder, cone, open frustum, sphere and capsule before and after reflecting their parent](mesh-comparisons/rotations.webp)

**Visual review.** The texture arrow reverses with the reflection. Exterior faces remain visible, highlights stay on the lit side and the open frustum has no lid. Back-face culling hides its inner wall. No cracks appeared on closed surfaces. The checker narrows near the cone tip and poles as the circumference shrinks. The studio checks the projected red and cyan markers in all ten views. A separate lighting test compares a short frustum stretched to twice its height with one generated at the final dimensions.

**Renderer corrections.** The first mirrored test exposed reversed face culling. The [render pass](../src/Renderer/RenderPasses/RenderPass.ts) now checks the sign of each instance's world determinant. Lit or culled meshes have a second pipeline with clockwise front faces, compiled alongside the original. Lit materials need correct facing even when both sides are visible. Contiguous instances with the same winding draw together using the original buffers and instance order. The [mesh shader](../src/Renderer/shaders/vertex/meshVertex.ts) uses the existing inverse model matrix to transform normals by the inverse transpose before applying the view transform.

**Persistence and cost.** The [saved fixture](../tests/inspector/saved.mjs) writes the five Mesh components through the API and places their containing prefab 20 times in a temporary database. The [stress test](../tests/rendering/mesh-stress.mjs) changes all five radial counts in one placement to 48. After reopening, only those five meshes have overrides. The other 95 retain 32 segments. Both closes release all tracked geometry and instance buffers.

| 100 mesh instances | Distinct geometries | Live geometry / instance buffers | Main mesh draws per frame |
| --- | ---: | ---: | ---: |
| Regular or all mirrored | 5 | 20 / 15 | 5 |
| Middle ten prefab placements mirrored | 5 | 20 / 15 | 15 |
| One placement edited, uniform winding, including reopen | 10 | 40 / 30 | 10 |

Initial loading generated five meshes and uploaded 81,544 geometry bytes. Twenty warm frames and both reflection changes added zero builds, allocations or writes to geometry buffers. A local run averaged about 1.4 ms per warm frame at 320 × 200 in headless Chrome 159 with WebGPU, including transform updates and waiting for submitted work. Timing is informational. The test enforces counts and bytes. Draw counts exclude shadow and outline passes. Alternating winding can cost one draw per instance. Evaluate grouping opaque instances by winding in M5 if this pattern is common. Preserve transparency order and shadow ranges.

**Verification.** Run `npm run test:rendering` for topology, GPU lifetime and visual checks, `npm run test:inspector-saved` for database and sharing checks, and `npm run test:scene-history` for prefab editing and replay. Regenerate the sheet with `npm run test:bevels -- --capture-rotations`.

### M3 acceptance summary

| Shape | Parameters | Music Room use |
| --- | --- | --- |
| Cylinder | Radius, height, radial segments, caps, optional rim bevel | Music stand, lamp stem and piano pedals |
| Cone or frustum | Top and bottom radii, height, radial segments, independent caps | Tapered lampshade and vase |
| Sphere | Radius, radial and vertical segments | Finials and decorative details |
| Capsule | Radius, total height, radial and hemisphere segments | Bolsters and rounded handles |

- [x] Share the cylinder and frustum generator. Handle zero-radius tips, caps, smooth sides, UV seams and poles explicitly.
- [x] Define minimum detail levels, the capsule height limit and the behavior of open surfaces under back-face culling.
- [x] Reuse M2's authoring and persistence workflow. Exercise every shape with a textured material, nonuniform scale and a mirrored parent.

**Acceptance.** Each shape has predictable bounds, finite normals and valid indices. Closed shapes have no visible gaps or zero-area triangles. Open lampshades retain their intended openings. All types survive save, reload and prefab duplication.

<a id="m4"></a>
## M4 — Profiles and lathe geometry

Choose **Lathe** in the Mesh shape selector. A profile describes the silhouette of a turned object. Each point gives the distance from the local Y axis at a height. Revolving the straight segments between points produces the surface.

- [x] [M4.0 — Profile model, constraints and architecture](#m40)
- [x] [M4.1 — Structured Mesh properties and cache identity](#m41)
- [x] [M4.2 — Lathe geometry](#m42)
- [x] [M4.3 — Registration and persistence](#m43)
- [x] **M4.4 — Numeric Inspector**
  - [x] [M4.4.0 — Profile table, radial segments and caps](#m440)
  - [x] [M4.4.1 — Point editing](#m441)
  - [x] [M4.4.2 — List operations](#m442)
  - [x] [M4.4.3 — Draft correction](#m443)
  - [x] [M4.4.4 — Inspector integration and accessibility](#m444)
- [x] [M4.5 — Editing and inheritance checks](#m45)
- [x] [M4.6 — Visual and performance checks](#m46)

**M4 acceptance.** Four identical legs share geometry. Editing one placement leaves the other three unchanged. Undo or Revert rejoins the original resource while the other placements hold it. The vase shades continuously across the rotational seam. Both examples survive save and reload.

<a id="m40"></a>
### M4.0 — Profile model, constraints and architecture

Completed 2026-12-17. This milestone defines the contract for M4.1–M4.6. Lathe became available in [M4.3](#m43).

#### Authored geometry

The following `Mesh.geometry` value is the default Lathe. It produces a closed cylinder one unit tall and one unit across. The points remain editable as a Lathe.

```json
{
  "type": "lathe",
  "profile": [
    { "radius": 0.5, "height": 0, "sharp": false },
    { "radius": 0.5, "height": 1, "sharp": false }
  ],
  "radialSegments": 32,
  "capBottom": true,
  "capTop": true
}
```

- Store an ordered array of 2–256 complete points. Each point has exactly the three fields shown. Radius and height are finite numbers in scene units. Sharp is a boolean. Reject unknown fields, partial points and sparse arrays. The 256-point limit applies to authored Lathe profiles only.
- Height is an absolute coordinate along the profile. Negative heights are valid. Preserve authored coordinates on save. For rendering, subtract the first height and half the total span so the mesh is centered on local Y, consistent with [M3.1](#m31). Moving all heights by the same amount leaves the surface in place. Use Transform to move the object.
- Use 3–512 integer radial segments. Each positive-radius end has an independent flat cap option. At zero radius, disable the corresponding checkbox and retain its authored preference for later edits. A pointed end needs no disk.
- Sharp applies at interior joins. A sharp join splits normals on either side of a ring. A smooth join blends adjacent surface normals while the silhouette remains piecewise linear. Ignore endpoint Sharp values during generation and retain them if a point becomes interior again.

#### Valid profiles and feedback

| Case | Decision |
| --- | --- |
| Point order | Read bottom to top. Heights may stay equal or increase. The last height must exceed the first. Never silently sort points. |
| Axis contact | Radii must be nonnegative. Only the first and last points may have radius zero. Each segment needs at least one positive radius. |
| Horizontal step | Equal heights with different radii form an annular ledge. At a single height, radial travel must stay in one direction. Reject coincident neighbors and any backtracking that retraces the surface. |
| End overlap | A bottom cap overlaps an inward first step. A top cap overlaps an outward last step. Reject these combinations and suggest opening that end or moving the step. |
| Precision | Reject nonfinite spans, distinct heights or radii that collapse within a segment at float32 precision, lost UV intervals and geometry beyond allocation limits. An intentional equal-height step is valid. |
| Invalid edit | Identify the point or pair by visible row number, explain the constraint and suggest a correction. Keep the last valid surface visible. Invalid drafts cannot replace saved data or create history entries. |

For example, the ordered pairs `(radius, height)` in `(0.15, 0), (0.15, 0.6), (0.25, 0.6), (0.25, 1)` create an outward collar. Mark both middle points sharp for crisp edges. The horizontal band faces down. Reversing the radial change makes an upward-facing shelf. Include the width of the step in profile distance for V. Preserve the −Z seam, split pole UVs and planar cap UVs from M3.

These rules prevent profile crossings by disallowing downward travel and overlapping horizontal segments. M4 supports an open vase with a single wall. A return path down the inside for physical wall thickness, curved segments and a graphical profile editor are deferred.

#### Editing, inheritance and persistence

- Treat `Mesh.geometry.profile` as one atomic property. A placement inheriting a Lathe can override its whole ordered profile independently of radial segments and each cap. A placement that overrides Shape still owns the full geometry group under [M3.0](#m30). Point indices have no persistent identity.
- Insert between neighbors by interpolating both coordinates. Allow a new endpoint to extend the profile. Validate the complete result of insertion, removal or reordering, including newly interior axis points. Move entire point records together. Allow correcting heights in the draft before committing a reorder that would break height order.
- Use the existing Inspector gesture lifecycle. The first valid local change previews immediately, turns the inherited Profile label blue and enables Undo. Commit one history entry per gesture or list operation. Escape restores the prior profile and override state. Clicking the blue label offers Apply and Revert for the entire profile.
- Replace the array as a unit during inheritance, save and replay. An absent override inherits the profile. An empty array is invalid. Validate the merged geometry in the editor and server, including affected nested placements before committing an Apply. A failed save restores the confirmed state.

#### Runtime and verification boundaries

The [shape registry](../src/Renderer/Drawables/Shapes/ShapeDefinitions.ts) currently joins scalar values into keys. Arrays of objects can produce identical strings for different profiles. M4.1 must give structured values a deterministic representation and preserve existing scalar keys.

- Copy and freeze the point records and array at the authoring boundary. Keep history, prefab sources and renderer snapshots isolated from mutable Inspector drafts.
- Derive identity from the shape, radial count, effective caps and an ordered sequence of radius, centered height and effective sharpness. Use an unambiguous encoding with round-trip numeric precision. Ignore object field insertion order, inactive caps and endpoint sharpness. Keep material and transform outside geometry identity.
- Validate and compute identity when geometry changes or is acquired. Reuse the existing batch on steady frames. No per-frame profile traversal, serialization, inheritance resolution or geometry upload. Convert height to the generator's `y` coordinate at the geometry boundary.
- Keep the [Mesh schema](../src/Properties/Mesh.ts), [edit targets](../src/Properties/Editing.ts) and `game-server/app/services/MeshShapes.ts` in agreement. Test the same valid and invalid examples on both sides. Existing projects require no data migration.

**M4.0 review.** Checked the proposed contract against the current scalar registry, Mesh edit paths, server validator and [rotational generator](../src/Renderer/Drawables/Shapes/revolve.ts). The generator required strictly increasing heights at this stage. M4.1 and M4.2 address structured fields and horizontal steps respectively.

<a id="m41"></a>
### M4.1 — Structured Mesh properties and cache identity

Completed 2026-12-17. M4.1 used a test definition until the generator and production registration landed in M4.2 and M4.3.

- The [Mesh codec](../src/Properties/Mesh.ts) treats the ordered profile as a single collection of complete records. Each snapshot owns a frozen array and frozen points. [Mesh property wrappers](../src/Renderer/Properties/MeshProps.ts) observe replacements by reference so MobX preserves immutability. Existing non-Mesh properties keep their original observation behavior.
- [Profile validation](../src/Renderer/Drawables/Shapes/LatheDefinition.ts) checks standalone values without assuming inherited cap settings or radial resolution. A complete definition adds the selected resolution and cap overlap checks. The validator in `game-server/app/services/MeshShapes.ts` checks the same complete combinations. Both allow horizontal ledges. M4.2 adds generator support for those ledges.
- The [shape registry](../src/Renderer/Drawables/Shapes/ShapeDefinitions.ts) requires an explicit key function for structured defaults. The Lathe key encodes radial count, effective caps and ordered tuples of radius, centered height and interior sharpness. Translating every height equally, toggling sharpness at an endpoint or changing a cap at a pole preserves identity. Authored values survive these changes. Existing scalar shapes keep their original keys.

**Verification.** Run `npm run test:properties` and `npm run test:scene-history`. The [profile test](../tests/scene-history/scene-history.test.cjs) exercises the actual codec, property target, registry and runtime. The tests cover immutable defaults and snapshots, equivalent and distinct inputs, scalar keys, sparse overrides, malformed records, precision, axis contacts, horizontal steps and server parity. Reading unchanged runtime geometry 100 times produced zero additional key computations. M4.3 extended these checks to the registered shape. Run `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering` for compatibility with existing shapes.

<a id="m42"></a>
### M4.2 — Lathe geometry

Completed 2026-12-17. The [Lathe builder](../src/Renderer/Drawables/Shapes/lathe.ts) converts authored heights to local Y and ignores endpoint Sharp values. It uses the [shared rotational generator](../src/Renderer/Drawables/Shapes/revolve.ts). See [M4.3](#m43) for production registration.

- The editor and builder now use the same profile measurements and validity checks. Equal-height segments form horizontal bands. An increase in radius faces down, a decrease faces up. Consecutive steps at one height must continue in the same direction. Open the corresponding end before adding a step that would overlap its cap.
- Sharp joins duplicate a ring for independent normals. Smooth joins share vertices and bisect the neighboring normals. V follows profile distance including each horizontal width. A horizontal segment ending on the axis closes the surface with one triangle per wedge and no additional cap.
- Two distinct float32 radii can still project to identical X/Z positions at intermediate angles. The editor and server reserve a minimum horizontal width of twice the larger of the outer radius times 2⁻²³ and 2⁻¹⁴⁹ scene units. The check applies only to horizontal steps.

**Verification.** Run `npm run test:rendering` for the [rotational geometry checks](../tests/rendering/revolve.mjs) and M3 regressions. The default Lathe and a translated pointed profile match the existing Cylinder and Cone buffers. A stepped leg checks both shelf directions, sharp and smooth joins, UV distances, bounds and picking. A two-ended finial and an open vase check pole topology, seam normals and open boundaries. A capped 256-point profile with every interior join sharp and 512 radial segments uses 262,656 vertices, 262,144 triangles and 32-bit indices. Run `npm run test:scene-history` for editor and server validation parity.

<a id="m43"></a>
### M4.3 — Registration and persistence

Completed 2026-12-17. Choose **Add scene item → Create Lathe** or **Mesh → Shape → Lathe**. The default two-point profile looks like a closed cylinder. The initial read-only summary was replaced in [M4.4.0](#m440). Shape replacement keeps the material, shadow setting and transform. Undo restores the previous geometry.

The [editor catalog](../src/Renderer/Drawables/Shapes/ShapeDefinitions.ts) and `game-server/app/services/MeshShapes.ts` now register the same defaults. Existing scenes require no migration. A sparse placement can replace the whole profile while inheriting segments and caps. A typed override replaces the geometry group.

The server compares ordered point records by value. Changing only material or shadows leaves a previously saved profile alone. When a Lathe geometry edit would invalidate a nested placement, the transaction rolls back and identifies the conflicting scene and instance. For example, an inward first step conflicts with a descendant's closed bottom cap. Open or revert that cap before adding the step. Transfers validate both layers after the writes within the transaction. Existing invalid placements can still shed overrides during repair.

**Verification.** Run `npm run test:scene-history` for [nested profile conflicts](../tests/scene-history/scene-history.test.cjs), including Apply, transfer, Revert, replay and rollback. Run `npm run test:inspector-saved` for [creation, replacement and reload](../tests/inspector/mesh.jsx) and the [four-leg WebGPU fixture](../tests/rendering/saved-geometry.mjs). Four placements of a saved stepped profile shared one mesh and one draw. A profile override produced a second mesh only for the edited placement. Undo reused the original without rebuilding. Closing the scene released all tracked buffers.

<a id="m440"></a>
### M4.4.0 — Profile table, radial segments and caps

Completed 2026-12-17. Select a Lathe and click the point count to collapse or reopen the [profile table](../src/Inspector/LatheProfile.tsx). Rows show authored Radius and Height in bottom-to-top order. Sharp shows a dash at either endpoint. Click a row or use Up, Down, Home and End to select one. Selection and expansion stay local to the Inspector. Inline editing arrived in [M4.4.1](#m441).

[Radial Segments](../src/Inspector/Mesh.tsx) previews integer values from 3 through 512. Press Enter or leave the field to commit, or Escape to cancel. Top Cap and Bottom Cap retain their requested values at zero radius. An open cap that would overlap an end step stays disabled with an explanation. The blue Profile label still offers Apply and Revert for the whole profile when collapsed. Each cap and Radial Segments have separate overrides on an inherited Lathe.

**Verification.** Run `npm run test:inspector-saved` for [table navigation, shape history, preview cancellation, persistence and prefab controls](../tests/inspector/mesh.jsx).

<a id="m441"></a>
### M4.4.1 — Point editing

Completed 2026-12-17. Edit Radius or Height directly in the [profile table](../src/Inspector/LatheProfile.tsx). Each valid change previews the surface immediately. Enter or leaving the field commits one edit. Escape restores the starting profile. Invalid text or geometry now starts a [profile draft](#m443).

Toggle Sharp on an interior point to split or smooth the join in one history step. The default two-point Lathe has only endpoints, so both Sharp cells show a dash. For a quick manual check, set the last Radius to zero to preview a cone. Top Cap becomes inactive. Press Escape to restore the starting radius and cap.

An inherited Lathe shows a blue Profile label and enables Undo on the first changed preview. Apply and Revert still operate on the whole profile, independently of caps and radial segments. Row navigation only handles keys when the row itself has focus.

**Verification.** Run `npm run test:inspector-saved` for [numeric focus, cancellation, correction, Sharp, undo/redo, placement isolation, reload and editing the last of 256 points](../tests/inspector/mesh.jsx).

<a id="m442"></a>
### M4.4.2 — List operations

Completed 2026-12-17. Select a row or focus one of its fields in the [profile table](../src/Inspector/LatheProfile.tsx). The buttons below the table act on the selected point.

| Button | Result |
| --- | --- |
| + | Insert a smooth point halfway to the next point in both Radius and Height. At the last row, keep the radius and repeat the most recent positive height interval, skipping horizontal steps. Select the new point. |
| − | Remove the selected point. Select its successor or the new last point. |
| ↑ / ↓ | Swap the selected point with the preceding or following row. Radius, Height and Sharp travel together. Selection follows the point. |

The table scrolls the selection into view. The controls enforce the 2–256 point limits and the ends of the list. Each successful operation creates one history entry for the whole Profile. An invalid operation displays the geometry constraint and keeps the proposed rows in a [draft](#m443). For example, moving a higher point before a lower one would reverse height order. Extending past a zero-radius tip would put it inside the profile.

**Verification.** Run `npm run test:inspector-saved` for [insertion, removal, moves, invalid operations, selection, prefab isolation, undo, redo and reload](../tests/inspector/mesh.jsx). To try a valid move, insert two interior points, give them different radii and the same height, then swap them with an arrow.

<a id="m443"></a>
### M4.4.3 — Draft correction

Completed 2026-12-17. Ordinary valid edits still commit on Enter or blur, and valid list operations commit immediately. An invalid coordinate or list operation starts a temporary [profile draft](../src/Inspector/LatheProfileEditor.ts). The table keeps the proposed rows and incomplete text across focus changes. An explanation and highlighted cells identify the constraint. Finish incomplete numeric text before inserting another point.

- The viewport keeps the last valid surface. Each valid correction resumes the preview and gives the usual Undo and prefab override feedback. No partial correction is saved.
- **Done** becomes available once the entire profile is valid. It commits the correction as one Profile edit. Enter or moving between cells during a draft leaves the draft open.
- **Cancel** or Escape restores the starting profile, selection and override state. Collapsing the table or changing the editing target also cancels. Moving focus or clicking outside the table discards an invalid draft. Use Done before editing another property to keep a corrected draft.
- Drafts stay in the Inspector. The scene edit session tells the binding when an external command ends a preview, including Undo while a field has focus. The renderer and database still receive only validated profiles.

**Manual check.** On a default Lathe, select the first row and move it down. The heights now read 1 and 0. Set the second height to 0.5, then the first to −0.5. The warning clears and the surface previews again. Choose Done, then Undo to restore the original pair. Repeat with Escape to verify cancellation.

**Verification.** Run `npm run test:inspector-saved` for [draft correction, preview isolation, cancellation, history, selection changes and reload](../tests/inspector/mesh.jsx). Run `npm run test:inspector` and `npm run test:scene-history` for shared control and edit lifecycle regressions.

<a id="m444"></a>
### M4.4.4 — Inspector integration and accessibility

Completed 2026-12-17. Only the selected point and its controls participate in the [profile table](../src/Inspector/LatheProfile.tsx) Tab order. Clicking another point still selects it. Reopening the table reveals the selected row.

| Key | Behavior |
| --- | --- |
| Tab / Shift+Tab | Move forward or backward through the selected row and its fields. Continue to the toolbar or back to the profile disclosure. |
| ↑ / ↓, Home / End | On a focused row, select the adjacent, first or last row. Numeric inputs keep their native caret behavior. |
| Enter | On a row, focus Radius. In a numeric field, finish editing and return to the row. A multi-field draft stays open until Done or Cancel. |
| Space | Toggle a focused Sharp checkbox or activate a focused button. |
| Escape | Cancel the focused numeric edit or active profile draft and return to the selected row. Outside the panel, Escape remains available to other controls. |

Toolbar actions, Done and Cancel return focus to the selected row. If history removes the focused row, focus follows the remaining selection. External controls keep their focus. A live status reports the selected point and total count. Affected inputs reference their validation message, and keyboard focus has a visible outline.

**Verification.** Run `npm run test:inspector-saved` for [browser-driven keyboard and focus checks](../tests/inspector/mesh.jsx), including the 256-point limit, draft correction, validation links and Undo/Redo. Run `npm run test:inspector` for shared control regressions. For a manual screen reader check, focus a row, move to the next point and verify the announced position. Enter a negative radius and verify the error is read with the field.

<a id="m45"></a>
### M4.5 — Editing and inheritance checks

Completed 2026-12-17. The [nested Inspector fixture](../tests/inspector/latheInheritance.jsx) places two instances of a frame containing a Lathe leg alongside a direct instance of the same leg. All three start with shared geometry. A local profile edit turns the Profile label blue immediately, enables Undo and changes only the edited leg. Cancelling a draft or reverting the profile recovers the shared mesh.

| Profile menu action | Expected result |
| --- | --- |
| Revert Override | The selected leg inherits its profile again. Its separate Cast Shadows override remains local. |
| Apply as override in Lathe frame | Both frames share the edited profile. The direct leg retains the original shape. |
| Apply to Lathe leg | All three legs share the edited profile. Cast Shadows stays local to the original placement. |

The checks replay each operation with Undo and Redo and reload the saved placements to verify ordered coordinates, numeric precision and Sharp values. To exercise rejected saves, one nested instance closes a bottom cap that the frame leaves open. An inward step is valid on the open frame but overlaps the closed instance's cap. The server identifies the conflicting instance. A failed Apply keeps the source override. A failed profile save restores the last confirmed coordinates, override membership and rendered bounds without adding history. Correcting the height and saving again clears the error.

**Verification.** Run `npm run test:inspector-saved` for browser interaction, WebGPU geometry sharing and [PostgreSQL checks on the final sparse overrides](../tests/inspector/saved.mjs). Run `npm run test:scene-history` for [nested conflict, replay and rollback checks](../tests/scene-history/scene-history.test.cjs). Both suites use temporary databases.

<a id="m46"></a>
### M4.6 — Visual and performance checks

Completed 2026-12-17. The [studio profiles](../tests/rendering/showcase/studio.mjs) describe a turned walnut leg with sharp collars and a smooth open vase with a flared lip. Both are 1.6 units tall with 64 radial segments. The [studio](../tests/rendering/showcase/visual.mjs) uses the lighting from [M3.6](#m36) and a closer camera. The checker views use parent scales of (1.25, 1, 0.8) and (−1.25, 1, 0.8).

![Turned leg and open vase with finished materials, a marked UV checker, mirrored scale and the rotational seam facing the camera](mesh-comparisons/lathes.webp)

**Visual review.** The collar edges stay crisp, and the highlights flow across the smooth sections. The arrow and cyan marker reverse under reflection. The checker narrows at the vase neck and stretches around the belly. The open rim shows the background because back-face culling hides the inside of the single wall. Closing the top in a control render visibly changes the opening. Wall thickness remains outside M4.

**Seam check.** A half-turn puts the −Z seam in the center of the frame. The checker’s cyan edge verifies its location. The last column uses solid ivory on the leg to isolate lighting from the wood grain. The vase uses the same repeating glaze as the first column. In each 1200 × 900 render, the test compares a 16-pixel-wide center strip with the opposite side under the same lighting. Both comparisons found zero pixels with an RGB channel difference above 5 out of 255. The test allows fewer than 16 such pixels for rasterization differences.

| Profile | Points | Vertices | Triangles | Geometry bytes |
| --- | ---: | ---: | ---: | ---: |
| Turned leg | 26 | 2,470 | 3,328 | 118,768 |
| Open vase | 21 | 1,495 | 2,624 | 75,544 |

**Persistence and cost.** The [saved fixture](../tests/inspector/saved.mjs) writes the same profiles through the API in a temporary database. The [performance test](../tests/rendering/mesh-stress.mjs) uses the default lit material on four instances of the leg and one vase. It checks both profiles point by point, edits the radius of one leg, closes the scene, reopens it and reverts the edit.

| Five saved instances | Distinct geometries | Live geometry / instance buffers | Main mesh draws per frame |
| --- | ---: | ---: | ---: |
| Regular or all mirrored | 2 | 8 / 6 | 2 |
| Middle two legs mirrored | 2 | 8 / 6 | 4 |
| One leg edited, including reopen | 3 | 12 / 9 | 3 |
| After Revert | 2 | 8 / 6 | 2 |
| After each close | 0 | 0 / 0 | — |

Initial geometry uploads totaled 194,312 bytes. Twenty warm frames and both reflection changes added zero geometry builds, allocations or writes. The middle reflected pair split the leg draw into three contiguous winding groups. Editing one leg uploaded 118,768 additional bytes. Revert reused the original mesh without a rebuild. A local headless Chrome WebGPU run averaged 7.4 ms per warm frame at 320 × 200, including transform updates and waiting for submitted GPU work. Timing is informational. The tests enforce counts, byte totals and disposal.

**Verification.** Run `npm run test:rendering`, `npm run test:inspector-saved` and `npm run test:scene-history`. Regenerate the sheet with `npm run test:bevels -- --capture-lathes`.

<a id="m5"></a>
## M5 — Caching, sharing and performance validation

M1 establishes ownership and sharing. M5 measures and improves that implementation under load. Keep draw-call batching distinct from buffer sharing.

| Scenario | Expected result |
| --- | --- |
| Static scene after warm-up, including camera navigation | Zero additional geometry builds or buffer uploads |
| Many identical shapes with different materials and transforms | One shared geometry per effective definition per device |
| Edit one instance, then undo | Only that placement changes. Reuse the original resource while other placements hold it. |
| Drag a bevel slider through many values | Responsive preview, bounded temporary memory and one undo entry |
| Switch scenes, delete instances and recreate the renderer | Released resources become reclaimable. No stale handles or cumulative memory growth. |

Record hardware, browser, scene size, segment counts, CPU generation time, frame times, upload bytes, live CPU/GPU geometry bytes and draw calls. Compare with M1 using the same workload. Include both repeated and unique shapes. Set timing budgets from the baseline and document any caching or eviction tradeoffs.

**Acceptance.** Automated checks cover the count-based expectations above. Publish before-and-after measurements and investigate regressions before closing the milestone.

- [x] [M5.0](#m50) Define workloads, capture baselines and set performance budgets.
- [x] M5.1 Evaluate geometry reuse, retention and eviction.
  - [x] [M5.1.0](#m510) Instrument cache reuse and compare retention policies.
  - [x] [M5.1.1](#m511) Preserve immediate eviction and verify active sharing.
  - [x] [M5.1.2](#m512) Verify memory limits, resource lifetime and performance.
- [x] [M5.2](#m525) Batch placements with compatible materials.
  - [x] [M5.2.0](#m520) Define compatibility and establish regression tests.
  - [x] [M5.2.1](#m521) Correct CPU matrix storage and split batches safely at capacity.
  - [x] [M5.2.2](#m522) Batch compatible opaque placements.
  - [x] [M5.2.3](#m523) Handle changes to scripted and animated material overrides.
  - [x] [M5.2.4](#m524) Verify shadows, picking, outlines and resource lifetime with batching enabled.
  - [x] [M5.2.5](#m525) Repeat benchmarks and publish measured improvements.
- [x] [M5.3](#m533) Reduce draws for mirrored instances.
  - [x] [M5.3.0](#m530) Define winding compatibility, establish baselines and test draw projections.
  - [x] [M5.3.1](#m531) Group compatible instances by winding within each existing batch.
  - [x] [M5.3.2](#m532) Verify selection, picking, shadows, animated and inherited reflections, and overflow.
  - [x] [M5.3.3](#m533) Repeat benchmarks and publish measured results.
- [x] [M5.4](#m544) Improve interactive editing and bound temporary allocations.
  - [x] [M5.4.0](#m540) Measure preview publications, geometry builds and temporary GPU allocations. Set acceptance criteria.
  - [x] [M5.4.1](#m541) Consolidate superseded geometry previews before acquiring resources.
  - [x] [M5.4.2](#m542) Bound temporary geometry, instance buffers and pending work.
  - [x] [M5.4.3](#m543) Verify cancellation, commit, undo/redo, prefab overrides, picking and bounds.
  - [x] [M5.4.4](#m544) Repeat the editing benchmarks and publish comparisons.
- [x] M5.5 Verify resource lifetime across deletion, scene switches and renderer recreation.
  - [x] [M5.5.0](#m550) Audit ownership, define lifetime expectations and identify measurement gaps.
  - [x] [M5.5.1](#m551) Verify deletion, component removal, undo/redo and shared ownership.
  - [x] [M5.5.2](#m552) Verify scene switching, caching and project closure with shared, private and overflow batches.
  - [x] [M5.5.3](#m553) Verify renderer recreation, device invalidation and outstanding asynchronous work.
  - [x] [M5.5.4](#m554) Repeat lifecycle stress tests and publish resource and memory measurements.
- [x] [M5.6](#m56) Repeat the benchmarks, investigate regressions and publish comparisons.

<a id="m50"></a>
### M5.0 — Performance baseline and budgets

**2026-12-17.** Measured before M5 optimizations on Apple M1, 8 GiB, macOS arm64, headless Chrome 159.0.8154.108, V8 15.9.128.73, WebGPU metal-3. All instrumentation runs in tests. Keep generation, property resolution and inheritance out of steady rendering.

#### Reproduction

- Run `npm run bench:geometry` for the unchanged M1 cube workload. Both this and the synthetic Mesh benchmark run under `npm run test:rendering`.
- Run `npm run --silent bench:mesh` for the [synthetic workloads](../tests/performance/mesh.mjs) as JSON. The 320 × 200 view contains an 8 × 8 grid of unit boxes, radius 0.1, three bevel segments, 200 vertices and 156 triangles each. Vary one factor per row. Unique widths range from 1 to 1.063 in 0.001 increments. Mixed placements cycle through four lit material IDs. Mirrored placements alternate X scale between +1 and −1.
- With the editor serving the original project at localhost:3000, run `npm run --silent bench:mesh -- 12 231`. The arguments are project and scene IDs. The [runner](../tests/performance/run-mesh.mjs) forwards only local API GET requests. It checks the Reference Photo camera, 331 legacy cubes and 24 materials. Keep 1400 × 1050, 4:3 Output and the authored camera fixed. This optional run requires the original database.
- Run `npm run test:inspector-saved` for the [editing workload](../tests/rendering/mesh-stress.mjs), scene reloads and disposal in the isolated test database. See “Saved geometry checks passed” in the log.

#### Baseline

Each row starts with cold geometry. After one draw, sample 41 stationary frames, then 41 with the editor camera moving horizontally. Frame times in ms include transform updates, submission and waiting for queue completion. Draw counts cover the main mesh pass. Geometry bytes are identical for CPU typed arrays, GPU buffers and cumulative initial uploads in these cases. Instance bytes count GPU buffer capacity separately. These figures exclude JS object overhead, driver allocations and other renderer resources.

| Workload | Builds | Geometry bytes each on CPU and GPU | Instance bytes | Batches | Draws/frame | Still median / p95 | Moving median / p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Shared | 1 | 8,936 | 160,000 | 1 | 1 | 6.9 / 12.2 | 7.1 / 12.3 |
| Unique | 64 | 571,904 | 10,240,000 | 64 | 64 | 6.5 / 11.8 | 6.4 / 12.3 |
| Mixed | 1 | 8,936 | 10,240,000 | 64 | 64 | 7.0 / 13.7 | 6.6 / 12.2 |
| Mirrored | 1 | 8,936 | 160,000 | 1 | 64 | 6.3 / 12.1 | 6.3 / 11.8 |
| The Music Room | 1 | 1,032 | 52,960,000 | 331 | 331 | 18.0 / 24.4 | Fixed |

**CPU generation.** Building 64 independent rounded boxes took 1.7 ms median over nine batches after one warm-up. The M1 comparison uses 1,000 unit cubes for CPU generation and 64 placements at 320 × 200 for 21 warm frames. The historical M1.1 values were 9.5 ms per CPU batch and 1.5 ms per frame. A same-session rerun of M1.4 (`5ed9e4f1`) measured 4.9 ms and 7.0 ms respectively. Current code measured 4.6 ms and 6.9 ms. Both runs built one shared surface with four buffers, 1,032 bytes and one draw. The slower frame time relative to the historical run also appeared in the old code.

**Interactive editing.** Of 100 nested panels, one traversed 32 radii from 0.050 to 0.081 and returned in 31 steps. Rendering every preview took 534 ms including publication waits and queue completion. Each step rebuilt the geometry, including all 31 revisits, for 562,968 uploaded bytes. The original stayed live on 99 siblings. Pending previews held up to three surfaces (26,808 geometry bytes per side), published previews held two and undo restored one without rebuilding. The gesture created one undo entry. The separate 300-width sweep took 362 ms with every fifth request awaited and no per-step draw.

#### Regression budgets

- Enforce zero additional geometry builds, allocations or writes during steady frames and navigation. Require four initial geometry buffers per unique effective definition. Keep draws, batches and instance capacity within the table's limits, preserve every placement and release all tracked buffers on disposal. Check the pending, published and undo counts above. Revisit these checks explicitly if a bounded retention policy is adopted.
- Investigate a median or p95 exceeding its baseline by more than 25% across three comparable runs. Use the same rule for CPU batches and whole gestures. For example, the room median budget is 22.5 ms and the bevel sweep budget is 668 ms. Timing is advisory. Recheck the previous revision in the same environment before attributing a change to code.
- The [retention trials](#m510) evaluate the 31 reverse-path misses. Undo already shares live geometry. M5.2 has the largest measured memory opportunity given the room's 160,000 bytes per batch. Verify material overrides, transparency order, shadow ranges and picking before merging draws. M5.3 should measure draw reductions separately since the mirrored workload already shares one batch.

<a id="m510"></a>
### M5.1.0 — Geometry retention experiments

**2026-12-17.** Run `npm run test:inspector-saved` and find “Geometry retention trials” in the output. The [experiment](../tests/rendering/geometry-retention.mjs) runs in the isolated browser against the temporary database. It wraps acquisition and final release in the geometry manager for each trial. The production renderer still releases unused geometry immediately.

**Workloads.** Repeat the M5.0 bevel and width sweeps on one of 100 inherited panels. Render each of the 63 bevel previews. For 300 unique widths, wait for every fifth publication without drawing. Cancel each trial to restore the shared original, flush idle geometry and check that only the original batch remains. The existing commit and undo test runs afterward with the ordinary manager. Rotate the four policies through every position and take the median of four trials on the M5.0 machine.

**Accounting.** The least recently released idle resource is evicted first. Reacquiring it removes it from the idle set until its last user releases it again. Limits cover CPU array bytes plus GPU geometry buffer sizes. They exclude live placements, JS overhead and driver overhead. Batch and instance buffers are released immediately. A separate pressure test checks recency with 12-segment boxes, bypasses a 64-segment box larger than the budget and verifies complete cleanup.

**Measurements.** Hits count reuse of idle resources. Every cancellation also hits the live original once. Evictions exclude the final flush. Preview time sums synchronous calls to `edit.preview` across the gesture. Total time also includes publication waits, test checks and any draws through queue completion. Both exclude cancellation. Browser timer precision and scheduling affect these timings.

| Gesture | Entry / byte limit | Hits | Builds | Upload bytes | Evictions | Peak idle bytes | Preview ms | Total ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bevel | Immediate | 0 | 63 | 562,968 | 0 | 0 | 33.5 | 540.2 |
| Bevel | 8 / 512 KiB | 8 | 55 | 491,480 | 47 | 142,976 | 28.8 | 503.3 |
| Bevel | 32 / 512 KiB | 29 | 34 | 303,824 | 5 | 518,288 | 33.0 | 512.2 |
| Bevel | 32 / 1 MiB | 31 | 32 | 285,952 | 0 | 571,904 | 33.4 | 539.7 |
| Width | Immediate | 0 | 300 | 2,680,800 | 0 | 0 | 121.7 | 374.1 |
| Width | 8 / 512 KiB | 0 | 300 | 2,680,800 | 292 | 142,976 | 123.9 | 381.8 |
| Width | 32 / 512 KiB | 0 | 300 | 2,680,800 | 271 | 518,288 | 116.3 | 377.5 |
| Width | 32 / 1 MiB | 0 | 300 | 2,680,800 | 268 | 571,904 | 118.0 | 378.0 |

**Recommendation for M5.1.1.** Keep immediate eviction for these workloads. The largest cache saved 49% of bevel builds and uploads, yet median total time changed by only 0.5 ms. The eight-entry policy had the lowest median, but its 221–515 ms range and the baseline's 519–786 ms range warrant more trials before claiming a speedup. Unique edits paid for retention without a single idle hit. If expensive shapes show visible stalls, repeat the gesture with those definitions before adding a production cache. The high-detail pressure check measures eviction correctness only.

<a id="m511"></a>
### M5.1.1 — Immediate eviction

**Decided 2026-12-17.** Keep the existing [GeometryManager](../src/Renderer/GeometryManager.ts) policy for both editor and runtime. The [experiment](#m510) found fewer uploads on reverse edits, little change in total gesture time with full reuse and no reuse during unique edits. The idle budget is zero entries and zero bytes. Reconsider only if representative, more expensive meshes show repeatable editing stalls and a bounded cache measurably improves them.

- Share one CPU surface and its four GPU buffers per effective definition on the current device while placements hold leases. Pending bindings and placements in cached scenes count as users. A material change can acquire a replacement before releasing its previous lease.
- Dispose a batch's instance buffers when its final user leaves. Remove the entry and release the manager's resource reference synchronously on the last lease. A separately owned batch can hold the resource until its own disposal. Acquiring the same key again after eviction creates fresh geometry.
- Device invalidation detaches stale entries before callbacks reacquire geometry. Late releases must leave replacement entries intact. No frame sweep, idle timer, runtime counters or new rendering work is required.

<a id="m512"></a>
### M5.1.2 — Lifetime and memory regression checks

**Verified 2026-12-17.** The [test probe](../tests/rendering/geometry-probe.mjs) checks managed entries against actual live buffers, current device ownership, batch counts and the M5.0 instance capacity budget. Only the isolated M5.1.0 trials can declare specific entries idle. The probe tracks GPU buffer capacity from creation to destruction, including allocations inside a synchronous preview. These values exclude driver overhead and do not measure garbage collection.

| 100-panel workload | Peak simultaneous surfaces | Peak geometry bytes on GPU | Instance byte ceiling |
| --- | ---: | ---: | ---: |
| 63 bevel previews, each published and rendered | 3 | 26,808 | 480,000 |
| 300 width previews, every fifth published | 4 | 35,744 | 640,000 |

During rapid width changes the original shared surface, published preview, previous pending preview and incoming replacement briefly coexist. Supersession reduces this to three, publication to two and undo to one. The [saved workload](../tests/rendering/mesh-stress.mjs) verifies the surviving original is reused without rebuilding.

- `npm run test:rendering` exercises [last release and reacquisition](../tests/rendering/geometry-lifetime.mjs) for all six procedural shapes, allocation failures, pending bindings, separate batches and device replacement or loss. The M5.0 synthetic benchmarks enforce warm rendering and disposal budgets.
- `npm run test:inspector-saved` verifies saved scenes, cached scene switches, deletion, history, retention experiments, renderer recreation and cleanup. Final managed entries and tracked buffers must both reach zero.
- `npm run --silent bench:mesh -- 12 231` repeats the read-only Music Room comparison with the same ownership and disposal checks.

**Run results.** Both editing workloads reached the ceilings above. The 63-step bevel sweep took 181 ms and the width sweep 336 ms. The Music Room retained the M5.0 counts of one build, four geometry buffers, 331 draws and 52,960,000 instance bytes. Its median frame time was 8.8 ms. Treat the differences from historical timings as run variability. Production execution is unchanged.

<a id="m520"></a>
### M5.2.0 — Material compatibility and regression tests

**2026-12-17.** The [reference grouping model](../tests/rendering/mesh-batches.mjs) runs only in tests. At M5.2.0 the renderer allocated independent batches for authored material IDs. The model predicts how many batches are needed for a frame and serves as the comparison for [M5.2.2](#m522).

| Input | Compatibility rule |
| --- | --- |
| Placement | Consider visible, enabled Cube and procedural Mesh placements in the same view and pass. Preserve existing paths for particles, imports, editor helpers, decals and transparent materials. Preserve their submission order. |
| Geometry | Require the same live geometry resource on the same device. The reference uses its shared vertex buffer as the identity. A unit Mesh box and a legacy Cube can qualify together. |
| Material | Require the same effective material object, including its pipeline and bind groups. Separate assets can use the same shader. A single asset can produce several independent uniform buffers. Neither asset ID nor pipeline alone establishes compatibility. |
| Overrides | A live script write or animation pose that selects a local material isolates that placement. Equal values on two independently mutable instances still require separate groups. Rejoin when the effective material returns to the shared object. |
| Per-instance state | Transforms, colors, picking identity and shadow flags stay with the placement. Preserve the mapping to the submitted batch and instance index for shadows and outlines. Keep winding runs in placement order until M5.3. |
| Capacity | Preserve input order within each compatible group. Start another batch at `maxInstances` (1,000). A 1,001-placement reference group yields batches of 1,000 and 1. |

**Implementation constraints.** [SceneGraph](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) must resolve the effective material before choosing an instance slot and use that same binding for submission. [RenderPass](../src/Renderer/RenderPasses/RenderPass.ts) consumes the entire batch on its first material submission. Keep property lookup, inheritance, parameter comparisons and string key construction out of the frame loop. Preserve M5.1 lifetime rules and verify that batching reduces allocated instance memory as well as draws.

**Verification.** Run `npm run test:rendering`. A six-frame WebGPU fixture displays two Cubes and one unit Mesh simultaneously. It samples all three pixels, checks picking, instance colors, geometry identity and per-instance shadow ranges, and exercises a script write, animation pose, matching independent colors and separate resets. Expected group counts are 1, 2, 3, 3, 2 and 1. The reference tests also cover exclusions and distinct material objects using one pipeline.

**Baseline and projections.** The [benchmark](../tests/performance/mesh.mjs) computes `projectedBatches` after the timed frames. Run `npm run --silent bench:mesh` for the grids and `npm run --silent bench:mesh -- 12 231` for the original room using the M5.0 read-only setup.

| Fixture | Actual batches | Projected batches | Actual draws per frame |
| --- | ---: | ---: | ---: |
| 64 shared boxes | 1 | 1 | 1 |
| 64 unique boxes | 64 | 64 | 64 |
| 64 boxes with four materials | 64 | 4 | 64 |
| 64 alternating mirrored boxes | 1 | 1 | 64 |
| The Music Room | 331 | 24 | 331 |

At the current 160,000 GPU instance bytes per batch, 24 room batches would require 3,840,000 bytes. The M5.2.0 renderer allocated 52,960,000 bytes. Winding changes can cause several draws per batch.

<a id="m521"></a>
### M5.2.1 — Instance capacity and matrix storage

**Completed 2026-12-17.** Keep the shader and GPU buffer limit at 1,000 instances. [Drawable](../src/Renderer/Drawables/Drawable.ts) now reserves 16 floats per transform and 16 per inverse transform. The old arrays each reserved 64 floats per placement. CPU matrix storage fell from 512,000 to 128,000 bytes per batch (75%). GPU instance capacity remains 160,000 bytes per batch.

**Submission.** [SceneGraph](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) resolves the material once, selects the pass and appends to the next available batch in traversal order. A mesh overflow batch retains the same geometry resource and owns only its instance data. Billboard particles can also spill into additional batches. Each full or partial batch registers once with the pass. Shadow ranges and selection outlines use the submitted batch and local index. Picking and the original drawable stay with the placement. Custom materials still have independent batches until M5.2.2.

**Lifetime.** Only drawables that overflow participate in pool maintenance. Reuse active overflow batches between frames. Release unused ones at frame end, including when all placements are hidden. Release the entire pool on owner disposal, canvas replacement or detachment. Failed or skipped passes discard pending instance counts and shadow ranges so that the next submission starts cleanly.

| Visible mesh placements | Submitted instances per batch | Geometry uploads after initial creation |
| ---: | --- | ---: |
| 999 | 999 | 0 |
| 1,000 | 1,000 | 0 |
| 1,001 | 1,000 + 1 | 0 |
| 2,000 | 1,000 + 1,000 | 0 |
| 2,001 | 1,000 + 1,000 + 1 | 0 |

**Verification.** Run `npm run bench:geometry` for the [capacity fixture](../tests/rendering/instance-capacity.mjs) or `npm run test:rendering` for the full WebGPU suite including FBX and particle regressions. The fixture checks matrices, colors, shadow ranges, picking, outline submission, growth, steady reuse, shrinkage, zero visible instances, recovery after a partial GPU allocation failure and disposal. It also exercises 1,001 billboard instances. Run `npm run test:inspector-saved` for scene persistence and lifetime checks.

**The Music Room.** The read-only `npm run --silent bench:mesh -- 12 231` run returned 42,368,000 CPU matrix bytes (40.4 MiB) across 331 batches. The previous allocation formula gives 169,472,000 bytes (161.6 MiB). The benchmark reports `cpuMatrixBytes` separately from CPU geometry, GPU geometry and GPU instance buffers. The M5.2.1 room used 331 draws, 52,960,000 GPU instance bytes and one 1,032-byte cube surface.

<a id="m522"></a>
### M5.2.2 — Opaque material batching

**Completed 2026-12-17.** Each live [geometry entry](../src/Renderer/GeometryManager.ts) owns a [mesh batch pool](../src/Renderer/MeshBatchPool.ts). A material ID reserves instance storage while the material loads. This lets simultaneous placements share the initial allocation. Before submission, the renderer resolves the placement's effective material once and selects the batch by object identity within that geometry pool. Legacy Cubes and equivalent Mesh boxes can share a batch. The ordinary unchanged path compares identities without searching the pool, comparing shader values or resolving authored properties.

**Isolation and lifetime.** [Managed components](../src/Renderer/Drawables/DrawableComponent.ts) use private batches for placement-specific uniforms, transparent materials and decals. Particles, imported models and editor helpers keep their original paths. An override can split from a group and rejoin it when the shared binding returns. A sole user can change keys in place. A split allocates the replacement before releasing the previous batch, so a failed allocation can be retried. The last user releases its instance buffers and any overflow immediately. Geometry stays live for the remaining leases. Hidden placements and cached scenes keep their leases under the existing ownership policy.

| Workload | Batches before → after | Main draws before → after | CPU matrix bytes before → after | GPU instance bytes before → after |
| --- | ---: | ---: | ---: | ---: |
| 64 rounded boxes with four materials | 64 → 4 | 64 → 4 | 8,192,000 → 512,000 | 10,240,000 → 640,000 |
| The Music Room | 331 → 24 | 331 → 24 | 42,368,000 → 3,072,000 | 52,960,000 → 3,840,000 |

**Verification.** Run `npm run test:rendering` and the read-only `npm run --silent bench:mesh -- 12 231` with the original project. The [benchmark](../tests/performance/mesh.mjs) checks actual groups against the independent reference, enforces allocation peaks and confirms zero additional geometry work after warm-up. The room drew all 331 placements using one 1,032-byte surface. Its 41-frame median was 3.9 ms at 1400 × 1050, with a 7.0 ms p95. Treat timing as advisory. The alternating mirrored grid still needed 64 draws in one batch.

The [WebGPU fixture](../tests/rendering/mesh-batches.mjs) checks shared and independent bindings, pixel colors, picking, shadow ranges and rejoining after resets. Synthetic transparent and decal bindings exercise the selector and restoration of opaque grouping. The [lifetime checks](../tests/rendering/geometry-lifetime.mjs) cover identical asset IDs resolving to distinct objects, allocation failure and late arrivals. The [capacity fixture](../tests/rendering/instance-capacity.mjs) submits 2,001 separate leases through the shared material path.

<a id="m523"></a>
### M5.2.3 — Dynamic material overrides

**2026-12-17.** Mesh now exposes numeric shader parameters in the Animation dock and preview Inspector. [SceneNode](../src/Scene/Types/SceneNode.ts) discovers the current Mesh or Cube material and applies the preview, channel masks and pinned state both when sampling and when a replacement drawable becomes ready. Deploy the matching clip validator in `game-server/app/services/AnimationClips.ts` with the editor. It accepts `material:Mesh` tracks using the existing clip format. Mesh geometry and material asset selection remain outside animation.

**Runtime behavior.** Animation controls keyed channels. Script writes through `meshRuntime.material.parameter(nameOrId)` supply the others. Pinned previews temporarily take precedence. Stopping a player reveals the current script values. Stopping scene playback resets runtime changes. Replacing the material invalidates old handles.

**Batching.** M5.2.2 already selects batches by effective material identity. A placement with an active override keeps its private batch as values change, even when its values equal another placement's. Removing the last override returns it to the shared opaque batch. No per-frame comparison between placements is required.

**Verification.** The [WebGPU test](../tests/rendering/mesh-batches.mjs) checks pixels and batch membership through playback, pause, scrubbing, pinning, script writes and resets. After the first animated draw it verifies six changed uniform uploads, none for masked writes or repeated samples, stable private buffers, zero geometry builds or uploads and release of private instance buffers on stop. The [Inspector test](../tests/inspector/components.jsx) exercises key creation. The [scene history suite](../tests/scene-history/scene-history.test.cjs) covers clip validation and reload, rebinding and isolation from scene saves and undo history.

<a id="m524"></a>
### M5.2.4 — Selection, shadows and lifetime across batch changes

**2026-12-17.** The [combined WebGPU test](../tests/rendering/batch-selection.mjs) submits 998 off-camera placements followed by three visible placements sharing the same unit box and material. Animating the left Mesh moves the right Cube from the first overflow slot to the last slot in the original batch. A scripted tint then puts the Cube in its own batch. The test repeats the split and rejoin cycle, toggles activation and shadow flags, replaces and restores the Mesh material, then removes the selected Mesh while it has a private batch.

**Verification.** Run `npm run test:rendering`. Sixteen pairs of frames compare the first rendered selection after each change with an unselected reference. Changed pixels must stay within the projected bounds of the selected box, with coverage on both sides. Disabled and deleted targets must produce no outline or pick hit. Rays check all three positions. The test reads the submitted transforms in each directional shadow range to identify casters independently of the placement's instance index.

The shared batch survived every transition with zero additional geometry builds, buffer allocations or uploads for the surface. The test counts live instance buffers separately, checks reuse between paired frames and verifies immediate release of the deleted Mesh's private buffers and parameter handle. No renderer changes were needed.

<a id="m525"></a>
### M5.2.5 — Batching results

**2026-12-17.** The Music Room kept all 331 placements and dropped from 331 to 24 main-pass draws, a 92.7% reduction. The four-material grid dropped from 64 to 4 draws. The alternating mirrored grid still takes 64 draws in one batch, making it the [next optimization target](#m5).

#### Reproduction and scope

Run the four [M5.0 commands](#m50) in order, three times per revision. The [individual trials](../tests/performance/mesh-m5.2.5.json) record the current editor (`f91325d5`) followed by a temporary export of M5.0 (`ccc79561`) using the same installed dependencies. Both used an Apple M1 with 8 GiB, macOS arm64, headless Chrome 159.0.8154.108, V8 15.9.128.73 and WebGPU metal-3. The room used read-only access to project 12, scene 231, with the Reference Photo camera at 1400 × 1050. Editing used isolated databases.

#### Rendering and memory

Arrows show M5.0 → M5.2.4. A single number means both revisions matched. Counts and capacities stayed constant across trials. Geometry bytes below apply separately to CPU arrays, GPU buffers and the initial upload. Draw counts cover the main mesh pass. Memory figures exclude driver overhead and unrelated renderer resources.

| Workload | Geometry builds | Geometry bytes | Batches | Draws/frame | CPU matrix bytes | GPU instance bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Shared | 1 | 8,936 | 1 | 1 | 512,000 → 128,000 | 160,000 |
| Unique | 64 | 571,904 | 64 | 64 | 32,768,000 → 8,192,000 | 10,240,000 |
| Mixed | 1 | 8,936 | 64 → 4 | 64 → 4 | 32,768,000 → 512,000 | 10,240,000 → 640,000 |
| Mirrored | 1 | 8,936 | 1 | 64 | 512,000 → 128,000 | 160,000 |
| The Music Room | 1 | 1,032 | 331 → 24 | 331 → 24 | 169,472,000 → 3,072,000 | 52,960,000 → 3,840,000 |

[M5.2.1](#m521) reduced CPU matrix capacity per batch from 512,000 to 128,000 bytes. M5.0 matrix totals are calculated from its two 64,000-element Float32 arrays per batch. The current benchmark measures both arrays. [M5.2.2](#m522) reduced the number of batches. Together these changes saved 158.7 MiB of CPU matrix storage and 46.8 MiB of GPU instance storage in the room. The unique grid shows the per-batch saving alone.

#### Timing

Each timing pair shows median / p95 in milliseconds. For each statistic take the median of the three trial results. Each trial times 41 frames after a warm-up draw, including transform updates, submission and GPU queue completion. The 320 × 200 grids also run 41 moving frames. The room camera stays fixed.

| Workload | M5.0 still | Current still | M5.0 moving | Current moving |
| --- | ---: | ---: | ---: | ---: |
| Shared | 0.8 / 3.5 | 0.8 / 2.6 | 0.8 / 3.9 | 0.8 / 3.1 |
| Unique | 1.1 / 4.2 | 1.2 / 3.8 | 1.1 / 4.0 | 1.1 / 4.5 |
| Mixed | 1.0 / 3.4 | 0.8 / 2.4 | 1.0 / 3.7 | 0.8 / 4.1 |
| Mirrored | 0.8 / 4.0 | 0.8 / 3.4 | 0.8 / 3.2 | 0.8 / 3.3 |
| The Music Room | 8.9 / 13.1 | 4.0 / 6.7 | Fixed | Fixed |

The room median fell **55%** and its p95 fell **49%** in the same session. The old code also ran faster than its historical 18.0 / 24.4 ms, so the historical comparison would overstate the gain. In the mixed grid both medians fell 0.2 ms, while moving p95 increased 0.4 ms. Treat small differences as advisory given the run-to-run variation and fixed revision order.

| CPU and editing checks | Historical M5.0 (ms) | M5.0 rerun (ms) | Current (ms) |
| --- | ---: | ---: | ---: |
| Generate 1,000 unit cubes | 4.6 | 2.8 | 2.7 |
| 64 cubes, warm frame (21 frames) | 6.9 | 0.9 | 0.9 |
| Generate 64 rounded boxes | 1.7 | 1.7 | 1.6 |
| 63 rendered bevel previews | 534 | 204.7 | 190.7 |
| 300 width previews | 362 | 343.3 | 335.6 |

#### Regression budgets and follow-up

All four commands passed in each of the six trials. Across the three current trials, no aggregate timing exceeded either the historical M5.0 value or the same-session baseline by more than 25%. All workloads kept their placement counts and used four geometry buffers per unique surface. Warm frames and navigation added zero geometry builds, allocations or writes. Every measured scene released its tracked buffers on disposal.

- **M5.3.** Measure winding changes separately from material grouping. Use the alternating mirrored grid to check draw reduction while preserving per-placement picking, outlines and shadow flags.
- **M5.4.** The 63 bevel previews still rebuilt 63 surfaces and uploaded 562,968 bytes, including 31 revisits. Bevel and width sweeps peaked at three and four surfaces respectively (26,808 and 35,744 GPU geometry bytes, 480,000 and 640,000 GPU instance bytes). Undo reused the original surface. Keep the [retention experiment](#m510) as a control when evaluating editing changes.
- **M5.5.** The saved-scene checks ended with zero tracked geometry and instance buffers. Preserve this requirement across deletion, scene switching and renderer recreation, including scenes with overflow and private batches.

<a id="m530"></a>
### M5.3.0 — Winding compatibility and regression tests

**2026-12-17.** [RenderPass](../src/Renderer/RenderPasses/RenderPass.ts) drew each contiguous run of matching winding at M5.3.0. The [test model](../tests/rendering/mesh-winding.mjs) projects the cost of grouping those runs. These measurements precede M5.3.1.

#### Eligibility and ordering

- Resolve [material compatibility](#m520) and split at 1,000 instances first. Work inside each resulting batch. Keep separate materials, overrides, geometry, views, passes and overflow batches separate.
- Only reorder managed opaque Mesh and Cube instances that write depth and have a mirrored pipeline. Preserve traversal order for transparent materials, decals, disabled depth writes, particles, imports and editor helpers. Pipelines without a mirrored variant already need one draw.
- Use the sign of the world transform determinant, including all ancestors. A negative determinant reverses winding. Two reflections cancel. Zero stays on the regular path. Lit materials need the correct front face even with culling disabled.
- Draw the first encountered winding first and retain traversal order within each winding. For example, regular A, mirrored B, regular C becomes A and C followed by B. Relative order across windings can change for exactly coplanar opaque faces at equal depth.
- Keep each placement's model matrix, inverse, color, ID and shadow flag together. Resolve selection and shadow ranges using the final batch and slot. Preserve picking identity and the existing inverse-transpose normal transform.

#### Main-pass draw budget

| Workload | Batches | M5.3.0 draws | M5.3.1 target |
| --- | ---: | ---: | ---: |
| Three placements, uniform winding of either sign | 1 | 1 | 1 |
| Three placements, two contiguous runs | 1 | 2 | 2 |
| Three placements, alternating from either sign | 1 | 3 | 2 |
| 64 alternating rounded boxes | 1 | 64 | 2 |
| 100 rotational meshes, middle ten prefab placements reflected | 5 | 15 | 10 |
| Four Lathe legs with the middle pair reflected, plus a vase | 2 | 4 | 3 |
| The Music Room | 24 | 24 | 24 |

**Verification.** Run `npm run test:rendering` for the six WebGPU sign patterns and grid benchmarks. The fixture captures submitted ranges, checks placement data, pixels, picks and shadow flags, and verifies one write per existing model, inverse and instance-info buffer per frame. Test-only cases cover ordering exclusions, parent transforms, singular scale and an alternating 1,001-placement group projected to take three draws across two batches. Run `npm run test:inspector-saved` for the rotational and Lathe workloads and `npm run --silent bench:mesh -- 12 231` for the read-only room. The [benchmark](../tests/performance/mesh.mjs) reports `projectedDraws` separately from `cold.draws` after the timed frames.

**M5.3.1 acceptance.** Switch the measured draw assertions to the projected targets when grouping lands. Reuse the existing GPU buffers and pipeline variants. Avoid steady-state allocations, extra uploads and geometry work. Keep uniform batches on a single draw without repacking. Compare timings against [M5.2.5](#m525), including the shared and unique grids, to detect overhead where grouping cannot reduce draws.

<a id="m531"></a>
### M5.3.1 — Group opaque instances by winding

**2026-12-17.** All [M5.3.0 draw targets](#m530) were met. The alternating 64-box grid now uses two main-pass draws in one batch. The partially mirrored rotational scene uses ten draws across five batches and the Lathe scene uses three across two. Uniform winding still requires one draw per batch. The read-only Music Room run retained 24 draws for 331 placements.

**Submission.** [SceneGraph](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) resolves the pass, material and capacity before grouping. Each eligible [Mesh](../src/Renderer/Drawables/Mesh.ts) takes its first placement's world winding as the leading group. Matching instances write directly to their final slots. Only opposite-winding placements wait in a reusable array. They count toward capacity immediately and append in traversal order when collection ends. Shadow ranges receive final indices and the outline resolves the selected placement's slot after both groups finish. Frame cleanup drops pending references even if overflow allocation fails.

**Cost.** [RenderPass](../src/Renderer/RenderPasses/RenderPass.ts) uses the saved split and the two existing pipeline variants. It skips the second determinant scan for eligible meshes. Uniform batches need no queue or repacking. Mixed batches retain CPU scratch capacity up to the largest deferred group observed while alive. Each placement writes its instance data once. The [WebGPU fixture](../tests/rendering/mesh-winding.mjs) verifies one upload each for model matrices, inverse matrices and instance data. The ordering exclusions and equal-depth caveat from M5.3.0 still apply.

**Verification.** Run `npm run test:rendering`, `npm run test:inspector-saved` and `npm run --silent bench:mesh -- 12 231`. The [capacity fixture](../tests/rendering/instance-capacity.mjs) covers failed growth and recovery, moving the selection within overflow, shadow ranges, transforms and colors. Alternating 2,001 placements takes five draws across three batches. Restoring uniform winding reuses those batches in three draws.

**Timing check.** Three standard 41-frame trials crossed the [M5.2.5](#m525) investigation threshold for stationary p95 on the shared grid (2.6 → 4.0 ms) and unique grid (3.8 → 5.3 ms). Six pairs against `84bcd672`, reversing run order halfway through, showed different outliers for moving shared and stationary mixed grids. To check sensitivity to sample size, three more pairs used temporary copies with only the frame count increased to 401. The table gives the median of each trial statistic in ms, previous → current.

| Grid | Still median | Still p95 | Moving median | Moving p95 |
| --- | ---: | ---: | ---: | ---: |
| Shared | 0.8 → 0.8 | 3.4 → 3.4 | 0.8 → 0.8 | 3.5 → 3.2 |
| Unique | 1.1 → 1.1 | 4.9 → 4.7 | 1.2 → 1.2 | 5.1 → 4.6 |
| Mixed | 0.8 → 0.8 | 3.3 → 3.1 | 0.8 → 0.8 | 3.2 → 3.0 |
| Mirrored | 0.8 → 0.8 | 3.5 → 3.4 | 0.8 → 0.8 | 3.5 → 3.2 |

The longer samples showed no sustained timing regression. The mirrored draw reduction produced no measurable median frame-time change on this small grid. Keep the standard workload unchanged for M5.3.3 and recheck outliers with longer samples.

<a id="m532"></a>
### M5.3.2 — Correctness under changing winding

**2026-12-17.** Run `npm run test:rendering` for the [selection and shadow checks](../tests/rendering/batch-selection.mjs), [ordered passes](../tests/rendering/mesh-winding.mjs) and [overflow cases](../tests/rendering/instance-capacity.mjs). The WebGPU tests compare the first outlined frame after a change with an unselected frame, project all eight box corners and check ray hits independently of instance indices.

- **Animation.** A clip moves Y scale from +1 through zero to −1. At zero the edge-on placement has no visible outline or pick hit, and the inverse matrix sent to the GPU remains finite. Picking and the outline recover in the reflected slot. Pause, live scale edits, scrubbing and Stop exercise both transitions.
- **Inheritance.** A rotated parent with nonuniform negative scale reflects both children. Reflecting one child again restores its regular winding and moves its sibling to the deferred slot.
- **Shadow caching.** The test feeds the submitted directional caster ranges to a fixed spot light and counts shadow matrix uploads. Regrouping a non-caster can move another instance without changing the shadow image. That case reuses the map. Enabling a caster, changing its matrix in place or changing its winding triggers a redraw. The unchanged reference frame reuses the result.
- **Overflow.** With 1,001 placements, the selected mirrored Cube moves to the last slot of the first batch. Animated and scripted material overrides, activation changes, replacement and deletion exercise slot changes, picking, shadow flags and private buffer release across the capacity boundary.

**Decal corrections.** Actual WebGPU submissions replaced the simulated material checks. Transparent, decal and depth-write-disabled draws retain traversal order for regular, mirrored and regular placements. WebGPU rejected the original decal draw because group 3 expected a material sampler and texture. [DecalPipeline](../src/Renderer/Pipelines/DecalPipeline.ts) and [DecalPass](../src/Renderer/RenderPasses/DecalPass.ts) now use the same unfilterable position texture layout for group 3 and leave group 2 to the material. A pixel check then exposed reversed culling on reflected projectors. A clockwise pipeline variant restores the projected color while preserving decal order. The test checks the same magenta projection on a white receiver with either sign of X scale.

<a id="m533"></a>
### M5.3.3 — Measured cost of winding grouping

**2026-12-17.** Grouping reduced main-pass draws on the alternating mirrored grid from 64 to 2 (96.9%). The 401-frame navigation median stayed at 0.8 ms. The draw savings are repeatable, but this small scene shows no consistent frame-time improvement. The Music Room has no additional draws to merge by winding.

**Method.** The [individual trials](../tests/performance/mesh-m5.3.3.json) compare M5.3.0 (`84bcd672`) with M5.3.2 (`80e1d424`) on an Apple M1 with 8 GiB RAM, headless Chrome 159.0.8154.108 and WebGPU Metal 3. Both revisions used the same [benchmark](../tests/performance/mesh.mjs) with their own expected draw counts. At each sample length we ran three pairs, reversing revision order for the middle pair. Each workload had one initial draw, a stationary sample and, for the 320 × 200 grids, a moving-camera sample. The 1400 × 1050 room used its saved view and read-only API requests.

| Workload | Placements | Batches | Draws before → after | Builds | Geometry bytes per side | CPU matrix / GPU instance capacity (bytes) | Warm instance writes / bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Shared | 64 | 1 | 1 → 1 | 1 | 8,936 | 128,000 / 160,000 | 3 / 10,240 |
| Unique | 64 | 64 | 64 → 64 | 64 | 571,904 | 8,192,000 / 10,240,000 | 192 / 10,240 |
| Four materials | 64 | 4 | 4 → 4 | 1 | 8,936 | 512,000 / 640,000 | 12 / 10,240 |
| Alternating mirrored | 64 | 1 | 64 → 2 | 1 | 8,936 | 128,000 / 160,000 | 3 / 10,240 |
| The Music Room | 331 | 24 | 24 → 24 | 1 | 1,032 | 3,072,000 / 3,840,000 | 72 / 52,960 |

All trials matched [M5.2.5](#m525) for builds, batches and buffer capacity. CPU and GPU geometry each used the listed bytes. Warm frames required no geometry builds, buffer creation or geometry writes. A separate untimed frame measured one upload per instance buffer on both revisions, totaling 160 bytes per placement. Capacity excludes JavaScript objects, including the [mixed-winding queue](#m531).

**Frame times in ms.** Each cell gives the median of three trial medians and the median of their nearest-rank p95s, including the wait for GPU completion. The standard sample uses 41 frames per camera mode. The 401-frame sample checks for persistent regressions.

| Workload | Frames | Still before | Still after | Moving before | Moving after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shared | 41 | 0.9 / 3.2 | 0.8 / 2.6 | 0.8 / 2.7 | 0.9 / 3.0 |
| Shared | 401 | 0.8 / 3.5 | 0.8 / 3.8 | 0.8 / 3.3 | 0.8 / 3.1 |
| Unique | 41 | 1.1 / 4.6 | 1.1 / 4.7 | 1.1 / 5.1 | 1.1 / 4.2 |
| Unique | 401 | 1.1 / 4.5 | 1.1 / 4.6 | 1.2 / 4.9 | 1.2 / 4.9 |
| Four materials | 41 | 0.8 / 2.2 | 0.8 / 1.3 | 0.8 / 2.7 | 0.8 / 3.4 |
| Four materials | 401 | 0.8 / 3.3 | 0.7 / 3.1 | 0.8 / 3.3 | 0.8 / 2.9 |
| Alternating mirrored | 41 | 0.9 / 3.4 | 0.8 / 3.3 | 0.8 / 3.6 | 0.8 / 2.4 |
| Alternating mirrored | 401 | 0.8 / 3.5 | 0.7 / 3.3 | 0.8 / 3.4 | 0.8 / 3.5 |
| The Music Room | 41 | 3.9 / 7.2 | 4.2 / 7.1 | — | — |
| The Music Room | 401 | 3.6 / 5.3 | 3.6 / 5.4 | — | — |

The four-material navigation p95 rose 26% in the short sample and fell 12% in the longer one. No 401-frame timing increased more than 25% against the paired baseline. Shared and four-material stationary p95s exceeded the historical 41-frame results by more than 25% at 401 frames, but both revisions showed that difference. Generating 64 rounded boxes took 1.6 → 1.6 ms in the standard runs and 1.6 → 1.5 ms in the extended runs.

**Saved scenes.** With partial reflection, the 100 rotational placements dropped from 15 to 10 draws across five batches (81,544 geometry bytes). The five Lathe placements dropped from four to three draws across two batches (194,312 bytes). Uniform winding still used five and two draws respectively. Across the full saved geometry suite the six fewer draws (2,594 → 2,588) accounted for the entire difference in draw counts. Both revisions submitted 117,214 instances and released all tracked buffers on close.

**Next opportunity.** M5.4 should investigate avoiding builds for edits superseded before rendering. The 63 rendered bevel previews still required 63 builds and 562,968 bytes, peaking at 26,808 geometry and 480,000 instance bytes. The 300 width edits peaked at 35,744 and 640,000 bytes respectively. Keep the [retention trials](#m510) as a control for any proposal to trade memory for fewer rebuilds.

**Reproduction.** Run the grids and room separately with the local scene server running for the room. The last command exercises the [saved fixtures](../tests/rendering/mesh-stress.mjs) in an isolated database.

```sh
npm run --silent bench:mesh
npm run --silent bench:mesh -- 12 231
npm run --silent bench:mesh -- --frames 401
npm run --silent bench:mesh -- --frames 401 12 231
npm run test:inspector-saved
```

<a id="m540"></a>
### M5.4.0 — Interactive mesh editing baseline

**2026-12-18.** [MeshBinding](../src/Renderer/MeshBinding.ts) acquires geometry and a batch before waiting for a replacement drawable. Superseding a request prevents stale publication, but the allocation has already happened. In groups of five width changes, 240 of 300 builds never reached the displayed mesh. The fully rendered bevel gesture has no superseded builds to eliminate.

**Reproduction.** Run `npm run test:inspector-saved` and look for `Mesh editing trials`. The [saved fixture](../tests/rendering/mesh-stress.mjs) uses the real Inspector property targets and an isolated database. One of 100 nested panels changes while 99 retain the original unit box with a 0.25 bevel radius and three segments. The [probe](../tests/rendering/geometry-probe.mjs) measures GPU buffer creation and destruction. The test counts each replacement drawable bound to the edited placement independently of how often it waits for loading to finish.

- **Rendered bevel.** Traverse radii 0.050 through 0.081 and back by 0.001. Wait for each publication and draw all placements at 320 × 200, including GPU completion. Commit and undo.
- **Single width burst.** Submit 300 distinct widths from just above 1 through 2 synchronously. Wait once, verify the final bounds and cancel.
- **Grouped width edits.** Submit the same sequence in 60 groups of five. Wait and check bounds after each group, then commit. Both width workloads isolate replacement work without drawing between edits.

| Workload | Requests | Published | Superseded | Builds | Draws | Geometry buffers / bytes allocated | Instance buffers / bytes allocated |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rendered bevel | 63 | 63 | 0 | 63 | 126 | 252 / 562,968 | 189 / 10,080,000 |
| Single width burst | 300 | 1 | 299 | 300 | 0 | 1,200 / 2,680,800 | 900 / 48,000,000 |
| Grouped width edits | 300 | 60 | 240 | 300 | 0 | 1,200 / 2,680,800 | 900 / 48,000,000 |

Each new surface uses four immutable geometry buffers. Each new batch reserves three instance buffers. The totals above count allocations over the entire gesture, excluding the starting mesh. Only geometry bytes represent mapped uploads. Instance capacity does not measure bytes written. Peaks below include the starting mesh and the instant when a new lease overlaps the superseded one. They exclude JavaScript heap, driver overhead and allocations outside the tracked buffers.

| Workload | Peak surfaces | Peak geometry bytes | Peak instance bytes | Target builds | Target peak surfaces |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rendered bevel | 3 | 26,808 | 480,000 | 63 | ≤ 3 |
| Single width burst | 3 | 26,808 | 480,000 | 1 | ≤ 2 |
| Grouped width edits | 4 | 35,744 | 640,000 | 60 | ≤ 3 |

**Timing.** All [three trials](../tests/performance/mesh-m5.4.0.json) on the M5.3.3 renderer (`803be756`, Apple M1, 8 GiB, headless Chrome 159) agreed on counts and peaks. Median elapsed times were 197.6 ms for the rendered bevel, 112.7 ms for the single burst and 340.0 ms for grouped edits. These whole-gesture times include assertions and publication waits. Only the bevel includes rendering. Commit, cancellation, persistence and history checks run outside the timed intervals. Compare each workload with itself when evaluating changes.

#### Acceptance criteria for M5.4

- **M5.4.1.** Preserve the publication and draw counts above. Build only the latest requested geometry in each synchronous group. Keep the property value, override state and undo availability immediate. Loading must include queued work and settle even without a draw. Avoid fixed debounce delays and additional work on unchanged frames.
- **M5.4.2.** Limit each edited placement to its displayed mesh and one replacement in addition to the shared original. Cap allocations at four geometry buffers (8,936 bytes) and three instance buffers (160,000 bytes) per target build in this fixture. Bound queued requests independently of burst length. Keep [immediate eviction](#m511) and preserve the zero-build behavior for equivalent clamped values.
- **M5.4.3.** Keep the last valid drawable, bounds and picking consistent until publication. Verify that stale, failed, cancelled and disposed requests cannot publish later. Cover commit and cancellation before queued work runs, a single undo entry per committed gesture, undo without rebuilding the shared original, redo, prefab transfer and reopen. Release all tracked buffers on close.
- **M5.4.4.** Repeat three trials under comparable conditions. Compare counts and peaks against the targets and investigate median timing increases over 25%. Check static rendering and navigation against [M5.3.3](#m533). Report any remaining allocation costs separately from visible preview latency.

<a id="m541"></a>
### M5.4.1 — Consolidate geometry previews

**2026-12-18.** [MeshBinding](../src/Renderer/MeshBinding.ts) queues one microtask per binding on the first geometry change. Property updates remain synchronous. The task acquires the latest geometry and material, even if no frame is drawn. Initial creation and material-only changes still start immediately. Separate browser events can each trigger a build, so these results apply to synchronous bursts.

Loading covers both queued and in-flight work. A geometry change immediately releases any pending replacement so an already-resolved material promise cannot publish stale geometry. The displayed drawable and bounds stay in place until replacement succeeds. Detaching the binding cancels queued work.

| Workload | Builds before → after | Published | Geometry bytes allocated | Instance bytes allocated | Peak surfaces |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rendered bevel | 63 → 63 | 63 | 562,968 | 10,080,000 | 3 |
| Single width burst | 300 → 1 | 1 | 8,936 | 160,000 | 2 |
| Grouped width edits | 300 → 60 | 60 | 536,160 | 9,600,000 | 3 |

**Verification.** One `npm run test:inspector-saved` run met all [baseline targets](#m540) for builds, allocations and peaks. The [retention experiment](../tests/rendering/geometry-retention.mjs) now measures 60 width acquisitions from 300 property changes. `npm run test:scene-history` covers stale completions, material changes and disposal before acquisition. `npm run test:rendering` exercises allocation failures, overlapping replacements and device invalidation. M5.4.2 will check resource limits beyond these fixtures. Timing comparisons remain scheduled for M5.4.4.

<a id="m542"></a>
### M5.4.2 — Bound outstanding drawable preparation

**2026-12-18.** With drawable creation deliberately held open, 300 width changes separated by microtask checkpoints started 300 preparations on M5.4.1. Releasing superseded leases freed GPU buffers, but each caller still awaited the shared material load. The same test now starts one preparation while that material is blocked.

[MeshBinding](../src/Renderer/MeshBinding.ts) allows one outstanding preparation per material and two overall per binding. The second slot lets a different material load while the first is slow. When both are occupied, a third material waits for either to settle. The binding retains only the latest requested state and reports loading while waiting. Success or failure frees a slot. Superseded completions cannot publish or report errors. Disposal drops queued work and releases leases immediately.

The limit covers both Mesh and Cube bindings. It does not cancel shared material loads. Up to two obsolete preparations can retain JavaScript references until their promises settle, even after GPU buffers are destroyed. If both loads stall, the last valid drawable stays visible and the latest request waits. No polling or scheduling occurs on unchanged frames.

**Verification**

- `npm run test:scene-history` exercises 300 edits with the same blocked material, a switch to a second material and 300 further changes. Rejecting an obsolete request starts only the latest replacement. The test also covers late completion and disposal with both slots occupied.
- `npm run test:rendering` uses [64-segment beveled boxes](../tests/rendering/geometry-lifetime.mjs) with delayed drawable creation and real GPU buffers. Across initial creation and 303 edits, four builds allocated 16 geometry and 12 instance buffers. The isolated placement peaked at two surfaces and 320,000 instance bytes. Both counts returned to zero on close. Separate checks inject allocation and material failures.
- `npm run test:inspector-saved` checks the [M5.4.1 budgets](#m541) with a shared original, including fully rendered bevel previews and grouped edits.

<a id="m543"></a>
### M5.4.3 — Editing during drawable replacement

**2026-12-18.** The [editing fixture](../tests/rendering/mesh-editing.mjs) delays publication of one real drawable while other placements continue updating. Releasing the delayed result also lets the test detect a stale drawable that briefly received a lease before a newer result replaced it. The checks passed with the M5.4.2 renderer unchanged.

| Command | Coverage |
| --- | --- |
| `npm run test:scene-history` | Cancel before acquisition, during preparation and after publication. Each restores the inherited value and bounds with zero property writes, undo entries or local overrides. Committing several queued changes saves the final value once and creates one undo entry. |
| `npm run test:inspector-saved` | Compare outlined frames, shadow caster identity, world bounds and ray hits while widening a panel. The displayed surface stays consistent through cancellation and a commit followed by undo and redo before the original replacement finishes. Undo reuses the shared mesh. Removing the component or closing the scene during preparation prevents late publication. |
| `npm run test:rendering` | Exercise allocation failures, rejected preparations, recovery, stale completions and device replacement in the [lifetime checks](../tests/rendering/geometry-lifetime.mjs). |

The [nested prefab test](../tests/rendering/mesh-stress.mjs) also reverts a pending width override, undoes the revert and applies the pending override to Rack. Revert leaves all 100 panels on the original mesh. Apply converges on one shared replacement. Transfer undo, redo and 20 reopen cycles verify inheritance and persistence. These checks run outside the timed gestures. Compare the individual editing workloads against [M5.4.0](#m540) because the extra history operations change whole-suite totals.

<a id="m544"></a>
### M5.4.4 — Editing and rendering results

**2026-12-18.** Consolidating synchronous edits reduced the median time for a burst of 300 widths by 97.2% and for 60 groups of five widths by 25.0%. Rendering all 63 bevel previews took essentially the same time. The reduction depends on how many requests are superseded before acquisition.

**Method.** The [individual trials and preview samples](../tests/performance/mesh-m5.4.4.json) compare M5.4.0 (`46b93e0a`) with M5.4.3 (`ba64abc4`) on an Apple M1 with 8 GiB RAM, headless Chrome 159.0.8154.108 and WebGPU Metal 3. Each workload ran in three sequential pairs. M5.4.0 ran first in pairs one and three, M5.4.3 first in pair two. Both used the same [preview timers](../tests/rendering/mesh-stress.mjs) and retained their own allocation assertions. The renderer at M5.4.0 matches the [original baseline](#m540) at `803be756`. Only MeshBinding changed in production between the paired revisions.

#### Editing

One of 100 nested panels changed while its siblings retained the original rounded box. Each row compares the median elapsed time of three gestures. The totals include readiness waits and fixture checks. Commit, cancellation, persistence and history replay run outside the timer.

| Gesture | Requests | Publications | Builds before → after | Elapsed ms before → after | Change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rendered bevel | 63 | 63 | 63 → 63 | 190.9 → 191.4 | +0.3% |
| Single width burst | 300 | 1 | 300 → 1 | 110.9 → 3.1 | −97.2% |
| Grouped width edits | 300 | 60 | 300 → 60 | 351.6 → 263.7 | −25.0% |

**Rendered preview latency.** Each bevel sample starts immediately before the Inspector preview call. Publication ends when the runtime binds the replacement. Frame completion ends after the fixture observes readiness, checks the buffers, draws all 100 placements at 320 × 200 and waits for the GPU. It includes polling overhead and excludes monitor presentation. The width tests intentionally skip drawing, so their totals describe edit processing only.

| Time from preview request | Median ms before → after | p95 ms before → after |
| --- | ---: | ---: |
| Drawable bound | 0.3 → 0.3 | 0.5 → 0.5 |
| Frame completed on GPU | 2.5 → 2.4 | 6.4 → 5.9 |

Each statistic is the median of three trial statistics, using nearest rank for p95. All trials submitted 126 draws for the bevel sweep. The 0.1 ms median difference in frame completion is too small to establish a noticeable improvement.

**Allocations.** Each cell compares M5.4.0 → M5.4.3 in bytes. Cumulative geometry counts mapped uploads. Cumulative instance storage counts reserved buffer capacity, which differs from bytes written. Peaks include the shared original. All three trials agreed on counts and bytes.

| Gesture | Geometry allocated | Instance storage allocated | Peak geometry | Peak instance storage |
| --- | ---: | ---: | ---: | ---: |
| Rendered bevel | 562,968 → 562,968 | 10,080,000 → 10,080,000 | 26,808 → 26,808 | 480,000 → 480,000 |
| Single width burst | 2,680,800 → 8,936 | 48,000,000 → 160,000 | 26,808 → 17,872 | 480,000 → 320,000 |
| Grouped width edits | 2,680,800 → 536,160 | 48,000,000 → 9,600,000 | 35,744 → 26,808 | 640,000 → 480,000 |

Every build used four geometry buffers and three instance buffers. The single burst reduced the peak from three surfaces to two. Grouped edits reduced it from four to three. The rendered sweep held at three. All six saved-scene runs ended with zero tracked buffers.

#### Static rendering and navigation

Each timing cell gives median / p95 in milliseconds, aggregated as for the bevel sweep. The grids used 64 boxes at 320 × 200. The Music Room used its saved camera at 1400 × 1050 and read-only API requests.

| Workload | Frames | Still before | Still after | Moving before | Moving after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shared | 41 | 0.9 / 3.3 | 0.8 / 4.1 | 0.8 / 2.6 | 0.8 / 2.8 |
| Shared | 401 | 0.8 / 3.2 | 0.8 / 3.2 | 0.8 / 3.1 | 0.8 / 2.9 |
| Unique | 41 | 1.2 / 4.8 | 1.1 / 3.7 | 1.1 / 4.1 | 1.1 / 5.2 |
| Unique | 401 | 1.1 / 4.4 | 1.1 / 4.2 | 1.3 / 5.1 | 1.2 / 4.8 |
| Four materials | 41 | 0.8 / 3.2 | 0.8 / 1.8 | 0.8 / 3.2 | 0.8 / 2.7 |
| Four materials | 401 | 0.8 / 3.4 | 0.8 / 3.1 | 0.8 / 3.2 | 0.8 / 3.1 |
| Alternating mirrored | 41 | 0.8 / 3.2 | 0.8 / 3.3 | 0.8 / 1.7 | 0.8 / 2.6 |
| Alternating mirrored | 401 | 0.8 / 3.2 | 0.7 / 3.1 | 0.8 / 3.3 | 0.8 / 3.1 |
| The Music Room | 41 | 3.9 / 7.2 | 3.8 / 5.6 | — | — |
| The Music Room | 401 | 3.4 / 5.1 | 3.4 / 5.2 | — | — |

**Outlier checks.** At 41 frames, navigation p95 rose 27% for unique meshes and 53% for alternating reflections against the paired baseline. Stationary p95 for shared and four-material grids also exceeded the historical [M5.3.3](#m533) values by over 25%. At 401 frames, no median or p95 increased more than 25% against either the paired or historical 401-frame results. The short-sample increases did not persist.

All draw counts, geometry builds, measured buffer capacities and warm instance uploads matched M5.3.3. The mirrored grid retained two draws, and The Music Room retained 24 draws for 331 placements. Both revisions generated 64 rounded boxes in a median of 1.6 ms at both sample lengths.

#### Reproduction and follow-up

Run `npm run test:inspector-saved` with the matching game-server checkout (`502b739`). Read the `Mesh editing trials` JSON for individual gestures. Use `bevel.preview.publicationMs` and `bevel.preview.frameMs` for the 63 samples in request order. For historical runs, add the two timers to M5.4.0 without changing its expected pending buffers. Use the [M5.3.3 commands](#m533) for grid and read-only room comparisons. Keep benchmark processes sequential.

The 31 revisited bevel radii still rebuild, and each new batch reserves 160,000 instance bytes even for a single edited placement. Separate input events can still produce separate builds. Keep [immediate eviction](#m511) and evaluate remaining costs with higher-detail shapes before introducing a cache. M5.5 should verify disposal during pending work, scene switching and renderer recreation, including private and overflow batches.

<a id="m550"></a>
### M5.5.0 — Mesh ownership and lifetime audit

**2026-12-18.** A cached scene keeps its mesh leases when it leaves the viewport. Permanent removal releases those leases. The lifetime checks therefore count the placements that still own resources across the entire project, including inactive scenes. The final project-close checkpoint requires zero managed resources in an isolated fixture.

#### Ownership and release points

| Owner | Resources | Release or transfer |
| --- | --- | --- |
| [SceneProjectItem](../src/Project/Types/SceneProjectItem.ts) and [Project](../src/Project/Types/Project.ts) | Loaded scenes, including inactive scenes | Switching calls `Scene.removeScene()` and retains the cached scene. `Project.releaseScenes()` disposes cached items and the active scene if it was outside the project tree. A load that finishes after item disposal must discard its scene. |
| [Scene](../src/Scene/Types/Scene.ts) and [SceneNode](../src/Scene/Types/SceneNode.ts) | One binding per active Mesh or legacy Cube component on a placement | Reparenting preserves bindings. Removing the component disposes its binding. Removing a subtree from the scene index or disposing the scene releases bindings throughout that subtree. |
| [MeshBinding](../src/Renderer/MeshBinding.ts) | One displayed lease and at most one pending replacement | The previous drawable survives until successful publication. Failure releases the replacement. Superseding an edit revokes stale publication rights. Disposal cancels queued work and releases leases without waiting for shared material loads. |
| [GeometryManager](../src/Renderer/GeometryManager.ts) | One entry per live effective geometry key on the current device | Every lease belongs to one entry and one batch. Final release evicts the entry immediately. Device invalidation removes old entries before callbacks can reacquire the same keys. |
| [MeshBatchPool](../src/Renderer/MeshBatchPool.ts) | Material reservations, resolved shared batches and placement-private batches | A batch can appear in both maps. Count its users once. Splitting and rejoining transfer users. Zero users dispose the batch and any overflow. |
| [Drawable](../src/Renderer/Drawables/Drawable.ts) and [SceneGraph](../src/Renderer/Drawables/SceneNodes/SceneGraph.ts) | Extra batches beyond 1,000 submitted instances per base batch | The parent drawable owns overflow. The graph registers it for cleanup. Frame completion trims unused batches. Changing graphs on overflow allocation, clearing the canvas or disposing the parent clears the old pool. Overflow adds no placement leases. |
| [GeometryResource](../src/Renderer/Drawables/GeometryResource.ts) | CPU surface data and four immutable GPU buffers | One reference belongs to the manager and one to each live mesh batch, including overflow. The final reference destroys all four buffers. A separately owned batch can outlive manager eviction and must be disposed by its owner. |

#### Measurement contract

The test-only [geometry probe](../tests/rendering/geometry-probe.mjs) exposes `ownership(stage, bindings)` for isolated managed fixtures. Take snapshots after a transition, outside timed frames. The result contains numbers only. Supply all relevant bindings, including retired bindings when checking late completions, to include the asynchronous counters.

- **Geometry.** Count typed-array bytes once per managed surface. Count GPU buffer sizes separately because uploads may include alignment padding. Verify the device, key, reference count and ownership of live buffers.
- **Instances.** Distinguish unresolved reservations, shared and private base batches, and overflow. Each batch reserves 128,000 CPU matrix bytes plus 32,000 packed instance bytes and three GPU buffers totaling 160,000 bytes. The CPU figure here includes the packed data omitted from the matrix-only [M5.3.3](#m533) metric.
- **Work.** Displayed plus pending leases must equal the manager's lease total when the complete binding list is supplied. Count queued microtasks, requests waiting for capacity and occupied preparation slots separately. A superseded preparation can remain outstanding with no lease. Verify immediate release, then settle delayed promises and require all counters to reach zero.
- **Scope.** The snapshot assumes all tracked buffers belong to managed meshes. Use dedicated checks for unmanaged copies, billboards and intentionally idle retention experiments. CPU byte counts exclude JavaScript object overhead, winding scratch arrays and objects still reachable through obsolete promises. GPU counts report explicit buffer lifetime. Neither counter measures process memory, garbage collection or physical driver reclamation.

#### Baseline checkpoints

Run `npm run test:inspector-saved` and inspect the `ownership` section of the [saved-scene results](../tests/rendering/saved-geometry.mjs). These checkpoints use two scenes containing identical cubes. Each byte column gives the amount on each side, CPU and GPU, for this fixture.

| Checkpoint | Displayed leases | Surfaces | Shared batches | Geometry bytes per side | Instance bytes per side |
| --- | ---: | ---: | ---: | ---: | ---: |
| First scene detached and cached | 2 | 1 | 1 | 1,032 | 160,000 |
| Both scenes cached after switching back | 4 | 1 | 1 | 1,032 | 160,000 |
| Project closed | 0 | 0 | 0 | 0 | 0 |

Run `npm run test:rendering` for the [ownership checks](../tests/rendering/geometry-lifetime.mjs) and [instance capacity checks](../tests/rendering/instance-capacity.mjs). A Cube and equivalent Mesh shared one reservation. A private split doubled instance storage to 320,000 bytes per side. Rejoining restored 160,000 bytes. At 2,001 submitted placements one base batch used two overflow batches. In the delayed replacement fixture, disposal left one outstanding preparation and zero leases. All counters reached zero after completion.

#### Remaining coverage and acceptance

- **M5.5.1.** Exercise shared Mesh and Cube placements, private splits, component and subtree removal during replacement, reparenting, undo and redo. Verify sibling identities, immediate final eviction, and fresh acquisition after eviction. No late completion may restore a deleted placement.
- **M5.5.2.** Combine private and overflow batches with cached scene switches. Check before and after the next frame because overflow trimming occurs at frame completion. Cover project closure during loading and an active scene outside the project tree. Verify ownership before closure and zero resources after disposal.
- **M5.5.3.** The current renderer recreation test closes scenes and restarts tracking after renderer initialization because 2D buffers share instance labels. Track surviving mesh ownership across that gap. Distinguish same-device canvas replacement from device loss. Test queued and blocked edits, including bindings without a displayed lease, and stale callbacks after reacquisition. Automatic renderer recovery is outside this verification.
- **M5.5.4.** Repeat the combined transitions. Compare equivalent checkpoints for growth, publish peak and final byte counts, and report asynchronous work before and after settlement. Keep instrumentation out of production paths.

<a id="m551"></a>
### M5.5.1 — Deletion and history with shared geometry

**2026-12-18.** Run `npm run test:inspector-saved` for the [removal fixture](../tests/rendering/mesh-removal.mjs). Two scene-owned Mesh nodes and two placements of the same legacy Cube prefab initially share one unit-box surface and one batch. The fixture drives persisted scene operations while delaying individual drawable replacements. The private tint and temporary width changes are runtime-only so restoring a node uses its saved definition.

| Transition | Verified result |
| --- | --- |
| Remove the Board mesh during preparation | Board stays in the tree. Three placements retain the original batch. The late result cannot publish. Undo, redo and undo again reuse live geometry. |
| Move Board under Group, undo and redo during preparation | The same binding and pending lease survive all three moves. The prepared width becomes visible in the new location. |
| Delete Group with a private tint and a pending child replacement | The private batch and replacement surface are released. Both prefab placements keep their original shared batch. Late completion acquires no lease. |
| Undo and redo Group deletion | Both restored meshes reuse the sibling geometry without a build. Redo leaves two submitted placements. |
| Delete an ordinary wrapper containing a prefab | The nested placement releases its lease and the other placement keeps its drawable and batch. See the [history limitation](scene-history-testing.md#mixed-subtree-history). |
| Delete the final prefab placement, undo and redo | Deletion leaves zero tracked buffers before another frame. Undo builds once with fresh vertex and instance buffers. Redo returns to zero. |

The ownership checks passed without changes to production resource management. The mixed-subtree history limitation is separate from GPU cleanup.

<a id="m552"></a>
### M5.5.2 — Cached scene switches and project closure

**2026-12-18.** Run `npm run test:inspector-saved` and inspect the `Mesh scene switching` JSON. The [switching fixture](../tests/rendering/mesh-switching.mjs) loads two scenes from the isolated project. One contains 32 prefab groups of 32 rounded panels. A live tint gives one panel a private batch. The other 1,023 panels occupy one shared batch and one overflow batch. The small scene contains two panels using the same surface and shared batch.

Both scenes remain cached during three round trips per project opening. The large scene submits three draws and the small scene submits one. Each switch retains the previous overflow state until the destination's first frame finishes. Returning to the large scene allocates exactly three new instance buffers for overflow. Within each run the original surface, shared batch, private batch and tint handle remain live until project closure.

| Checkpoint | Leases | Surfaces | Shared | Private | Overflow | Reserved | Instance bytes per side |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Large frame complete or before small frame | 1,026 | 1 | 1 | 1 | 1 | 0 | 480,000 |
| Small frame complete or before large frame | 1,026 | 1 | 1 | 1 | 0 | 0 | 320,000 |
| Large scene active with a pending replacement in the cached scene | 1,027 | 2 | 1 | 1 | 1 | 1 | 640,000 |
| Immediately after project closure | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

**Closure during editing.** The first run closes with both scenes in the project tree. The second simulates a refreshed folder listing that omits the active scene, exercising the explicit active-scene fallback in [Project.releaseScenes](../src/Project/Types/Project.ts). Both runs close with one queued geometry change and one delayed drawable. The queued change never builds. All tracked buffers and overflow registrations disappear immediately. One obsolete preparation remains until the test releases the delayed result. It cannot publish, and the [ownership counters](#m550) then all reach zero.

**Closure during scene loading.** Two callers share a single load. The fixture closes the project after the two-panel scene has acquired its leases and before [SceneProjectItem](../src/Project/Types/SceneProjectItem.ts) receives it. The item disposes the late scene, returns no scene to either caller and stays empty. The final check finds no live mesh resources.

<a id="m553"></a>
### M5.5.3 — Renderer recreation and device invalidation

**2026-12-18. Same device.** The [saved scene fixture](../tests/rendering/mesh-switching.mjs) keeps both scenes cached through canvas replacement and renderer recreation. The [test probe](../tests/rendering/geometry-probe.mjs) tracks instance allocations during mesh construction so 2D buffers with identical labels no longer require a gap in tracking. Both transitions preserve all 1,026 leases, the shared geometry and the original shared and private batches. Each releases the old overflow batch, reducing instance storage from 480,000 to 320,000 bytes on each of the CPU and GPU. The next frame draws 1,024 panels in three draws and recreates one overflow batch without rebuilding geometry.

**Device replacement and loss.** A queued geometry change or a material change waiting for a preparation slot can own no lease and miss its invalidation callback. [GeometryManager](../src/Renderer/GeometryManager.ts) now advances a device revision before invalidating leases. [MeshBinding](../src/Renderer/MeshBinding.ts) uses it to retire obsolete work and keep late completions from releasing a new request's slot, even when the material ID matches. This requires no per-frame binding scan.

**Verification.** The [WebGPU lifetime test](../tests/rendering/geometry-lifetime.mjs) uses real devices and controlled drawable preparation. It checks disposal of shared, private and overflow buffers, explicit reacquisition, late success and failure, and zero tracked buffers after loss. Automatic recovery of the renderer and its material, texture and pipeline caches remains outside this milestone. The saved project, rendering and scene history suites passed with `npm run test:inspector-saved`, `npm run test:rendering` and `npm run test:scene-history`.

<a id="m554"></a>
### M5.5.4 — Repeated mesh lifecycle measurements

**2026-12-18.** All ten cycles matched the first cycle at each of 54 ownership checkpoints, including allocation totals and peaks checked separately at the end of each cycle. The [test harness](../tests/rendering/mesh-lifecycle.mjs) compares snapshots in order and retains only numbers and stage names. The [recorded results](../tests/performance/mesh-m5.5.4.json) report one cycle because all ten matched.

**Saved scenes.** Run `npm run test:inspector-saved` and inspect `Mesh lifecycle trials` and `Mesh scene switching`. One browser session and probe span all cycles. Each cycle consumes a fresh saved tree for editing, component removal, reparenting, subtree deletion and undo/redo. It then exercises both [closure paths](#m552), three large-to-small-to-large round trips per path, one canvas and renderer replacement, and a late scene load. Each cycle built 10 surfaces and allocated 40 geometry buffers (49,840 bytes) and 69 instance buffers (3,680,000 bytes) cumulatively.

| Checkpoint | CPU geometry bytes | GPU geometry bytes | CPU instance bytes | GPU instance bytes | Pending leases | Queued edits | Preparations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Small frame | 8,936 | 8,936 | 320,000 | 320,000 | 0 | 0 | 0 |
| Large frame | 8,936 | 8,936 | 480,000 | 480,000 | 0 | 0 | 0 |
| Before close, at peak | 17,872 | 17,872 | 640,000 | 640,000 | 1 | 1 | 1 |
| Immediately after close | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| After settlement and at cycle end | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

One superseded preparation remained immediately after component removal, subtree deletion and project closure. Each settled without publishing. CPU peaks sample managed typed arrays at checkpoints. GPU peaks track buffer creation and destruction, including transient allocations between checkpoints. The [measurement scope](#m550) excludes browser heap overhead and physical driver reclamation.

**Device lifetime.** Run `npm run test:rendering` and inspect `lifetimeCycles` and `releasedBuffers`. Each of ten independent [device trials](../tests/rendering/geometry-lifetime.mjs) destroyed 152 tracked buffers on the original device. Separate checks found zero live mesh buffers on the replacement device after loss and late releases. These trials use controlled material preparation and are separate from the saved-scene byte totals.

<a id="m56"></a>
### M5.6 — Final performance comparison

**2026-12-18.** [Individual trials](../tests/performance/mesh-m5.6.json) for `56cf8cf0` on Apple M1, 8 GiB, macOS arm64, headless Chrome 159.0.8154.108, WebGPU Metal 3 and game-server `502b739`. Three sequential runs per workload used the same machine and browser. Each timing cell gives the median of three trial results in milliseconds. Frame pairs show median / nearest-rank p95 and include GPU queue completion. The original [M5.0 measurements](#m50) varied considerably across sessions, so the comparisons below use fresh M1.4 and M5.0 runs for the original workloads. Revisions ran in blocks, which limits conclusions about small timing differences.

#### Resource use

Each 320 × 200 grid contains 64 boxes with a 0.1 radius and three bevel segments. The 1400 × 1050 room uses the original 331 cubes, 24 materials and fixed Reference Photo camera. Each unique surface required one build and four buffers. CPU geometry, GPU geometry and initial geometry uploads had identical byte counts in these scenes. Warm rendering and navigation produced zero geometry builds, allocations or writes. Instance transfers continued each frame.

| Workload | Geometry bytes per side | Batches M5.0 → M5.6 | Draws M5.0 → M5.6 | CPU matrix bytes M5.6 | GPU instance bytes M5.0 → M5.6 | Warm instance writes / bytes M5.6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Shared | 8,936 | 1 → 1 | 1 → 1 | 128,000 | 160,000 → 160,000 | 3 / 10,240 |
| Unique | 571,904 | 64 → 64 | 64 → 64 | 8,192,000 | 10,240,000 → 10,240,000 | 192 / 10,240 |
| Four materials | 8,936 | 64 → 4 | 64 → 4 | 512,000 | 10,240,000 → 640,000 | 12 / 10,240 |
| Mirrored | 8,936 | 1 → 1 | 64 → 2 | 128,000 | 160,000 → 160,000 | 3 / 10,240 |
| The Music Room | 1,032 | 331 → 24 | 331 → 24 | 3,072,000 | 52,960,000 → 3,840,000 | 72 / 52,960 |

The room retained the [material batching savings](#m525) of 92.7% fewer draws and 46.8 MiB less GPU instance capacity. CPU matrix storage fell from 169,472,000 to 3,072,000 bytes. This column excludes packed instance data, which the lifecycle fixture counts separately. The mirrored grid retained [two winding draws](#m533) on a single batch. All current counts and uploads matched [M5.4.4](#m544).

#### Rendering and generation

| Workload | Camera | M5.0, 41 frames | M5.6, 41 frames | M5.6, 401 frames |
| --- | --- | ---: | ---: | ---: |
| Shared | Still | 1.1 / 3.8 | 0.9 / 3.6 | 0.8 / 3.5 |
| Shared | Moving | 0.9 / 2.3 | 0.8 / 2.6 | 0.8 / 3.6 |
| Unique | Still | 1.2 / 3.6 | 1.1 / 4.7 | 1.0 / 4.8 |
| Unique | Moving | 1.1 / 4.2 | 1.1 / 4.1 | 1.3 / 4.9 |
| Four materials | Still | 1.1 / 3.5 | 0.8 / 2.5 | 0.8 / 3.6 |
| Four materials | Moving | 1.1 / 4.1 | 0.8 / 3.5 | 0.8 / 3.3 |
| Mirrored | Still | 0.9 / 2.6 | 0.8 / 2.9 | 0.8 / 2.7 |
| Mirrored | Moving | 0.9 / 3.4 | 0.8 / 3.8 | 0.7 / 2.8 |
| The Music Room | Still | 8.6 / 12.0 | 3.9 / 6.3 | 3.6 / 5.3 |

The room median fell 55% and p95 fell 48% in the 41-frame comparison. Generating 64 rounded boxes took 1.7 ms on M5.0 and 1.6 ms now. On the unchanged [M1 cube workload](#m50), generating 1,000 cubes took 2.8 ms on M1.4 and 2.7 ms now. Warm frames with 64 cubes took 1.2 and 0.9 ms respectively over 21 frames. Both revisions shared one 1,032-byte surface with four buffers and one draw.

**Timing investigation.** Against M5.4.4, four 41-frame p95s crossed the 25% threshold. They increased by 27% for stationary unique boxes, 39% and 30% for stationary and moving four-material grids, and 46% for moving mirrored boxes. No 401-frame median or p95 crossed the threshold against [M5.3.3](#m533) or M5.4.4.

The stationary unique grid also exceeded the fresh M5.0 p95 by 31% at 41 frames. Repeating the M5.0 grids with only the fixture's frame count changed to 401 gave 4.9 ms for this p95, compared with 4.8 ms now. No grid timing exceeded the extended M5.0 result by more than 25%. The longer samples and editing controls revealed no sustained regression requiring a production change.

#### Editing and cleanup

The [Inspector workload](#m544) edits one of 100 nested panels at 320 × 200. The burst issues all width requests together. The grouped sweep awaits every fifth request. Only the bevel test renders each preview.

| Gesture | Builds M5.4.0 → M5.6 | Geometry upload bytes M5.6 | M5.4.4 ms | M5.6 ms |
| --- | ---: | ---: | ---: | ---: |
| 63 bevel previews | 63 → 63 | 562,968 | 191.4 | 195.3 |
| 300 widths in one burst | 300 → 1 | 8,936 | 3.1 | 3.0 |
| 300 widths in groups of five | 300 → 60 | 536,160 | 263.7 | 260.1 |

The grouped sweep took 362 ms in the [original M5.0 run](#m50) and 343.3 ms in its [M5.2.5 comparison](#m525). All current geometry and instance allocation totals, peaks and publication counts matched M5.4.4. Undo reused the original surface.

The median time to bind a replacement rose from 0.3 to 0.4 ms against M5.4.4, crossing the 25% investigation threshold by one 0.1 ms timer increment. Binding p95 held at 0.5 ms. GPU frame completion moved from 2.4 / 5.9 to 2.5 / 6.2 ms. These times exclude display presentation.

**Editing control.** To isolate the production changes from the expanded lifecycle tests, three pairs ran the saved geometry portion of the M5.4.4 fixture on both revisions. Each run stopped before the unrelated Inspector UI tests. The middle pair reversed the revision order. Both revisions bound replacements in 0.4 / 0.5 ms. Frame completion measured 2.4 / 6.1 ms on `6c2d4965` and 2.4 / 6.8 ms on `56cf8cf0`. The original binding difference did not reproduce under the same fixture.

#### Remaining costs and reproduction

- Retain [immediate eviction](#m511). The bevel sweep still rebuilt 31 revisited radii. Reconsider a bounded cache if higher-detail shapes show a repeatable preview delay.
- A unique shape or private material batch still reserves capacity for 1,000 placements. The unique grid used 10,240,000 GPU instance bytes to upload 10,240 bytes per frame. Measure occupancy on the rebuilt room before changing capacity or pooling.
- Each trial ran the [ten lifecycle cycles](#m554) with 54 checkpoints per cycle. Peak managed geometry and instance storage reached 657,872 bytes on each side. Closure released all tracked buffers immediately. One obsolete preparation settled without publishing and all final counters reached zero. This measures explicit ownership, excluding JavaScript heap overhead and physical GPU reclamation.
- Run the following commands sequentially three times. The room commands use read-only API requests against the original database served on localhost:3000. The saved tests use an isolated database. For the historical runs use `5ed9e4f1` with the geometry runner and `ccc79561` with both 41-frame mesh commands.

```sh
npm run --silent bench:mesh
npm run --silent bench:mesh -- 12 231
npm run --silent bench:mesh -- --frames 401
npm run --silent bench:mesh -- --frames 401 12 231
npm run --silent bench:geometry
npm run --silent test:inspector-saved
```

<a id="m6"></a>
## M6 — Rebuild and evaluate The Music Room

Use the existing **The Music Room** project, **Reference Photo** camera and **4:3 Output** view. The reference photograph is `IMG_6756.HEIC`. Preserve the original scene and capture a baseline before editing a working copy. Follow the [camera workflow](camera-system.md) to keep the comparison reproducible.

- [x] [M6.0](#m60) Preserve the original, create an independent working copy and capture the baseline.
- [x] [M6.1](#m61) Rebuild the coffee table. Compare its corner silhouettes, edge highlights, apron and turned legs against the photograph.
- [x] [M6.2](#m62) Refine the piano cabinetry, bench, sofa cushions, instrument case and picture frames with beveled boxes.
- [x] [M6.3](#m63) Replace block-built stands, lamp stems, shades and vase sections with rotational shapes.
- [x] [M6.4](#m64) Capture matched views at the same resolution, camera pose, field of view, lighting and materials. Inspect a second angle for hidden gaps, floating parts and intersections.
- [x] [M6.5](#m65) Record visual improvements, geometry counts and performance changes. List remaining differences under geometry, materials, lighting or camera framing so each can inform the next project.

**Acceptance.** Reopen the working copy and reproduce the comparison. Attach or link the baseline and revised captures, record the review outcome and preserve the original project. Judge this milestone on silhouette and surface shape. Fabric folds, realistic reflections and soft shadows remain separate work.

<a id="m60"></a>
### M6.0 — Working copy and baseline

**2026-12-18.** Use **The Music Room — Geometry Study** (local project 14, scene 252) for all modeling changes. Keep **The Music Room** (project 12, scene 231) as the read-only reference. The working copy is saved in the local editor database and server uploads. This repository contains the comparison images and measurements.

The copy has its own folder tree, 370 nodes, 370 scene objects, 706 components, 27 materials, one shader and 27 textures with independent files. The default camera, material assignments, shader texture default and material texture references point to the copied records. Reopening the copy and comparing the remapped hierarchy, component values and texture contents verified the copy. Source records and file contents matched their pre-copy checksums after testing.

| View | Position XYZ | Rotation XYZ in radians | Changed pixels after reopening |
| --- | --- | --- | ---: |
| [Reference Photo Output](mesh-comparisons/music-room-m6-output.png) | −0.49, 1.54, 3.25 | −0.269, −0.135, −0.04 | 0 |
| [Coffee table from the sofa side](mesh-comparisons/music-room-m6-angle.png) | 1.42, 1.24, 2.54 | −0.32, 0.55, 0 | 0 |

Both views used 1400 × 1050 Output, 4:3, a 45° vertical field of view and unchanged lights and materials. The second view used a temporary runtime pose. The saved default is Reference Photo, node 1036240473 in the copy. The two projects produced identical PNGs for each view, so each link serves both projects. Use these poses again for M6.4.

**Baseline performance.** The [three paired trials](../tests/performance/mesh-m6.0.json) used the [M5.6 setup](#m56) with 41 stationary frames per run and reversed order in the second pair. Median / p95 frame times were 3.8 / 6.9 ms for the original and 4.0 / 6.1 ms for the copy, taking the median of each statistic. Both submitted 331 Cube placements with 24 active materials in 24 main-pass draws. One shared surface used 1,032 geometry bytes per side and four GPU buffers. Instance buffers reserved 3,840,000 GPU bytes and uploaded 52,960 bytes per warm frame.

Reproduce the original with `npm run --silent bench:mesh -- 12 231` and, only before M6.1, the untouched copy with `npm run --silent bench:mesh -- 14 252`. The runner asserts the original cube layout. For subsequent modeling comparisons, measure the revised scene separately so the original regression check remains intact.

<a id="m61"></a>
### M6.1 — Coffee table

**2026-12-18.** Open **The Music Room — Geometry Study**, project 14, scene 252, and select **Coffee table**. The rebuild is saved in the local database. Inspect the group from the Reference Photo camera in 4:3 Output and from the [temporary side pose](#m60).

| View | M6.0 | M6.1 |
| --- | --- | --- |
| Reference Photo | [Original](mesh-comparisons/music-room-m6-output.png) | [Rebuilt](mesh-comparisons/music-room-m61-output.png) |
| Sofa side | [Original](mesh-comparisons/music-room-m6-angle.png) | [Rebuilt](mesh-comparisons/music-room-m61-angle.png) |

The 16 structural cubes became 34 beveled boxes and 20 lathes sharing ten surface definitions. The layered top uses a shallow vertical scale to keep the lip thin around broad corners. The inset uses the project's existing Marquetry finish. Each corner group contains a fluted post, seven reeds, a knee and rosette, a tapered leg and a pad foot. The four legs share one profile. The table moved slightly toward the piano and widened to better match the photograph. The book and loose music retained their local transforms.

**Visual review.** The rounded lip now carries an edge highlight across the front corners. The flatter apron ends in vertical fluting, and the side view shows the curved transition from each knee to its narrower leg. The photograph has a scalloped outline, twisted lower trim and carved cabriole legs. The modeled edge follows a rounded rectangle, the trim is smooth and the leg curves use tilted rotational profiles. The existing wood grain and inlay are brighter than the photograph.

**Verification.** The saved scene reopened at both M6.0 poses. The original project checksum, copied materials, shader, texture contents, default camera and 673 components outside the replaced structure matched the baseline. The scene now submits 315 Cube and 54 Mesh placements. Main-pass draws rose from 24 to 35, geometry storage from 1,032 to 220,224 bytes per side and GPU instance capacity from 3,840,000 to 5,600,000 bytes.

The [measurements](../tests/performance/mesh-m6.1.json) used a temporary copy of the room benchmark with expectations adjusted for 369 placements, 25 active materials, 11 surfaces and 35 batches. The revised 41-frame median / p95 was 4.8 / 8.5 ms. Three longer 401-frame pairs measured 3.6 / 5.4 ms for the original and 4.2 / 6.2 ms for the revision. The higher short-sample p95 did not persist above the 25% investigation threshold. Warm frames added no geometry builds or uploads. The original benchmark remains unchanged.

<a id="m62"></a>
### M6.2 — Piano, bench, sofa, instrument case and frames

**2026-12-18.** Reopen **The Music Room — Geometry Study** (local project 14, scene 252). The revised scene uses 93 beveled Mesh placements across these furnishings. Seventy replaced existing cubes and 23 add details. The original project's checksum matched M6.0. The coffee table, keyboard, saved camera, lights and all objects outside these furnishings matched the M6.1 snapshot. The material definitions, shader and texture contents were unchanged.

| View at 1400 × 1050 | M6.1 | M6.2 |
| --- | --- | --- |
| Reference Photo | [Before](mesh-comparisons/music-room-m61-output.png) | [After](mesh-comparisons/music-room-m62-output.png) |
| Sofa side | [Before](mesh-comparisons/music-room-m61-angle.png) | [After](mesh-comparisons/music-room-m62-angle.png) |

**Visual review.** The piano has rounded cheeks, cabinet trim and brackets beneath the key bed. The bench has a softened lid, slimmer legs, knees and pads. The sofa has fuller seat and back cushions, rounded armrests and repositioned pillows. The instrument case has rounded shoulders, a raised pocket and a grip with anchors. Its tilt and height place it against the west wall on the carpet. The four frames have beveled rims and inner borders around the existing prints.

Compared with the photograph, the upholstery still lacks folds and the instrument case has a simplified waist. The wood finish, artwork and light response also differ. The second angle makes the case silhouette and front bench legs easier to inspect.

**Rendering cost.** The temporary benchmark used the M5.6 room workload with counts adjusted for 245 Cube and 147 Mesh placements, 25 active materials and the measured geometry in each design. The [individual trials](../tests/performance/mesh-m6.2.json) include three runs per sample length per design. The table gives median / p95 in milliseconds, aggregated as in [M6.1](#m61).

| Scene | Surfaces | Main draws | Geometry bytes per side | GPU instance bytes | 41 frames | 401 frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M6.1 | 11 | 35 | 220,224 | 5,600,000 | 4.8 / 8.5 | 4.2 / 6.2 |
| M6.2 first design | 29 | 64 | 556,112 | 10,240,000 | 5.3 / 8.8 | 5.5 / 9.5 |
| M6.2 saved | 21 | 52 | 359,760 | 8,320,000 | 5.2 / 9.7 | 5.6 / 9.2 |

Sharing bevel definitions across trim, hardware and upholstered parts and reducing segment counts saved 12 draws and 1,920,000 GPU instance bytes from the first design. Each frame still submitted all 392 placements. Warm frames uploaded 62,720 instance bytes without new geometry builds or uploads. The tests released all tracked mesh buffers at disposal.

**Timing investigation.** Both 401-frame statistics rose more than 25% against the historical M6.1 run. To check the change under the same conditions, the temporary runner replayed the pre-edit M6.1 hierarchy and component snapshot with the same assets. Three 401-frame pairs, with the second pair in reverse order, measured 4.8 / 8.7 ms for M6.1 and 5.7 / 9.6 ms for M6.2. The paired increases were 18.8% and 10.3%. The extra detail has a measurable cost. The smaller set of bevel definitions reduced storage and draws without a clear frame-time improvement over the first design.

<a id="m63"></a>
### M6.3 — Lamps, vase and stands

**2026-12-18.** Open **The Music Room — Geometry Study** (local project 14, scene 252). The lamp table, banker lamp, music stand and practice stool now use 32 cylinders, 12 lathes and five beveled boxes in place of 42 cubes. Seven additional parts include the shade bridge, swivel ends, chain pull and tripod feet.

| 1400 × 1050 Output | M6.2 | M6.3 |
| --- | --- | --- |
| Reference Photo | [Before](mesh-comparisons/music-room-m62-output.png) | [After](mesh-comparisons/music-room-m63-output.png) |
| Sofa side | [Before](mesh-comparisons/music-room-m62-angle.png) | [After](mesh-comparisons/music-room-m63-angle.png) |

**Visual review.** The reading lamp has a continuous tapered linen shade with rolled edges. Four slim brass columns connect the stepped base to the upper gallery. The banker lamp has a horizontal green glass profile and a pull chain. A tapered vase with an open rim replaces the rectangular vessel. The bouquet moved slightly left to clear the shade. The music stand has a telescoping pole, collar and cylindrical tripod struts. Its rear foot clears the wall trim and all three feet meet the carpet. The practice stool has round legs and a rounded seat.

The shade texture suggests pleats, while the silhouette remains smooth. The brass is brighter than in the photograph and the flowers retain their block shapes. The two captures use the [M6.0 camera poses](#m60). Reopening the saved scene confirmed that the lights, saved camera and all previous Mesh components matched the M6.2 snapshot. Material definitions and texture contents were unchanged. The original project checksum still matched M6.0.

**Rendering cost.** The [measurements](../tests/performance/mesh-m6.3.json) used the room benchmark in a temporary checkout with counts adjusted to each layout. The M6.3 41-frame median / p95 was 5.6 / 8.4 ms. For the longer comparison, three pairs used the pre-edit M6.2 snapshot and saved M6.3 scene with identical assets, reversing order in the second pair. Times below are the medians of the trial statistics.

| Scene | Placements | Surfaces | Main draws | Geometry bytes per side | GPU instance bytes | 401 frames, median / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M6.2 | 392 | 21 | 52 | 359,760 | 8,320,000 | 5.1 / 8.8 |
| M6.3 | 399 | 29 | 66 | 496,272 | 10,560,000 | 5.9 / 9.4 |

All 32 new cylinders share one surface. The beveled parts reuse existing surfaces. The saved scene has 203 cubes and 196 Mesh placements with 25 active materials. Each warm frame uploaded 63,840 instance bytes with zero additional geometry builds or uploads. Disposal released all tracked mesh buffers.

<a id="m64"></a>
### M6.4 — Multi-angle inspection and fit corrections

On 2026-12-18, the inspection of **The Music Room — Geometry Study** (project 14, scene 252) found two intersections hidden in the reference view. The music basket cut into the sofa arm and the sofa back extended into the window casing. Moving the basket toward the bench and shifting the sofa 0.068 units away from the window cleared both intersections. The overhead pair shows the space between the basket, bench and arm.

| View | M6.0 baseline | M6.3 before corrections | M6.4 saved scene |
| --- | --- | --- | --- |
| Reference Photo | [Baseline](mesh-comparisons/music-room-m6-output.png) | [Before](mesh-comparisons/music-room-m63-output.png) | [After](mesh-comparisons/music-room-m64-output.png) |
| Sofa side | [Baseline](mesh-comparisons/music-room-m6-angle.png) | [Before](mesh-comparisons/music-room-m63-angle.png) | [After](mesh-comparisons/music-room-m64-angle.png) |
| Overhead | — | [Before](mesh-comparisons/music-room-m63-overhead.png) | [After](mesh-comparisons/music-room-m64-overhead.png) |

All captures used 1400 × 1050 Output, 4:3 and a 45° vertical field of view. The first two views repeat the [M6.0 poses](#m60). The overhead view used position (0, 3.65, 0) and XYZ rotation (−1.5707963, 0, 0) in radians. Alternate poses were temporary. Reference Photo remains the default.

Close-ups and low views guided the remaining adjustments. The piano casters and furniture feet now meet the carpet. The picture frames sit against the wall and the socket openings line up with the outlet. Both pages rest on the music stand tray against the board. Other corrections aligned the piano fittings, lamp base, metronome, stacked music and albums, and attached loose leaves to their stems.

**Verification.** Only 85 existing transforms changed. The hierarchy, mesh definitions, camera, lights, materials and textures stayed unchanged. The original project 12 still matched its baseline checksum. The two pre-edit views matched the published M6.3 captures pixel for pixel. After reopening the saved scene, all ten repeated views including the three above showed zero changed pixels.

All 27 checked floor contacts were within 0.00001 scene units of the carpet surface. Projecting mesh vertices onto separating axes found no remaining suspect overlaps between unrelated groups. This check screens for placement errors and allows intentional joints within assemblies. It does not prove that every triangle is free of intersections.

<a id="m65"></a>
### M6.5 — Final Music Room review

**2026-12-18. M6 passed its shape and persistence checks.** The clearest improvement against `IMG_6756.HEIC` is the coffee table. Its rounded corners, layered rim, fluted apron and turned legs give the foreground the curved outline visible in the photograph. The sofa-side view shows the legs and apron more clearly. The piano and bench catch narrow highlights along their edges, the case has a rounded end, and the lamp shades taper smoothly. The tripod now has thin round supports. The table and sofa still differ in shape from the photograph.

| Matched view | Original project 12 | Geometry Study project 14 |
| --- | --- | --- |
| Reference Photo | [Original Output](mesh-comparisons/music-room-m6-output.png) | [Final Output](mesh-comparisons/music-room-m64-output.png) |
| Sofa side | [Original angle](mesh-comparisons/music-room-m6-angle.png) | [Final angle](mesh-comparisons/music-room-m64-angle.png) |

Both projects reopened in separate read-only sessions at the [M6.0 camera settings](#m60). Each of the four new captures matched its linked image with zero differing pixels. The original project records and texture files still matched the baseline checksum. The [overhead inspection](#m64) documents placement corrections. The render comparison includes the table finish and prop changes from the rebuild, so use outlines and edge profiles to judge shape.

#### Rendering cost

The [six runs and capture checksums](../tests/performance/mesh-m6.5.json) compare the original and final scenes on the same Apple M1 using Chrome 159, WebGPU Metal and 1400 × 1050 Output. Each pair measured 401 stationary frames per scene after the cold draw, including GPU queue completion. The study ran first in pair two. The table reports the median of the three trial medians and the median of the three trial p95 values.

| Metric | Original | Geometry Study |
| --- | ---: | ---: |
| Cube / Mesh placements | 331 / 0 | 203 / 196 |
| Triangles across placements | 3,972 | 57,340 |
| Shared surfaces / geometry buffers | 1 / 4 | 29 / 116 |
| Active materials / main-pass draws | 24 / 24 | 25 / 66 |
| Geometry bytes on each of CPU and GPU | 1,032 | 496,272 |
| Reserved CPU matrix bytes | 3,072,000 | 8,448,000 |
| Reserved GPU instance bytes | 3,840,000 | 10,560,000 |
| Warm instance writes / bytes per frame | 72 / 52,960 | 198 / 63,840 |
| Warm geometry builds / uploads | 0 / 0 | 0 / 0 |
| Median / p95 frame time (ms) | 5.0 / 8.4 | 5.4 / 9.1 |

The 196 Mesh placements comprise 132 boxes, 32 lathes and 32 cylinders. Triangle totals use each shape's index count divided by three per placement, before clipping and excluding additional passes. Shared geometry is counted once in the memory totals.

Median frame time rose 0.4 ms (8%) and p95 rose 0.7 ms. Paired median differences were +0.3, +0.4 and +1.5 ms. Treat these as local measurements of the complete scenes. The largest memory increase came from reserving 160,000 GPU instance bytes per batch. The 42 additional batches reserved 6,720,000 more bytes while uploads grew by only 10,880 bytes per frame. Before scaling up to larger rooms, benchmark smaller initial batch capacities with growth on demand against the [M5.6 workloads](#m56).

To repeat the timing comparison with the M6.4 snapshot of the study and the original project, run `npm run --silent bench:mesh -- --frames 401 12 231`. For `14 252`, use a temporary copy of [the workload](../tests/performance/mesh.mjs) with only the room assertions adjusted to the final placement, surface, geometry byte, material and batch counts above. Keep the original fixture checks in the repository.

#### Remaining differences from the photograph

| Area | Observed difference | Next experiment |
| --- | --- | --- |
| Geometry | The tabletop lacks the scalloped front edge and carved knees. The sofa cushions look rigid, the case lacks a fitted waist and the flowers are angular. | Try a custom outline with a swept rim for the table. Test imported meshes for upholstery and foliage. |
| Materials | The wood is more orange and evenly striped. The leather lacks creases and varied sheen, and the framed prints differ from the originals. | Compare wood grain scale and roughness under fixed lighting. Test leather normal and roughness maps. |
| Lighting | The piano casts a hard triangular shadow on the wall. The lamp area is brighter and the carpet shadows have sharper edges. | Start with a broad window light and softer shadows. Compare the wall and floor before adjusting material colors. |
| Camera framing | The piano and picture frames align closely. More of the near table feet fits inside the render, and the window occupies less of the right edge. | Keep the piano and frames as landmarks. Check table height and window position before changing the camera or field of view. |

**Recommended next step.** Test softer window lighting first. It affects the wall, carpet and furniture together and will make it easier to judge how much of the remaining color difference comes from the materials.

### Music Room calibration after M6

On 2026-12-18, project 14, scene 252 was updated using IMG_6756 and IMG_6757, followed by IMG_6761 from the opposite corner. The M6 captures and performance figures above describe the earlier layout. Project 12 remains unchanged.

One scene unit now represents one meter. Measuring the saved geometry along the table’s local axes gives 1.2700 m long × 0.7112 m wide × 0.4572 m from carpet to tabletop (50 × 28 × 18 inches). The other furniture dimensions and camera poses are estimates fitted to shared landmarks. All three cameras use 4:3 Output with a fitted vertical field of view of 52.79°.

| Camera | Source | Reopened Output |
| --- | --- | --- |
| Reference Photo (default) | IMG_6756.HEIC | [First view](mesh-comparisons/music-room-calibrated-6756.png) |
| Reference Photo 2 | IMG_6757.HEIC | [Second view](mesh-comparisons/music-room-calibrated-6757.png) |
| Reference Photo 3 | IMG_6761.HEIC | [Entryway](mesh-comparisons/music-room-calibrated-6761.png) |

The four landscapes above the piano and the three west wall photographs use individual perspective-corrected textures from IMG_6757.HEIC. The print sizes and mat openings follow the photograph. The California map beside the music stand uses a perspective-corrected print from IMG_6757.HEIC on a 0.50 × 1.28 m board. Its size and lean are estimates. Eight page textures from the same photograph distinguish the piano score and notebook, the open music on the stand and the loose sheets on the coffee table. The basket and lamp table reuse those textures.

**Room detail review.** The linked views above include the subsequent furniture and lighting pass. The piano nameboard, guitar anthology, Christmas counter and pillow fabric use details sampled from IMG_6756.HEIC. The stand, case, stool, bench, basket, floral arrangement, lamp and table hardware were refined against both views. Two additional directional lights approximate light reflected from the window side and ceiling. Shadow edges remain sharp. The upholstery folds, instrument case contour and carved table legs are approximate.

After reopening project 14, both camera records matched the calibrated poses. All 27 checked contacts met the carpet, and the measured tabletop dimensions and height were unchanged. Project 12 still matched its baseline checksum. That two-view version contained 608 Cube and Mesh placements. The earlier M6.5 timings apply only to the historical comparison.

#### Opposite corner and lighting study

The third view uses the measured table, sofa, bench and keyboard to estimate camera placement. Reference Photo 3 sits at (−1.58687, 1.59263, −1.22396) with XYZ rotation (0.51375, −2.33077, 0.38118) in radians. To see it in the editor, select **Reference Photo 3**, choose **Make Active Camera** and use 4:3 Output. This changes the scene default. Use the same action on **Reference Photo** to restore the first view.

The new entrance includes a paneled door, trim, switches, tile, doormat, register and mirror. The mirror uses a fixed reflection sampled from IMG_6761. It only matches that viewpoint. The second end table reuses the coffee table's leg profiles and holds speakers, frames, reading glasses and magazines. Some small prints reuse existing artwork. The third photo also informed the window position, sofa arms, pillows, keyboard and wristwatch.

All three captures above show the reopened scene with its saved lighting. The first two camera records and six existing light records were preserved. The entrance adds one point light and one wide spotlight. The scene has 780 Cube and Mesh placements. All four new table feet meet the carpet. The coffee table still measures 50 × 28 × 18 inches.

**Morning experiment.** Compare the [temporary morning preview](mesh-comparisons/music-room-morning-6761.png) with the [saved entry view](mesh-comparisons/music-room-calibrated-6761.png). Only runtime light values changed. Rechecking the database confirmed the saved state remained intact. The window brightness, shadow edges and upholstery highlights still differ from the photograph.

| Light | Preview RGB | Additional local overrides |
| --- | --- | --- |
| Window fill | 0.157, 0.238, 0.290 | Rotation (0, −1.57, 0) radians |
| Window bounce | 0.30, 0.52, 0.78 | — |
| Afternoon key | 0.10, 0.16, 0.27 | — |
| Ceiling bounce | 0.16, 0.175, 0.20 | — |
| Entrance fill | 0.38, 0.354, 0.302 | — |
| Hall wall wash | 0.865, 0.762, 0.636 | — |
| Score light | 0.02, 0.025, 0.03 | — |
| Reading glow | 0.42, 1.04, 1.75 | Position (0.16, 1.43, 0.99), quadratic attenuation 2.1 |

For repeatable lighting comparisons, consider named scene lighting presets keyed by stable light references. Preview a preset using runtime values, restore the saved lights on exit and keep camera selection independent. A dedicated window light would let the reading lamp stay in place. The current experiment has no saved preset or editor switch.

## Decision log

| Milestone | Question | Decision or proposed starting point |
| --- | --- | --- |
| M1.1 | How should legacy Cube data evolve? | Decided. Preserve Cube and add a separate Mesh component in M2. See the [audit](#m11). |
| M1 | Do authors need linked mesh assets immediately? | Start with independent definitions and automatic resource sharing. |
| M2 | How should existing scaled cubes gain bevels? | Avoid automatic scale baking. Check parent scale, child transforms, negative scale and animation before offering conversion. |
| [M4.0](#m40) | What is the override unit for profile edits? | The complete ordered profile. Radial count and caps remain independent when Shape is inherited. |
| [M4.0](#m40) | Which profile paths are supported? | Straight segments with nondecreasing heights, horizontal steps and optional axis endpoints. Defer return paths and curved segments. |
| [M5.2.3](#m523) | Should equal overrides share a batch? | Keep independent material instances separate until their overrides clear. |
| [M5.2.2](#m522) | How should material loading and submission share storage? | Reserve by asset ID and choose the submitted batch by effective material identity within each live geometry. |
| [M5.2.1](#m521) | What happens when a mesh fills its instance buffers? | Keep the 1,000-instance layout and reuse additional batches while visible demand requires them. |
| [M5.2.0](#m520) | Which placements can share an opaque batch? | Group by live geometry and effective material within one pass, subject to capacity. Preserve placement-specific data. |
| M5 | Should unused geometry remain cached? | Decided in [M5.1.1](#m511). Evict on final lease release in the editor and runtime. Keep the bounded retention experiment for future comparisons. |
