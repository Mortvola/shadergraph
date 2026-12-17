# Mesh and Geometry design and implementation plan

**Status — M1.1 complete. M1.2 is next.** This plan tracks procedural geometry for the editor and renderer. The design choices below are proposals until verified during implementation.

**Goal.** Model a coffee table with a rounded top and turned legs in the editor. Change its dimensions without distorting the edge radius, reuse the legs across several tables, then save and reopen the scene with the same appearance. Once the geometry is ready, rendering an unchanged scene should incur no mesh generation or geometry upload work.

## Progress

Check off a milestone when its acceptance checks pass. Record the date, decisions, tests, measurements and remaining issues under that milestone. Keep each stage independently reviewable.

- [ ] [M1 — Mesh architecture and reusable geometry resources](#m1)
- [ ] [M2 — Configurable box with bevel support](#m2)
- [ ] [M3 — Cylinder, cone, sphere and capsule](#m3)
- [ ] [M4 — Profiles and lathe geometry](#m4)
- [ ] [M5 — Caching, sharing and performance validation](#m5)
- [ ] [M6 — Rebuild and evaluate The Music Room](#m6)

## Starting point

- The [unit cube](../src/Renderer/Drawables/Shapes/cube.ts) duplicates vertices per face for flat normals and a full UV square. The separate [box helper](../src/Renderer/Drawables/Shapes/box.ts) uses eight corners. Audit their callers before consolidating them. Preserve the unit cube's orientation and texture mapping.
- [SurfaceMesh](../src/Renderer/Drawables/SurfaceMesh.ts) holds CPU geometry. [Mesh](../src/Renderer/Drawables/Mesh.ts) creates WebGPU buffers, supports 16-bit and 32-bit indices and can share a source mesh's buffers. Establish who releases those buffers before expanding sharing.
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
- [ ] **M1.2** Define the generator input and output contract. Specify local axes, origin, winding, normals, UV seams, index width, bounds and limits on vertex and index counts. Validate sizes before allocation.
- [ ] **M1.3** Implement acquisition, sharing, replacement and disposal for the unit cube. Keep per-placement state separate. Reuse existing renderer facilities where they satisfy the contract.
- [ ] **M1.4** Exercise the complete path with an existing scene, a prefab with two placements and an imported model. Capture baseline counts for generation, upload, live resources and draw calls.

**Acceptance.** Existing scenes open without a rewrite. The unit cube retains its silhouette, face textures, selection, shadows and material behavior. Two placements can share buffers. Removing one leaves the other drawable. Reopening the scene repeatedly does not accumulate live resources.

<a id="m11"></a>
### M1.1 — Geometry audit and baseline

Completed 2026-12-17 against editor revision `cce0eb87`. The tests exercise the existing implementation. No changes to runtime behavior, persisted data or the server were required.

**Component decision.** Use a separate **Mesh** component for new procedural shapes in M2. Keep Cube as a supported unit cube with its existing descriptor, inspector, prefab overrides, material targets and animation channels. Both components should acquire geometry from the same renderer service. The first Mesh definition should group shape inputs under geometry and keep material and shadow properties on the placement. Identical definitions share immutable geometry automatically. Defer linked assets and automatic migration. Any later conversion command must preserve references and explicitly handle children, scale, overrides and animation.

#### Current paths and ownership

| Path | Findings and implications |
| --- | --- |
| Load and edit | [SceneObject](../src/Scene/Types/SceneObject.ts) constructs CubeProps from the component descriptor and applies modifications. [Component metadata](../src/Properties/Components.ts) exposes materialId and castShadows. Transform supplies size. [Animation](../src/Properties/Animation.ts) targets cubeEnabled. Register Mesh separately across loading, property metadata, editing, the inspector and animation support. |
| Placement and lifetime | [SceneNode](../src/Scene/Types/SceneNode.ts) caches a module-wide promise for the unit Mesh. Default cubes use that drawable directly. A selected material creates a separate batch. A request counter rejects stale async bindings. [Scene](../src/Scene/Types/Scene.ts) calls releaseBindings on subtree removal. Reparenting retains the placement. Removing a cube clears its binding but leaves the shared promise alive. M1.3 must cover failed requests, late completions, permanent removal, scene replacement and device replacement. |
| CPU geometry | [SurfaceMesh](../src/Renderer/Drawables/SurfaceMesh.ts) stores four numbers per position and normal, two per UV and triangle indices. Quads split along the second-to-fourth corner diagonal. The legacy box supplies positions and indices only. No active production caller of that helper was found. Preserve picking dimensions while deciding whether to retire it. |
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

#### Follow-up work

- **M1.2** Replace repeated array concatenation during construction. Remove unreachable expansion code after the early return in generateBuffers. Define missing attribute handling for legacy boxes and FBX mapping modes. Test malformed and unsupported polygons before replacing the importer path.
- **M1.2** Select index width from the largest referenced vertex index. The current count-based choice can truncate a sparse high index and unnecessarily widen a long list of small indices. Cover 65,535 and 65,536, invalid references and WebGPU alignment.
- **M1.2** Verify centroid semantics with an asymmetric fixture. SurfaceMesh currently advances by eight numbers for four-number positions and divides by the scalar array length. Keep local bounds distinct from a computed centroid.
- **M1.3–M1.4** Keep the regression scenarios when changing the resource boundary. Update the measurement hooks if generation or upload moves. Verify last-user disposal independently of batch removal and check that reloads do not accumulate GPU resources.

<a id="m2"></a>
## M2 — Configurable box with bevel support

- [ ] **M2.1** Generate a centered box with positive width, height and depth. Start with unit dimensions, zero radius and a proposed three segments per rounded edge. Preserve flat faces and existing UV orientation at zero radius.
- [ ] **M2.2** Add a local bevel radius and integer segment count. One segment produces a chamfer. Additional segments approximate a rounded edge. Join faces, edges and corners without cracks, inverted faces or unintended shading seams.
- [ ] **M2.3** Define behavior at half the smallest dimension, where flat regions can collapse. Test thin boards, extreme aspect ratios, invalid inputs and reducing dimensions below an existing bevel diameter. Never silently rewrite inherited inputs.
- [ ] **M2.4** Integrate creation, inspector editing, persistence, prefab overrides and history. If conversion is needed, keep it explicit and undoable. Preserve placement, children, references, materials and existing animation behavior.
- [ ] **M2.5** Test the tabletop, a piano panel and a sofa cushion under grazing light. Compare flat and rounded versions with the same camera and material.

**Acceptance.** Widening the tabletop preserves its specified local radius. A checker texture reveals no accidental flips. Clicking through a cut-away corner selects the object behind it. Shadows and outlines follow the rounded silhouette. Undo, redo, cancel, prefab revert and reopening restore the expected geometry.

<a id="m3"></a>
## M3 — Cylinder, cone, sphere and capsule

| Shape | Proposed parameters | Music Room use |
| --- | --- | --- |
| Cylinder | Radius, height, radial segments, caps, optional rim bevel | Music stand, lamp stem and piano pedals |
| Cone or frustum | Top and bottom radii, height, radial segments, independent caps | Tapered lampshade and vase |
| Sphere | Radius, radial and vertical segments | Finials and decorative details |
| Capsule | Radius, total height and segment counts | Bolsters and rounded handles |

- [ ] Share the cylinder and frustum generator. Handle zero-radius tips, caps, smooth sides, UV seams and poles explicitly.
- [ ] Define minimum detail levels, the capsule height limit and the behavior of open surfaces under back-face culling.
- [ ] Reuse M2's authoring and persistence workflow. Exercise every shape with a textured material, nonuniform scale and a mirrored parent.

**Acceptance.** Each shape has predictable bounds, finite normals and valid indices. Closed shapes have no visible gaps or zero-area triangles. Open lampshades retain their intended openings. All types survive save, reload and prefab duplication.

<a id="m4"></a>
## M4 — Profiles and lathe geometry

Revolve an ordered profile of radius and height points around the local vertical axis. Start with straight segments and editable numeric points. Evaluate a graphical profile editor and smooth curves after the underlying data model is stable.

- [ ] Support adding, moving, reordering and removing points, with sharp or smooth joins, radial resolution and optional end caps.
- [ ] Define how to handle axis contacts, repeated points, negative radii, self-intersections and profiles that reverse direction. Give actionable validation feedback.
- [ ] Map UVs along profile distance and around the circumference. Preserve creases and avoid duplicate triangles at the axis.
- [ ] Build a turned table leg and a vase. Test point edits, cancellation, history, prefab inheritance and round-trip persistence.

**Acceptance.** Four identical legs can share geometry. Editing one placement independently leaves the other three unchanged. Restoring the original profile allows reuse. A vase shows continuous shading across the rotational seam.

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

<a id="m6"></a>
## M6 — Rebuild and evaluate The Music Room

Use the existing **The Music Room** project, **Reference Photo** camera and **4:3 Output** view. The reference photograph is `IMG_6756.HEIC`. Preserve the original scene and capture a baseline before editing a working copy. Follow the [camera workflow](camera-system.md) to keep the comparison reproducible.

1. Start with the coffee table. Compare its corner silhouettes, edge highlights, apron and turned legs against the photograph.
2. Refine the piano cabinetry, bench, sofa cushions, instrument case and picture frames with beveled boxes.
3. Replace block-built stands, lamp stems, shades and vase sections with rotational shapes.
4. Capture matched views at the same resolution, camera pose, field of view, lighting and materials. Inspect a second angle for hidden gaps, floating parts and intersections.
5. Record visual improvements, geometry counts and performance changes. List remaining differences under geometry, materials, lighting or camera framing so each can inform the next project.

**Acceptance.** Reopen the working copy and reproduce the comparison. Attach or link the baseline and revised captures, record the review outcome and preserve the original project. Judge this milestone on silhouette and surface shape. Fabric folds, realistic reflections and soft shadows remain separate work.

## Decision log

| Milestone | Question | Decision or proposed starting point |
| --- | --- | --- |
| M1.1 | How should legacy Cube data evolve? | Decided. Preserve Cube and add a separate Mesh component in M2. See the [audit](#m11). |
| M1 | Do authors need linked mesh assets immediately? | Start with independent definitions and automatic resource sharing. |
| M2 | How should existing scaled cubes gain bevels? | Avoid automatic scale baking. Check parent scale, child transforms, negative scale and animation before offering conversion. |
| M4 | What is the override unit for profile edits? | Start with the complete ordered profile. Consider stable point identities if per-point inheritance is needed. |
| M5 | Should unused geometry remain cached? | Measure reuse during editing and undo before choosing an eviction policy. |
