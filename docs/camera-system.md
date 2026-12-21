# Camera system design and implementation plan

**Status — C1 through C5 and C6.0 through C6.5.3 are complete. C6.6 is next.** C1–C7 cover the initial authoring and runtime work. C8–C10 extend it to multiple views, render targets and sequencing. These milestones are independent of the [property](property-system.md) and [animation](animation-system.md) roadmaps.

**Goal.** In The Music Room, frame a shot of the piano, create a camera from that view, then navigate away and return to the saved composition. Animate a move toward the sheet music and preview it without changing the saved camera or advancing the simulation twice.

## Progress

Check off each milestone when its acceptance checks pass. Record the implementation date, verification results, remaining issues and any changes to the design under that milestone.

- [x] [C1 — Separate editor navigation from rendering](#c1)
- [x] [C2 — Author and persist camera components](#c2)
- [x] [C3 — Select a default camera and resolve prefab instances](#c3)
- [x] [C4 — Draw and select camera guides](#c4)
- [x] [C5 — Switch between Scene, Camera and Output views](#c5)
- [ ] [C6 — Align, create and pilot cameras](#c6)
- [ ] [C7 — Animate and record cameras](#c7)
- [ ] [C8 — Render multiple views and camera previews](#c8)
- [ ] [C9 — Support render targets, viewport rectangles and culling masks](#c9)
- [ ] [C10 — Sequence shots and add advanced controls](#c10)

## Proposed design

### Ownership and lifetime

| State | Owner | Behavior |
| --- | --- | --- |
| Editor camera | Editor viewport | Navigate without a scene. Preserve existing local navigation preferences and keep movement out of scene history. |
| Camera component | Scene object | Transform supplies position and orientation. Camera supplies projection settings. Both participate in normal authoring, inheritance and undo. |
| Default camera | Saved scene | Reference one camera placement. Changing the selection is one undoable scene edit. |
| Active camera | Running scene | Initialize from the default. Scripts and sequences can switch shots without changing the saved selection. |
| Preview camera | Editor viewport | Inspect any camera independently of the default and active cameras. |

Prefer one scene reference over an active flag on each component. Two placements of the same prefab can contain the same camera definition, and selecting one should never edit the other. Keep priority-based selection as a possible gameplay feature. See [project and scene identity](project-and-scene-elements.md).

### Runtime and rendering

The editor navigation controller and a scene camera's live runtime can each supply a pose and lens settings. A render view combines these with its own viewport dimensions. This lets one camera render into targets of different sizes without overwriting another view's projection.

| Responsibility | Proposed interface |
| --- | --- |
| Navigation | `EditorCamera` handles orbit, zoom, movement and editor preferences. |
| Lens | `CameraProjection` calculates perspective or orthographic matrices from settings and dimensions. |
| Live scene camera | `CameraRuntime` holds validated lens values per expanded placement and reads the live Transform. |
| Rendering | `RenderView` provides stable matrix storage, world position, clip information, dimensions and revisions to render consumers. |

Resolve inheritance on authored changes. Read direct live values during rendering. Runtime writes invalidate only affected data and must never create overrides, issue database mutations or change undo or redo history. Stopping playback restores authored state. Keep inactive cameras out of per-frame evaluation unless another consumer needs them.

Use the object's world position, including displacement from its parent. Compose rotations to obtain a rigid camera orientation. Parent or local scale must never stretch the image or change the lens. Cover rotated children under nonuniform parent scale in tests.

Keep the lens on the camera. The viewport owns output framing in C5. Keep environment lighting, skybox, fog and the default camera on the scene. Consider reusable rendering profiles for anti-aliasing, shadow quality, bloom, ambient occlusion and color processing. A security camera could use a cheaper profile than the main view.

## Milestones

<a id="c1"></a>
### C1 — Separate editor navigation from rendering

**Scope.** Preserve existing editor behavior and establish a common render view. Scene components, persistence, new UI, camera selection and simultaneous views belong to later milestones.

#### Work checklist

- [x] Capture baseline behavior before refactoring. Extend [WebGPU regression coverage](../tests/rendering/builtins.mjs) and record representative navigation and particle measurements.
- [x] Extract navigation from [Camera.ts](../src/Renderer/Camera.ts). Preserve [stored preferences](../src/State/store.ts), main viewport controls, inline shader previews and the dedicated shader preview.
- [x] Move projection calculation out of [Renderer.ts](../src/Renderer/Renderer.ts). Preserve the current 45° vertical perspective, near and far defaults of 0.125 and 2000, and editor orthographic half-extents of rounded viewport pixels divided by 80 with depth bounds of −200 and 200. Keep viewport pixels distinct from scaled render dimensions.
- [x] Give the renderer an explicit render view. Use the same evaluated view for GPU uniforms, lighting, shadow fitting, billboard orientation, picking, dragging and projected guides. Keep frame listeners synchronized with the submitted frame.
- [x] Remove the concrete editor camera dependency from [particle presentation](../src/Renderer/ParticleSystem/ParticleSystem.ts) and [billboard orientation](../src/Renderer/ParticleSystem/ParticleOrientation.ts). Pass only the data they need. Preserve paused presentation, simulation timing and existing update order.
- [x] Track pose, projection and viewport changes. Reuse matrix and vector storage. Track GPU uploads per destination so a new or replaced buffer receives its initial data even when the camera is stationary.

#### Matrix conventions

C1 renamed the former `Camera.viewTransform` to `cameraToWorld`. The shader buffer layout is unchanged.

| Matrix | Meaning | Recalculate when |
| --- | --- | --- |
| `cameraToWorld` | Camera space to world space | Pose changes |
| `worldToCamera` | Inverse of the camera pose | Pose changes |
| `projection` | Camera space to clip space | Lens or relevant dimensions change |
| `viewProjection` | `projection × worldToCamera` | Either input changes |
| `inverseViewProjection` | Clip space to world space | On demand after the combined matrix changes |

Picking uses WebGPU depth endpoints 0 and 1. Verify that consumers retaining a matrix across frames, especially a drag in progress, see the intended frame when storage is reused.

#### Acceptance checks

| Exercise | Expected result |
| --- | --- |
| Orbit, move, zoom and restore preferences | Same framing and navigation as the baseline, including motion settling |
| Switch projection, resize and change render scale | Perspective aspect and orthographic framing remain correct, including shader previews |
| Pick and drag a mesh or spotlight handle | Object hits, outlines, light icons and guides stay aligned |
| Move the camera during animation and while paused | Billboards face the correct camera, lighting and directional shadows remain consistent |
| Render unchanged frames after warm-up, including unrelated object motion | Zero redundant camera matrix calculations and camera uniform uploads |
| Change only pose, lens or dimensions | Recompute affected matrices and upload only changed camera data |
| Replace a GPU buffer or initialize another view | First use receives valid camera data despite unchanged revisions |

Instrument matrix evaluations and buffer writes separately. Frame rate alone cannot prove that unchanged work was skipped. Run `npm run test:rendering`, `npm run bench:navigation` and `npm run bench:particles`. Record hardware, browser, viewport, render scale and before/after results alongside the [performance methodology](property-benchmarks.md). Compare the same Music Room pose before and after C1 as a manual check. Automated tests should remain independent of personal projects.

#### Implementation and verification — December 16, 2026

[EditorCamera](../src/Renderer/Camera.ts) owns navigation. [RenderView](../src/Renderer/RenderView.ts) copies the pose before particle presentation, caches the inverse pose and combines it with the target projection. The renderer can also draw an independently supplied view. Each camera uniform tracks the last successful write for its destination. The submitted matrix used by picking and guides advances only after submission. A drag retains the inverse calculated at pointer-down.

- [Camera checks](../tests/rendering/camera.mjs) exercised orbit, zoom, movement, restored settings, preview pose, picking depth, spotlight guides and both projections. Thirty stationary updates after warm-up produced zero pose, lens or combined matrix revisions.
- [WebGPU checks](../tests/rendering/builtins.mjs) counted writes to all five camera bindings. Repeated frames and unrelated scene edits produced zero camera writes. Replacing the bindings initialized each buffer once. An interrupted upload retried the unwritten data without republishing a failed frame. A separate view stayed fixed under editor navigation.
- The Music Room overview and piano composition each matched the pre-C1 capture with zero differing pixels at 1400 × 1082 and 100% render scale. The scene is a local visual reference only.
- TypeScript, Inspector, saved Inspector and 150 scene-history tests passed.

Measurements from Chrome 159.0.8154.59 on Apple M1, macOS arm64. The particle fixture renders 256 billboards at 320 × 200. The navigation benchmark measures scene switching and memory lifetime. The camera tests above cover viewport navigation.

| Measurement | Before | After |
| --- | ---: | ---: |
| Billboard pose median | 0.20 ms | 0.20 ms |
| Billboard draw median | 1.90 ms | 1.90 ms |
| 512-node prefab navigation after 200 cycles | 14.172 MiB | 14.174 MiB |
| 512-node cached switching after 200 cycles | 8.766 MiB | 8.765 MiB |

These samples show comparable timings. The measured improvement is the elimination of repeated camera work on unchanged frames. No performance thresholds were changed.

**Runtime benchmark caveat.** `npm run check:runtime` passed all 23 original comparisons and 17 of 18 additional milestone 10 comparisons. Shader parameter allocation measured 28,686 bytes per step against 27,864.4 allowed. Repeating the animation suite against the same reference passed that check but measured 36,081.8 bytes per step for partial channels against 35,865.97 allowed. Both runs passed the timing limits. These animation workloads [evaluate tracks without drawing a camera view](../tests/performance/animation.mjs). Track the variation with the [property benchmark results](property-benchmarks.md#milestone-106--cleanup-verification).

<a id="c2"></a>
### C2 — Author and persist camera components

**Completed December 16, 2026.** Choose **Scene → + → Create camera** for a child of the current selection or scene root. Use **Add Component → Camera** on an existing editable scene object. The Transform controls position, orientation and activation. The viewport continues to use editor navigation. See C3 for default camera selection and C4–C5 for guides and looking through a camera.

| Inspector field | Default | Rule |
| --- | --- | --- |
| Projection | Perspective | Perspective or Orthographic |
| Field of View | 45° | Vertical angle from 1° to 179°, shown in Perspective |
| Orthographic Size | 5 | Half-height in world units, shown in Orthographic |
| Near Clip | 0.1 | Positive in Perspective. Orthographic also allows zero and negative values. |
| Far Clip | 1000 | Greater than Near Clip, including when rounded to float32 |

Projection changes preserve both lens settings. Set a positive near plane before switching from a negative orthographic range to Perspective. Aspect ratio comes from the render target. A size of 5 shows 20 × 10 world units at 2:1 and 10 × 10 at 1:1. Editor orthographic navigation retains its pixel scale.

#### Implementation

- [x] **C2.1** — [Camera schema](../src/Properties/Components.ts) and client/server validation. Distance magnitudes are bounded at 10²⁰. Size, perspective near distance and plane separation have a lower bound of 10⁻²⁰ to leave room for projection arithmetic.
- [x] **C2.2** — [CameraRuntime](../src/Renderer/CameraRuntime.ts) reads world translation and composes ancestor rotations on demand. Scale affects the offset only. Each placement has its own live settings. Call `node.cameraRuntime?.prepareView(view)` on a dedicated `RenderView` and draw with `renderer.drawScene(timestamp, view)` only on success. Disabled objects and descendants of disabled parents return false. Use `setLens` for simultaneous runtime changes to projection and clipping planes.
- [x] **C2.3** — [CameraProps](../src/Renderer/Properties/CameraProps.ts) uses the existing component records, property paths and history. No database migration or backfill is required. Copying a descriptor into a new object and instantiating a prefab produce independent cameras. A general scene-object duplication command remains a separate authoring proposal.
- [x] **C2.4** — [Inspector](../src/Inspector/Camera.tsx) uses the standard field controls, visibility rules, edit grouping, blue override labels and apply/revert menus.
- [x] **C2.5** — Direct edits must produce a valid range. An ancestor edit can make a previously valid sparse override conflict with its inherited plane. Keep authored values intact, warn in the Inspector and use a safe effective range. Perspective keeps the far plane when possible and uses the smaller of 0.1 and half the far distance for near. Otherwise it uses 0.1–1000. Orthographic moves the effective near plane below far. Fixing the conflict restores normal evaluation.
- [x] **C2.6** — [Scene-history tests](../tests/scene-history/scene-history.test.cjs) exercise creation, copying, removal, validation, nested prefab edits, apply, undo/redo, reload and live-state isolation. [Inspector tests](../tests/inspector/components.jsx) cover switching modes and reverting overrides. [Camera tests](../tests/rendering/camera.mjs) cover parent motion, rotation under nonuniform and zero scale, disabled ancestors, automatic aspect and 30 unchanged evaluations. [WebGPU tests](../tests/rendering/builtins.mjs) draw both projections and count camera buffer writes.

#### Manual verification

1. Create a camera, change Field of View to 60°, switch to Orthographic and set Size to 8. Set Near Clip to −2. Verify the prompt to restore a positive near plane before switching back.
2. Change Near Clip to 0.1 and return to Perspective. Check that 60° remains. Reopen the scene and verify both lens values.
3. Place the same camera prefab twice. Edit one instance, verify the blue label and revert it. Apply a new value to the prefab, verify the sibling, then undo and redo. Remove the component on the definition and undo the removal.

<a id="c3"></a>
### C3 — Select a default camera and resolve prefab instances

The [scene object reference audit](scene-object-references.md) covers the operation matrix, current limitations, proposed transaction design and regression cases. Keep the scene default, runtime active camera and editor preview independent.

- [x] **C3.1.0** — Audit object identity, hierarchy edits, history and persistence. Completed December 17, 2026.
- [x] **C3.1.1** — [Shared scene object references](../src/Scene/SceneObjectReference.ts) now serve animation editing and playback. Clip keys and the self-only playback shortcut are unchanged. Duplicate addresses cannot bind. Completed December 17, 2026.
- [x] **C3.1.2** — [Open-scene reference tracking](scene-object-references.md#open-scene-remapping) follows moves, conversions, deletions and supported history replay. Shared references require matching candidates across supplied roots. Completed December 17, 2026.
- [x] **C3.1.3** — [Closed-scene reference maintenance](scene-object-references.md#closed-scene-remapping) now follows reverse prefab dependencies in the hierarchy transaction. Database fixtures verify rollback, cache invalidation, history and reload. Added a measured partial index on prefab placements. Completed December 17, 2026.
- [x] **C3.1.4** — [Reference diagnostics and recovery](scene-object-references.md#diagnostics-and-recovery) cover nullable slots, compatibility, activation and explicit repair. Verified 100 camera view preparations without reference lookups or scene traversal. Completed December 17, 2026.
- [x] **C3.2** — Saved scene default, Inspector controls, undo and redo, diagnostics and closed-scene remapping. Completed December 17, 2026.

Run `node ace migration:run` in the sibling game-server before using this version. Existing scenes start without a default. Creating a camera leaves the choice open.

Select a camera in the scene and choose **Make Active Camera** in the Inspector. The exact placement becomes the **Scene Default Camera**. **Clear Default Camera** removes the assignment. Both actions support undo and redo. The editor viewpoint stays put. Return from prefab isolation to change the scene default.

Disable an ancestor or remove the Camera component to see the status in the Scene panel. Reactivating the ancestor or restoring the component recovers the selection. Deleting the placement clears the default and undo restores it. To repair an unavailable default, clear it or explicitly choose another camera. Output View explains an unavailable selection and keeps the original binding.

<a id="c4"></a>
### C4 — Draw and select camera guides

Draw selectable camera icons and a selected camera's perspective frustum or orthographic box, including near and far planes. Derive guides from the actual projection. Verify alignment after lens, parent transform and viewport changes. Keep guides out of Output View.

- [x] **C4.1** — Shared projection and clipping utilities and camera placement tracking. Completed December 17, 2026.
- [x] **C4.2** — Camera icons, selection, dragging and distinct default and disabled states. Completed December 17, 2026.
- [x] **C4.3** — Selected camera frustum, near and far planes, and up indicator using the current viewport aspect. Completed December 17, 2026.
- [x] **C4.4** — Verified interaction, alignment, overlay performance and isolation from canvas output. Completed December 17, 2026.

[Guide projection](../src/Scene/guideProjection.ts) accepts clip coordinates from the submitted editor view. Light markers and spotlight handles share point visibility and percentage positioning. Lines clip against all six WebGPU planes before perspective division. The rendering suite covers depth boundaries, edge margins, behind-eye segments and invalid inputs.

Use `scene.cameraPlacements` in the editor frame listener. This stable, read-only set contains one node per camera placement in the current hierarchy, including inactive nodes. It updates on hierarchy and component changes. Reading it requires no tree walk, reference resolution or camera pose evaluation. Scene-history tests cover nested instances, isolation, cached re-entry, undo, redo and disposal.

The [Scene overlay](../src/Scene/SceneOverlay.tsx) draws a 24-pixel blue video camera icon at each visible camera origin, even through geometry. A star marks the scene default. Click an icon to select that placement and inspect its settings. The selected icon fills in. Selection leaves the editor viewpoint and saved default unchanged. A camera and light on the same object appear side by side. Icons on separate objects can still overlap.

Drag at least three CSS pixels to move the object at its starting depth. A completed edit uses the existing Transform history and prefab override behavior. Inactive cameras have muted, dashed icons and remain editable. A non-invertible parent transform allows selection only. Camera icons use world translation and the submitted editor projection, so drawing them requires no camera lens evaluation or additional render pass.

Select a camera to see its [frustum](../src/Scene/cameraGuide.ts). Perspective guides include thin rays from the origin to the near plane. Orthographic guides form a box. The triangle marks the top of the frame. Inactive cameras use muted dashed lines. The guide ignores clicks and stays in the editor overlay. The editor clips lines to its own view, so a distant far plane may be outside the visible area.

The guide evaluates the live optical pose even when `prepareView` rejects a disabled camera for rendering. It derives plane extents from the lens matrix and uses effective clip distances directly, preserving negative orthographic distances and avoiding inverse depth precision loss. Lens changes rebuild local geometry, pose changes update world coordinates, and editor navigation reprojects the cached points. The [camera checks](../tests/rendering/camera.mjs) verify reuse over 30 stationary frames and same-aspect render scale changes. The [browser checks](../tests/inspector/cameraMarkers.jsx) cover selection, live projection changes and disabled styling.

#### C4.4 verification

- `npm run test:inspector-saved` uses Chrome pointer input to drag one nested camera outside the viewport. Capture and release, one undoable edit, sibling isolation, cancellation and default selection are covered. The [browser tests](../tests/inspector/cameraMarkers.jsx) also check a camera and spotlight on the same object, component removal and undo, entering and leaving prefab isolation, and marker and near-plane alignment after a pan and resize.
- The [output comparison](../tests/inspector/cameraOutput.mjs) found identical pixels and GPU render-pass counts on the 320 × 200 scene canvas and a separate 96 × 96 shader preview plane before and after mounting the selected camera overlay. C5.6 extends this check to all three viewport modes.
- `npm run test:rendering` checks geometry, projected paths and stationary reuse. `npm run test:scene-history` covers persistence and prefab remapping.
- `npm run bench:camera-overlay` mounts the production overlay with visible cameras and a selected guide. It asserts no stationary DOM writes or camera button renders, one button render when moving one camera, and no saves or history entries. Across 100 alternating cached mounts the listener count stayed constant. Unmount removed every listener and garbage collection released all 244 monitored node and runtime references across the fixtures.

#### Overlay performance

Median microseconds per frame on Apple M1, macOS arm64, Chrome 159.0.8154.59, 1280 × 720 at scale 1. The [benchmark](../tests/performance/camera-overlay.jsx) times frame callbacks including projection, clipping, synchronous React updates and DOM writes. It excludes GPU rendering, browser layout and painting. After two warm-up batches, each run takes the median of seven batches of 1,000 stationary or 50 moving frames. The table reports the median of three runs in fresh browser profiles. Values below 1 µs are near the timer's resolution for these batches.

| Visible cameras | Stationary | Pan editor | Move selected camera |
| ---: | ---: | ---: | ---: |
| 0 | 0.4 | <1 | — |
| 1 | 0.7 | 38 | 36 |
| 10 | 1.5 | 58 | 36 |
| 100 | 8.0 | 234 | 60 |

At 100 cameras, a baseline run at `d13f4052` measured 322 µs moving one camera and 352 µs panning. Separating marker buttons, keeping drag callbacks stable and reusing icon elements brought the respective medians to 60 and 234 µs. Moving one camera ranged from 58 to 62 µs. The stationary loop still projects visible candidates and builds a temporary marker list. At 100 cameras the baseline was 6.7 µs and the final range was 7.7–8.1 µs. Revisit this loop if profiling larger scenes shows a problem.

Separate objects at the same screen position can obscure each other's icons. Select them from the hierarchy in that case. Consider a selection menu for overlapping icons and interactive lens handles in a future milestone. For now, adjust the lens in the Inspector.

<a id="c5"></a>
### C5 — Switch between Scene, Camera and Output views

#### Delivery plan

- [x] **C5.0** — Define the mode, ownership, framing and frame evaluation contracts below. Completed December 17, 2026.
- [x] **C5.1** — Playback-owned camera selection, final-pose camera evaluation and separate particle simulation and presentation. Completed December 17, 2026.
- [x] **C5.2** — Implement shared framing, aspect controls, the image rectangle and pointer conversion. Use the output aspect for camera guides.
- [x] **C5.3** — Add the mode control and locked Camera View with an explicit preview picker, mesh selection and optional selection outlines.
- [x] **C5.4** — Add Output View, clean output at rest and during playback, and unavailable-camera diagnostics.
- [x] **C5.5** — Handle scene switches, cached re-entry, prefab isolation, structural edits, undo, redo and recovery. Release stale bindings and input capture.
- [x] **C5.6** — Verify end-to-end interaction, output isolation, performance and resource lifetime. Document controls and measured results.
- [x] **C5.7** — Use Output View throughout the editor and migrate the saved Play preference.

#### C5.0 viewport contract

Offer **Scene**, **Camera** and **Output** on the main viewport. Display one view at a time. Changing modes never changes playback. Playback leaves the view alone by default.

| Behavior | Scene | Camera | Output |
| --- | --- | --- | --- |
| View source | Editor navigation camera | Explicit preview placement | Session active placement, otherwise the scene default |
| Navigation | Orbit, zoom and move | Locked | Locked |
| Viewport selection | Meshes, icons and handles | Meshes inside the image | None |
| Viewport dragging | Existing editing gestures | None | None |
| Selection outline | Honor editor preference | Honor editor preference | Hidden |
| Icons, guides, handles and range circles | Existing behavior | Hidden | Hidden |
| Editor ground plane and its shadows | Existing behavior | Hidden | Hidden |
| Framing | Entire viewport | Output frame with boundary | Clean output frame |

The lock applies to viewport gestures. The hierarchy and Inspector remain available. Editing a Transform or lens there updates the image through the existing property and history paths. In Output View keep editor diagnostics, timing displays and controls outside the image. Do not hide authored scene geometry that happens to serve as a floor.

#### Ownership and transitions

- **Editor viewport.** [MainView](../src/MainView.tsx) owns the mode, preview binding and aspect choice. Open a scene in Scene View. Leave the editor camera and its stored navigation preferences untouched while looking through another camera. Stop held movement and cancel unfinished viewport drags on departure. Restore the same pose, lens and editor display preferences on return. A view switch creates no scene edit, prefab override or database write.
- **Camera View.** On first entry, use the selected camera placement if available. Otherwise show the camera picker. List placements with hierarchy context so repeated prefab instances can be distinguished. Keep the preview pinned while selecting other objects, including other cameras. Use the picker to change shots. Retain that choice across mode switches within the same hierarchy. Neither preview selection nor the picker changes the saved default or the running shot.
- **Saved scene.** The C3 default remains the only persisted camera selection. **Make Active Camera** and **Clear Default Camera** retain their existing scene history behavior. A default change updates Output View at rest and initializes the next playback session. It leaves an existing session's shot unchanged.
- **Playback session.** [Playback](../src/Animation/Playback.ts) initializes the active placement from the default when a session starts, including a seek from rest. Provide an in-memory operation to switch to a compatible placement in the running scene. Reject foreign or invalid targets without losing the current shot. Pause, resume, seeks within the session and pausing at the end retain the shot. Restarting after completion initializes it again. Stop or disposal releases it. A pinned clip preview alone does not start a session. Neither switching modes nor changing the active shot resets time or creates history.
- **Output View.** Use session lifetime (`active`) to choose the source. The `playing` flag only controls time advancement. At rest show the default without invoking Play or resetting simulation. An active session with an unavailable shot stays unavailable even if the saved default is valid.

Use the [scene reference rules](scene-object-references.md) for placement identity. Resolve on selection or structural change and retain the live handle for frame evaluation. Follow verified remaps and recheck compatibility after component changes. Never choose a replacement by name, list order or a reused ID. Inactive ancestors and removed components keep their diagnostic binding so reactivation or restoration can recover it. Deletion follows the existing removal and history rules.

When a source is unavailable, clear the previous image and disable image picking. Use the [reference diagnostics](../src/Scene/SceneObjectReference.ts) to distinguish unassigned, invalid, missing, ambiguous, conflicting, incompatible and inactive targets. Offer **Scene** as a way back, the preview picker in Camera View, and guidance to repair the default or stop playback in Output View. Never silently render through the editor camera or another placement. Entering a different scene or prefab isolation clears the preview and returns to Scene View. Dispose the previous root's session and listeners. On return, revalidate the containing scene's saved default and leave its editor navigation intact. With no scene, keep free editor navigation available.

#### Frame evaluation and output

[Renderer](../src/Renderer/Renderer.ts) evaluates the selected view after playback and transform updates. Ordinary frames and fixed-step playback share the same final presentation stage so a moving camera, its billboards and the rendered image agree in the same frame.

1. Advance the existing animation and simulation clocks once. Retain any required fixed steps, including their intermediate transforms. Complete the final sampled pose and world transforms before reading the scene camera.
2. Choose the source for the current mode. Evaluate the live placement with `CameraRuntime.prepareView` and honor its availability result. Use an independent [RenderView](../src/Renderer/RenderView.ts) for scene cameras so their lens never overwrites the editor lens. Only Scene View advances editor navigation.
3. Present view-dependent particles from the final pose. Keep simulation independent of camera choice. Avoid a second presentation from the ordinary update path. Paused camera changes still update billboards without advancing particle state.
4. Use the same evaluated view and target dimensions for uniforms, lighting, shadows, drawing and the submitted picking snapshot. Suppress editor-only contributions before draw and shadow submission. Publish the snapshot only after a successful submission. Ignore stale asynchronous results after changing mode, scene or target.
5. Keep preview renderers independent. Switching modes must not recreate the scene, restart playback, advance simulation again or add an extra scene render pass. An unavailable camera must not stall playback. Keep reference resolution, hierarchy searches for camera selection and authored property reads out of the frame loop.

#### C5.1 implementation and verification

- `playback.activeCamera` exposes the session's expanded node. `activeCameraStatus` reports availability. `setActiveCamera(node)` returns a boolean. It rejects requests outside a session and rejects detached, foreign, ambiguous, inactive or incompatible targets without replacing the shot. A selected placement that later becomes inactive or loses its component stays bound for recovery.
- `outputCameraRuntime` supplies the live handle for the session or the saved default at rest. The [reference remapper](../src/Scene/ReferenceRemapper.ts) exposes the verified node for single-root references and updates it on structural changes, including replacement at the same address. Reading the shot requires no reference index or descendant walk.
- `renderer.viewMode` defaults to `scene`. The internal `output` source uses a separate `RenderView` and skips presentation and submission when unavailable. Playback continues. When the source changes while awaiting resources, the obsolete frame cannot publish a picking snapshot. C5.3 exposes Scene and Camera modes. C5.4 adds Output View and its diagnostics.
- [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) advances with `simulate(time)`. The frame driver calls `present(view)` once after the final pose, including paused frames with no simulation step. Existing callers of `update(time, delta, view)` retain the combined behavior for ordinary updates.
- `npm run test:rendering` exercises the [frame driver](../tests/rendering/playback-camera.mjs) with an animated parent, perspective and orthographic shots, a real billboard and seeded replay. It checks that stationary shots skip redundant camera uploads, switching views preserves simulation state and a superseded frame cannot reach picking. `npm run test:scene-history` covers temporary selection across repeated prefab placements, invalid switches, deletion and undo, component restoration and release on stop. The saved Inspector and animation/reference suites cover existing editor behavior.

#### Framing and picking

C5.2 adds **View → Aspect Ratio** above **Render Scale**. Select a camera in Scene View and switch between 16:9 and 9:16. The frustum should change while the editor view stays full size. Clear a Custom field and verify the guide holds its previous shape until the ratio is valid again. The choice lasts for the current editor session.

[Viewport calculations](../src/Renderer/Viewport.ts) fit the image inside the canvas wrapper. The displayed canvas bounds exclude the bars. The guide and camera share the output ratio before backing dimensions are rounded. The [browser checks](../tests/rendering/viewport.jsx) exercise the internal Output path, pointer mapping, layout changes and independent preview sizing. Camera View uses these calculations in C5.3.

Start with **Free**, **16:9**, **16:10**, **4:3**, **1:1**, **9:16** and **Custom**. Default to Free. Accept finite, positive custom width and height values as a ratio. Keep the last valid frame during incomplete input. Share the aspect choice between Camera and Output views for the editor session. Keep it independent of render scale, camera components and scene history.

Free fills the available viewport. For a fixed ratio, center the largest matching image rectangle inside the viewport and mask the remaining area. [Canvas3d](../src/Canvas3d.tsx) must distinguish CSS layout pixels from device pixels and scaled GPU dimensions. Apply render scale to the fitted image and preserve its aspect when limiting texture size. Use the same effective output aspect for the selected camera's Scene View frustum. The Scene navigation lens continues to use the full viewport.

Map pointer coordinates relative to the displayed image rectangle. Reject points in the bars before hit testing, without changing selection. Convert normalized image coordinates to WebGPU clip coordinates with Y inverted and depth endpoints 0 and 1. Use the matching submitted inverse matrix. Invalidate stale picking data during resize and view changes.

#### Locked Camera View (C5.3)

Choose **Camera** in the top toolbar’s viewport selector. On first entry, an active camera selected in the hierarchy opens immediately. Otherwise choose a placement from **Preview camera**. Paths include placement IDs when names repeat. The preview stays pinned when selecting a mesh or another camera. Returning to Scene restores navigation. Re-entering Camera in the same hierarchy restores the preview.

The [preview binding](../src/Scene/CameraPreview.tsx) belongs to the viewport and uses the scene reference tracker. The renderer receives the live camera handle. An unavailable shot displays a status in place of the image and disables picking. Use the picker to switch or return to Scene. **View → Selection Outline** applies to both modes. Camera View hides the editor floor and its shadows, markers, guides, range circles and shadow cascade visualization.

The [saved Inspector test](../tests/inspector/cameraPreview.jsx) checks repeated prefab placements, mesh picking, live edits, navigation locks, loss and recovery of the preview, editor floor submission and cleanup. The [rendering test](../tests/rendering/playback-camera.mjs) switches shots during paused playback and while particle presentation is pending.

#### Output View (C5.4)

Choose **Output** in the viewport selector to see the output at the aspect ratio set in **View → Aspect Ratio**. At rest the image follows the scene default. During a session it follows the active shot, including on pause, after seeking and at the end of playback. Stop returns to the current default. Switching views preserves the pinned Camera View placement and playback time.

Output View disables viewport interactions and hides selection outlines, the camera frame border, editor overlays, shadow cascade colors and GPU timing. It preserves those preferences for other modes. Use the hierarchy and Inspector to select and edit objects. If the camera is unavailable, a message replaces the image and identifies the affected source. Restore the camera, stop the session or return to **Scene** to repair the default.

**View → Switch to Output View on Play** is off by default and saved locally in this browser. Enable it while stopped to switch on the next scene Play. Enable it while playing or paused to switch immediately without changing playback. Pause and the end of playback keep the current view. Disabling the preference or stopping playback restores the previous view, including a pinned camera. If you started in Output, you stay there.

Choosing a view manually cancels automatic restoration for that session. To switch automatically again, turn the preference off and back on. Stop will then restore the most recent manual choice. Stepping, seeking and solo clip playback do not trigger the switch.

The [saved Inspector checks](../tests/inspector/cameraPreview.jsx) compare pixels and GPU pass counts for a fixed shot at rest, playing and paused. They exercise unavailable cameras, default recovery, input isolation and returning to the pinned preview. The [frame tests](../tests/rendering/playback-camera.mjs) cover moving cameras, particle presentation and completed playback.

#### Hierarchy changes and recovery (C5.5)

The [viewport](../src/Scene/CameraPreview.tsx) owns a playback session for the current expanded root. Switching scenes, reopening a cached scene and entering or leaving prefab isolation start in Scene View with the editor pose intact. The old playback session, preview binding and automatic Output View restoration end with the old root. On return to the containing scene, Output uses the revalidated default camera.

Within a hierarchy, preview and playback references follow verified moves and prefab conversions. Removing a camera component or deleting its placement retires the old runtime handle immediately. Undo can restore the tracked shot with a fresh handle. An unavailable shot stays unavailable until its placement recovers or the user chooses another camera. The saved scene default follows its own structural history.

[Pointer capture](../src/Scene/useViewportCapture.ts) is shared by mesh, marker and spotlight gestures. Navigation cancels an unfinished gesture before draining pending saves. A root or mode change also releases capture and clears obsolete picking and overlay state.

The [browser lifecycle checks](../tests/inspector/viewportLifecycle.jsx) exercise one mounted viewport through isolation, automatic Output View, cached re-entry, interrupted gestures and component recovery. The [scene-history suite](../tests/scene-history/scene-history.test.cjs) follows preview and playback references alongside saved camera changes through reparenting, conversion, deletion, undo and redo.

#### C5.6 verification and baseline

Completed December 17, 2026 against C5.5 (`36e440ed`). No production renderer changes were needed.

**Controls.** Choose **Scene** to navigate and manipulate objects, **Camera** to inspect a pinned shot with mesh selection, or **Output** to see the scene default or active playback shot. In **View**, set **Aspect Ratio** and **Render Scale** independently. **Switch to Output View on Play** is optional. Stop restores the previous view unless you chose another one manually.

**Interaction and lifetime.** Run `npm run test:viewport` with WebGPU-enabled Chrome. The [browser test](../tests/rendering/viewport-lifetime.jsx) mounts MainView with cached fixture data and a manually stepped renderer. It exercises four visits, each with five Camera → Output → Scene cycles, changing the preview placement each time. It uses square output at 50% render scale and checks the editor pose, framing, outline preference, shadow cascades, floor shadows and range circles. The floor and automatic Output preferences survive remounts. GPU timing, when supported, suspends in Output and resumes on return.

All 60 switches preserved the separate 96 × 96 shader preview's pixels and GPU pass count. With the selected camera in this fixture, Scene had three frame listeners, Camera one and Output zero. Closing each viewport during automatic Output playback removed every listener and tracked binding. After forced collection Chrome released all 136 monitored references, including roots, placements, runtimes, playback sessions, shots, preview bindings, listeners and canvases. The renderer and project remained reachable. This checks JavaScript reachability. It does not measure driver memory or guarantee when the browser reclaims GPU resources.

**Rendering.** Run `npm run bench:viewport` separately from other benchmarks. The [workload](../tests/performance/viewport.mjs) drives the production frame loop without React, editor floor or overlay. Each mode uses the same perspective shot, 640 × 360 at scale 1 and a seeded burst of 256 stationary billboards. The moving case alternates horizontal camera position between 0 and 0.1. The [runner](../tests/performance/run-viewport.mjs) reports medians across three fresh Chrome profiles. Recorded on Apple M1, macOS arm64, Chrome 159.0.8154.59.

| Mode | Motion | CPU submission (ms) | Through queue completion (ms) | GPU timestamps (ms) |
| --- | --- | ---: | ---: | ---: |
| Scene | Stationary | 0.400 | 1.317 | 0.852 |
| Scene | Moving | 0.400 | 1.242 | 0.786 |
| Camera | Stationary | 0.367 | 1.300 | 0.852 |
| Camera | Moving | 0.392 | 1.408 | 0.786 |
| Output | Stationary | 0.367 | 1.217 | 0.786 |
| Output | Moving | 0.417 | 1.283 | 0.852 |

Each profile discards two warm-up batches and takes the median of seven batches of 12 frames. CPU submission measures elapsed time through encoding and submission. Queue completion includes the wait for the batch to finish, amortized per frame. GPU time is the median of nine separate timestamp samples from the first to last timed pass when supported. CPU and GPU work overlap. These columns cannot be added, and small differences near timestamp resolution do not establish a faster mode. The measurements exclude browser layout, paint and display latency. Use `npm run bench:camera-overlay` for the separate editor callback cost described in C4.

In an untimed pass per profile, 20 Scene → Camera → Output → Scene cycles covered 240 frames. Every frame had one simulation call, one presentation, 256 billboard instances, one queue submission and 16 render passes. Stationary frames wrote zero camera buffers. Translation wrote three. Entering Camera from Scene or returning from Output to Scene wrote five. Camera → Output wrote two pose matrices because the two placements shared lens, aspect and position. These switch counts depend on the fixture.

**Regression coverage.** `npm run test:rendering` covers fixed-step simulation, camera uploads and stale frames. `npm run test:inspector-saved` exercises saved scenes, gesture cancellation and camera recovery. `npm run test:scene-history` and `node --test tests/scene-object-reference.test.mjs` cover reference identity and history replay. The baseline establishes no hardware-independent timing threshold. Recheck on target devices before treating these timings as a budget.

#### Output View terminology (C5.7)

Completed December 17, 2026. **Output** describes the audience-facing view for animation, simulation and interactive projects. The viewport mode is `output`. Playback exposes `outputCameraRuntime` and `outputCameraStatus`. The scene default, active playback camera and pinned preview retain their existing roles.

The editor migrates the previous browser preference to `switchToOutputViewOnPlay` on first use. It preserves both enabled and disabled values, gives an existing new value priority and removes the old key. No scene data or database changes are needed. The C5.6 measurements above use the updated labels.

#### Acceptance checks

| Step | Evidence required |
| --- | --- |
| C5.1 | Animate a camera parent and compare the sampled pose, billboard axes and submitted frame. Exercise both projections, paused seeks, restart, active switches and stop. Verify unchanged history and identical simulation state across modes. |
| C5.2 | Check center, edges and bars in landscape and portrait layouts, custom ratios, resize, device pixel ratio and render scale changes. Compare the guide to the output framing. |
| C5.3 | Preview one of two identical prefab cameras. Select another object and edit it through the Inspector. Verify the shot stays pinned, navigation and dragging are blocked, and returning to Scene restores the original view. |
| C5.4 | Compare output at rest, playing and paused. Check floor shadows, range circles, outlines, guides and icons are absent. Test an unassigned default and an invalid active shot without fallback. |
| C5.5 | Exercise disable, removal, deletion, undo, reparenting, prefab conversion, isolation and cached scene switching. Check exact placement identity, diagnostic recovery and release of old listeners. |
| C5.6 | Extend the C4 browser and WebGPU checks. Compare camera uploads, presentation counts, frame cost and retained references across repeated mode switches. Verify shader previews and saved editor preferences remain unaffected. |
| C5.7 | Run `npm run test:viewport` to verify the Output label, preference migration, precedence and reopening. Check the saved Inspector suite for Play, Pause, Stop and manual switching. |

C6 owns piloting and alignment. C8 covers simultaneous previews. Defer fixed-resolution output and render targets to C9. Background color, skybox selection and environment lighting require a separate environment design.

<a id="c6"></a>
### C6 — Align, create and pilot cameras

- [x] **C6.0** — Define camera commands, pose conversion, gesture lifetime, persistence and history. Completed December 17, 2026. Reviewed the editor and server save paths. The following decisions specify future behavior.
- [x] **C6.1** — Support arbitrary editor poses and lens settings. Verified world and local pose conversions on December 17, 2026.
- [x] **C6.2** — Save a combined Transform edit and verify history, prefab overrides and recovery. Completed December 17, 2026.
- [x] **C6.3** — Add both alignment commands and verify their distinct effects on the scene. Completed December 17, 2026.
- [x] **C6.4** — Extend object creation on the server and add Create Camera from View. Completed December 17, 2026.
- [x] **C6.5** — Add explicit piloting in Camera View and verify gesture boundaries and cancellation. Completed December 17, 2026.
- [ ] **C6.6** — Verify the complete workflow, performance and resource lifetime.

#### Commands and ownership

| Command | Where and what it targets | Result |
| --- | --- | --- |
| **Align Camera to View** | Scene View, selected camera placement | Move and rotate the camera to the editor pose. Preserve scale and every lens setting. One scene edit if the pose changes. |
| **Align View to Camera** | Scene View, selected camera placement | Move the editor camera and match the projection. Stay in Scene View with navigation available. No scene write, override or history entry. |
| **Create Camera from View** | Scene View, selected parent or hierarchy root | Create and select a child with the editor pose and projection. Stay in Scene View. One undo removes the entire child. Keep ordinary Create Camera available with its existing defaults. |
| **Pilot Camera** | Camera View, pinned preview placement | Explicitly unlock navigation for this camera. Each completed gesture edits its Transform. Leave the editor camera and its preferences untouched. |

Use the current editable hierarchy, including prefab isolation. Show the target name and hierarchy context to distinguish repeated instances. The alignment commands use selection even when a different preview is pinned. None of these commands assigns a default, switches the session camera or changes the output aspect. Output View stays locked. If the edited placement already supplies the output, its image naturally reflects the edit.

Until C7, disable scene writes from these commands during playback (including pause, seek and end hold), clip preview or recording. Keep read-only Align View to Camera available for a valid evaluated pose. Explain unavailable actions, including a missing target or read-only placement. Never fall back to editing a different placement.

#### Pose and projection (C6.1 and C6.3)

Read the final world pose from [EditorCamera](../src/Renderer/Camera.ts) after applying pivot, orbit and offset, or from [CameraRuntime](../src/Renderer/CameraRuntime.ts) for the selected placement. Stop residual motion before alignment. Support roll, vertical views and upside-down shots. Rebuild navigation state so the next frame and first navigation gesture preserve the matched orientation without a jump. Keep existing saved navigation preferences readable.

For a write, use the target's parent, or the chosen parent of a new camera. Treat an absent parent as identity.

1. Transform the desired world position as a point by the inverse of the full parent world matrix. Include translation, rotation and scale.
2. Compose ancestor rotations in the same order as CameraRuntime. Multiply the inverse of that rigid parent rotation by the desired world orientation. Extracting rotation from a scaled world matrix can introduce shear or reflections.
3. Convert the normalized local quaternion to the Transform's XYZ Euler radians. Prefer the equivalent angles nearest the existing values. Test wraparound and gimbal lock by comparing reconstructed orientations. Treat equivalent rotations, including opposite quaternion signs, as unchanged.
4. Reject singular parents or nonfinite results before applying either channel. Explain the problem, for example “Cannot position this camera because a parent has zero scale.” Reading a valid world pose requires no inverse. Preserve local scale, including negative scale.

Match projection mode, vertical field of view or orthographic half-height, and near and far planes. Preserve the destination's inactive lens setting or use the C2 default on creation. For the editor's pixel-based orthographic mode, capture rounded viewport height divided by 80 and the −200 to 200 clip range. When matching an authored orthographic camera, hold its world half-height through resize. Retain ordinary pixel-based navigation for unmatched editor views.

Use [RenderView](../src/Renderer/RenderView.ts) dimensions before render scaling. At equal aspect ratios the matched lens and pose must reproduce the same frame. At different aspects keep vertical framing and allow horizontal coverage to differ. Check exact composition in Camera View. Align Camera to View preserves the destination lens, so even at equal aspect ratios its framing can differ.

#### C6.1 implementation and verification

- Use `EditorCamera.matchPose(source)` with an evaluated rigid pose. The editor retains a rotation matrix relative to its navigation heading. Matching stops residual motion and keeps the preference-backed pitch, yaw and offset unchanged. Copy the active lens with `destination.lens.matchLens(source.captureLens())`. A pixel-grid source needs a viewport height before capture.
- Before writing a pose, update the editor pose and call [CameraPoseConversion](../src/Renderer/CameraPoseConversion.ts) with `toLocal(editor, node.parentNode, node)`. Pass the intended parent and omit the reference node for creation. The converter shares the runtime quaternion composition, uses the cached parent inverse and preserves equivalent local values to limit floating-point drift. Copy both returned vectors before queuing a save. The converter reuses its storage on the next call.
- The [camera checks](../tests/rendering/camera.mjs) passed for both projections, rolled and vertical poses, orbit pivot changes, singular and mirrored hierarchies and 30 successive round trips per orientation. Stationary matched views retained their pose revision for 30 updates. `npm run test:rendering` recorded 45 frames and 14 uploads. `npm run test:viewport` passed 60 view switches and released all 136 tracked objects.
- The C5 viewport benchmark reported zero stationary camera uniform writes in all three modes. Median stationary CPU submission times were 0.325 ms for Scene, 0.333 ms for Camera and 0.300 ms for Output across three profiles. This workload measures ordinary rendering and excludes alignment commands.

#### Persistence and undo (C6.2 and C6.4)

Finish outstanding property drafts and serialize with the [scene save queue](../src/Scene/Types/Scene.ts). Capture the intended placement and parent. Recheck their identity and transforms before committing. Abort stale operations. Skip unchanged channels within numerical tolerance, including gestures that return to their starting pose. No-op and cancelled operations preserve redo.

- **Owned Transform.** The existing server accepts one `PATCH /api/scene-objects/:id/components/Transform/properties` with separate `translate` and `rotate` paths. Send each changed vector with its expected previous state. Use the single-property path for one change. Record one component history entry after success. Undo and redo use the same atomic comparison and update. Calling the two existing Transform setters separately would split the gesture.
- **Prefab placement.** Merge only changed vectors into the existing sparse Transform override and use one `persistOverrideEdit` with the placement address and before and after descriptors. Preserve unrelated overrides and inherited channels. Keep vector-level labels, Apply and Revert. Undo restores the prior override state, including absence. Verify that siblings and the source remain unchanged until Apply.
- **Creation.** The sibling `game-server` accepts an optional `transform` on `POST /api/scene-objects/:sceneId`. Both `translate` and `rotate` must contain three finite numbers each. Omission keeps the identity Transform. Scale starts at one. The existing component payload supplies the Camera lens. The server writes both components and the parent placement before capturing the subtree history token. If an initial pose is supplied and a history snapshot cannot be captured, the transaction rolls back.

On rejection, restore the saved state, report the failure and leave history intact. Test a conflict on the second vector and an invalid creation payload. Neither may leave a partial write or orphan. Ensure a late response cannot overwrite a newer preview or select an object in another hierarchy.

#### C6.2 implementation and verification

Use `await scene.commitTransform(node, { translate, rotate })` for a completed authoring command. The [scene API](../src/Scene/Types/Types.ts) accepts any subset of local position, XYZ rotation in radians and scale. It copies the vectors synchronously, so the caller can reuse conversion storage. Keep gesture previews separate from authored values. End input capture before committing. A Transform-only preview can remain visible while the save settles. Existing Inspector and viewport gestures retain their own grouping.

[Scene](../src/Scene/Types/Scene.ts) finishes pending edits and rechecks the placement and world revision in the save queue. It compares against confirmed, inherited fields. Position differences up to 0.000001 per axis and equivalent quaternion orientations count as unchanged. Scale uses exact comparison so changing a small value to zero remains possible. Only changed vectors enter the existing property or override transaction. Success publishes the confirmed fields and records one undo entry. The method returns true only for a saved edit. A rejected request leaves the previous pose and history intact and reports the error under `transform-command`.

The [scene-history suite](../tests/scene-history/scene-history.test.cjs) passed all 158 tests against a temporary database. Coverage includes request counts, input reuse, undo and redo, a conflict on the second vector, parent movement while queued and a competing editor on a nested placement. Reload, sibling isolation, pending axis edits, Apply and Revert were verified. The existing server handles these transactions.

#### C6.3 alignment controls

In Scene View, select a camera in the hierarchy. The [Camera Inspector](../src/Inspector/CameraAlignment.tsx) offers both commands below the default camera control. Hover over a command to check the target hierarchy or learn why it is unavailable. The selected placement is the target even when another camera is pinned for preview.

- **Align Camera to View** stops residual editor movement and saves the editor's final world pose in the selected camera's local coordinates. Undo **Align Camera to View** restores position and rotation together. Repeating the command without moving preserves redo. The camera keeps its own projection, clipping planes and scale.
- **Align View to Camera** immediately matches the evaluated pose and lens, including animation previews. It stays in Scene View and invalidates the old frame for picking. Navigation can continue from the new pose. No scene changes are saved.
- Camera View and Output View disable both actions. Play, pause, clip preview and recording disable camera writes. A singular parent also prevents writing but still allows reading the world pose. In prefab isolation, the commands target the open hierarchy independently of default camera selection.

The [saved Inspector tests](../tests/inspector/saved.jsx) verified roll and orthographic framing while paused, preview and recording restrictions, mirrored and singular parents, isolated source edits, sibling independence, undo, redo and reload. The [viewport suite](../tests/rendering/viewport-lifetime.jsx) verified button availability across 60 mode changes. All 158 scene-history tests passed.

#### Create Camera from View (C6.4)

Frame a shot in Scene View. Choose a parent in the hierarchy or clear selection to use the open root. Open the hierarchy **+** menu and choose **Create Camera from View** below **Create camera**. The [toolbar](../src/Scene/SceneToolbar.tsx) selects the new camera and stays in Scene View. Check the shot in Camera View. Different viewport aspects can change horizontal coverage. Ordinary **Create camera** retains its original defaults.

Creation copies the editor's world pose, projection, active lens setting and clip planes. The editor converts the pose to parent-local coordinates and checks the parent again after pending saves. One undo removes the whole camera. Redo restores the saved composition even after navigating away. The default and pinned preview remain independent.

Hover over a disabled entry to see the reason. [Camera authoring](../src/Scene/CameraAuthoring.ts) shares mode, playback, preview, recording and parent checks with alignment. Deploy the server changes first and reopen the scene. The editor checks `supportsInitialTransform` on the existing tree response. Older servers leave the command disabled. No database migration is required.

The [browser checks](../tests/inspector/cameraCreation.jsx) cover root fallback, a rolled orthographic shot under a mirrored nested prefab, disabled actions, sibling isolation, undo, redo and reload. The [scene-history tests](../tests/scene-history/scene-history.test.cjs) verify a single creation request, rejected inputs, stale parents, transaction rollback and ordinary creation defaults.

#### Pilot controls (C6.5)

- [x] **C6.5.0** — Implement the pilot session, temporary pose preview, commit and cancellation. Completed December 17, 2026.
- [x] **C6.5.1** — Add the Pilot Camera toggle, exit control, scroll and drag navigation, pinch and Ctrl+wheel dolly. Completed December 17, 2026.
- [x] **C6.5.2.0** — Pan with Command + scroll in Scene View and Pilot Camera without changing keyboard focus. Completed December 17, 2026.
- [x] **C6.5.2.1** — Command + click a mesh surface in Scene View to center the orbit on that point. Completed December 17, 2026.
- [x] **C6.5.2.2** — Show a temporary orbit crosshair in Scene View. Completed December 17, 2026.
- [x] **C6.5.3** — Connect focus, capture, playback and hierarchy transitions and verify conflict handling end to end. Completed December 17, 2026.

Camera View opens locked. Offer **Pilot Camera** for an available, editable preview. Replace **Pilot Camera** with **Exit Pilot** while piloting. Pin the target throughout. Selecting another object in the hierarchy leaves the pilot target unchanged. Route navigation inside the image to the camera and suppress viewport picking and object drags while piloting. Use dolly for movement along the viewing axis and leave the lens unchanged.

- Capture the starting pose on first input. Preview the live Transform locally. End a pointer gesture on release and group wheel events until a short idle interval. Stop residual movement at the boundary. Submit one combined edit per changed gesture. Never save per frame.
- Escape cancels any unfinished gesture and exits to locked Camera View. Explicit exit also discards unfinished input. Completed gestures remain undoable. Release capture and clear timers on every exit.
- Cancel before changing view, preview target or hierarchy, entering playback or preview, undoing, redoing, or disposing the viewport. Also cancel on focus loss, unexpected capture loss, target removal, disablement or invalid parent conversion. Clear the temporary pose without undoing independent edits. Re-entry always starts locked.

##### Session and preview ownership (C6.5.0)

[CameraPilotSession](../src/Scene/CameraPilotSession.ts) is the programmatic foundation. Open a session with the pinned placement, renderer and a callback that reads the current animation preview or recording state. The session checks camera identity, mode, editability, playback and parent validity. Changing selection leaves it attached to the same camera.

1. Call `begin()` on first input. It returns the starting world pose for this gesture. Keep that snapshot intact and supply desired world poses to `preview()`. A gesture holds the scene's viewport cancellation callback.
2. [TransformRuntime](../src/Renderer/TransformRuntime.ts) samples position and rotation into the render node. The underlying live vectors, authored fields, animation bindings, lens and scale remain independent. The preview can release only its own sample. Animation can replace it safely.
3. Call `commit()` once at the gesture boundary. The session detaches the cancellation callback, skips unchanged channels and commits one **Pilot Camera** edit through C6.2. The last sample stays visible until the save settles. While pending, new gestures are refused. Rejection reveals the prior confirmed pose.
4. Call `cancel()` to abandon unfinished input and close the session. Already submitted edits follow normal scene history. A lost preview, changed parent, conflicting live pose or invalid target aborts further samples and prevents committing the gesture. The input owner must also call cancel immediately on exit, even if no further samples arrive.

The [scene-history tests](../tests/scene-history/scene-history.test.cjs) cover 60 samples without writes, a single nested prefab save, no-op gestures, undo, redo, reload, rejected saves and animation taking over the pose. The [browser test](../tests/inspector/cameraPreview.jsx) checks the rendered preview and restoration while a different object is selected.

##### Pointer controls (C6.5.1)

In **Camera** view, choose a camera and click **Pilot Camera** beside the picker. The button changes to **Exit Pilot**. The picker shows which camera you are editing. Selecting another object in the hierarchy keeps the shot pinned.

- Scroll with two fingers or use the wheel to look around in place. Scroll direction and sensitivity match Scene View. The piloted camera turns around its own axes and stays in position. Left-drag also looks around.
- Pinch or use Ctrl+wheel to dolly along the viewing axis. This preserves the lens settings, so orthographic objects keep their apparent size. Dolly sensitivity matches the editor camera at its default distance of five scene units.
- Middle-drag to pan along the camera’s right and up axes, including roll. Orthographic panning follows the visible height. Perspective panning uses the field of view at a reference distance of five scene units.
- A scroll or pinch gesture finishes after 250 ms of inactivity. If a drag overlaps it, release anywhere to finish one combined edit. Press **Escape** or click **Exit Pilot** to return to locked Camera View and discard any unfinished movement. Undo reverses the last completed gesture.

[Pointer controls](../src/Scene/useCameraPilot.tsx) track rotation from the starting pose and accumulate translation along the current camera axes. Cancelling a session clears the idle timer and releases pointer capture. The [browser checks](../tests/inspector/cameraPreview.jsx) exercise native drags outside the image, scroll and pinch grouping, Escape, undo, a rolled orthographic pan, focus loss, camera and mode switches, and playback restrictions.

##### Trackpad navigation (C6.5.2)

Place the pointer over the image. No click or keyboard focus change is required.

| Two-finger gesture | Scene View | Pilot Camera |
| --- | --- | --- |
| Scroll | Orbit the pivot | Look around in place |
| Control + scroll or pinch | Change orbit distance | Dolly along the viewing axis |
| Command + scroll | Move the pivot and camera together | Pan along camera right and up |
| Command + click | Center the orbit on a mesh surface | No orbit target |

In Scene View, horizontal movement follows the camera heading and vertical movement changes world height. Diagonal scrolling combines both. The next orbit stays centered on the translated pivot. The movement per pixel follows the visible height at the orbit distance. Piloting uses the same scale and axes as middle-drag, including camera roll.

The [viewport](../src/SceneViewport.tsx) treats trailing scroll events within 250 ms of a Command pan as part of that pan so momentum cannot turn into an orbit. Pause briefly before switching to unmodified scrolling. Control takes effect immediately. Scene navigation leaves history unchanged. Piloting creates one undoable edit per completed gesture. Locked Camera View and Output View ignore navigation.

The [browser checks](../tests/inspector/cameraPreview.jsx) cover keyboard focus, selection, momentum, undo and a rolled orthographic shot. The [rendering checks](../tests/rendering/camera.mjs) verify pan sensitivity and the next orbit around the translated pivot. Keyboard movement and on-screen movement pads are deferred.

##### Choosing an orbit point (C6.5.2.1–2)

In Scene View, hold Command and click a visible mesh surface. The nearest hit becomes the orbit point. The camera keeps its orientation and centers the hit at its original depth along the viewing axis. The next orbit turns around that point. An empty click with Command leaves the view alone. Neither action changes selection, Inspector focus or scene history. The new orbit distance follows the existing local camera preference.

A small crosshair marks the projected orbit point during orbit, zoom, pan and repositioning. It starts fading after 750 ms without navigation input. It ignores pointer events and appears only in Scene View.

The [Inspector browser test](../tests/inspector/cameraPreview.jsx) checks Command-click hits and misses with a focused input, marker centering and fading, and cleanup when switching views. The [camera tests](../tests/rendering/camera.mjs) cover off-center depth, orientation, subsequent orbit and the orthographic grid.

##### Pilot interruptions (C6.5.3)

The scene keeps a [pilot cancellation callback](../src/Scene/CameraPilotSession.ts) until the session ends, including between gestures. During a gesture the pilot also owns the viewport drag callback. Scene commands can release the pose, capture and idle timer synchronously before changing the hierarchy or starting playback. This adds no per-frame property or hierarchy checks to playback.

| Action | Result |
| --- | --- |
| Select another placement or edit an unrelated Inspector field | Keep the pinned camera and pilot session. |
| Edit the camera’s Transform or an ancestor’s Transform | Discard unfinished movement and keep the independent edit. |
| Exit, press Escape, lose window focus or pointer capture, hide the page, or leave the viewport | Discard unfinished movement and relock. |
| Change camera, change view, enter playback, preview or recording, or restructure the tree | Close the session. Returning to the shot starts locked. |
| Undo or redo | Cancel unfinished movement first, then replay scene history if available. Text inputs retain their own shortcuts. |
| Interrupt an already submitted edit | Let the save finish. A successful edit remains undoable. Rejection restores the confirmed pose, reports the save error and closes the pilot. |

After a pilot exits during a scroll burst, the viewport ignores trailing movement until 250 ms of quiet. This keeps trackpad momentum from moving a new shot or the editor camera. A new scroll within that interval also waits for the pause.

The [browser checks](../tests/inspector/cameraPreview.jsx) exercise capture loss, pending scroll timers, animation takeover, target changes and unmount. The [viewport checks](../tests/rendering/viewport-lifetime.jsx) exercise app-level history shortcuts, text input, hidden tabs, seeking and listener cleanup. The [scene-history checks](../tests/scene-history/scene-history.test.cjs) cover independent edits, hierarchy changes, prefab isolation, cancellation during a save, rejection and recovery.

#### Acceptance checks (C6.6)

1. In The Music Room, frame the piano, create a camera, navigate away and align the view back. Compare the frame after reload. Change the lens, align the camera to a new pose and verify that the lens survives. Pilot toward the sheet music, cancel a second gesture and undo and redo the first.
2. Repeat with both projections, roll, rotated ancestors, nonuniform and mirrored scale, and a singular parent. Exercise nested repeated prefabs, Apply, Revert, creation undo and redo, failed saves and scene switches. Verify request and history counts for each command.
3. Extend `test:rendering`, `test:scene-history`, `test:inspector-saved` and `test:viewport`. Check locked views, playback and preview transitions, input cleanup, selection independence and unchanged Output controls.
4. Compare `bench:viewport` and `bench:camera-overlay` against C5. Record frame costs, camera uploads and retained references after repeated pilot cycles. Keep conversion and history work out of ordinary playback. Verify stationary views avoid redundant uploads and inactive cameras incur no new per-frame work.

<a id="c7"></a>
### C7 — Animate and record cameras

Reuse Transform tracks for movement and rotation. Add lens tracks for vertical field of view, orthographic size and clipping planes. Integrate piloting with existing recording and take controls. Validate the effective clip range even when two channels interpolate independently.

Test pans, tracking shots, zooms and a dolly zoom. Scrub, pause, stop and discard a take without unintended saves, prefab overrides or history changes. Verify that committed keys update the intended clip. Keep projection switching as a possible discrete channel.

<a id="c8"></a>
### C8 — Render multiple views and camera previews

Advance scripts when available, animation, transforms and particle simulation once per simulation step. Present the resulting state separately for each view. Account for view-dependent billboard transforms, lighting buffers, shadow cascades, aspect ratio and target lifetime.

Start with a small live preview of the selected camera in Scene View. Compare one and two views at the same simulation time. Confirm identical simulation state, independent framing, no cross-view buffer corruption and resource release when the preview closes. Measure the extra rendering cost.

<a id="c9"></a>
### C9 — Support render targets, viewport rectangles and culling masks

Add fixed-resolution presets, texture outputs, normalized viewport X/Y/width/height and layer visibility. Exercise split-screen, picture-in-picture, minimaps, security monitors and rearview mirrors. Define render ordering, clear behavior, target resizing and feedback-loop prevention. Consider camera stacking and reflection probes separately.

<a id="c10"></a>
### C10 — Sequence shots and add advanced controls

Explore a dedicated camera track for cuts followed by blends. Verify deterministic seeking across shot boundaries and restoration of the prior active camera after playback. Use a wide room shot, a piano closeup and a return to the wide shot as the first sequence.

[R4 camera rendering](rendering-r4.md#camera-properties-and-ownership) owns exposure, tone mapping and white balance on the Camera component. Coordinate numeric tracks with C7 and per-view settings with C8. Keep the Scene navigation camera independent.

Consider follow and look-at controls and priority-based temporary cameras. Revisit [depth of field](rendering-r4.md#depth-of-field) with the piano close-up. Decide how sensor size and aperture relate to the existing vertical field of view before exposing lens controls. Expose appropriate live controls to future scripts without requiring a scripting language decision for the earlier milestones.

## Decisions to revisit

| Before | Question |
| --- | --- |
| C8 | What preview resolution, refresh policy and shadow budget keep the editor responsive? |
| C10 | How should scripts, sequences and temporary gameplay cameras arbitrate active camera changes? |
