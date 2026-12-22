# R7 — Rendering workflows

**R7.7 complete, December 22, 2026.** [Rendering plan](rendering-system.md#r7--rendering-workflows) · [Music Room controls](rendering-r6.8.md) · [Comparison example](rendering-comparisons/bounce/index.html)

The goal is to answer three questions in the editor. How does this scene look under different lighting? Did the last edit bring it closer to the photograph? Which assets can I safely remove? R7.0 defines the workflows and acceptance tests. R7.1 adds the preview control. R7.2.0 adds scene storage and reference handling. R7.2.1 previews saved presets. R7.2.2 adds preset authoring and application. R7.3 adds local reference photos for camera alignment. R7.4 compares two frozen Output frames. R7.5 traces saved asset dependencies. R7.6 adds reviewed cleanup. [R7.7](rendering-r7.7.md) verifies these workflows in the Music Room.

## R7.0 — Ownership and delivery

| State | Owner and lifetime | Effect on saved work |
| --- | --- | --- |
| Preview Light | One mounted shader preview | Local display option |
| Named lighting preset | Scene, with a stable preset ID and versioned data | Explicit edits save and participate in undo and redo |
| Active lighting preview | One open scene session | Reversible runtime values only |
| Reference image and alignment | Local to the open scene and camera | No image upload or project dependency |
| Before and After | Local comparison session with two frozen captures | Explicit export only |
| Dependency report | Server snapshot of saved references, requested on demand | Read-only and potentially stale |
| Cleanup | Server transaction for an explicitly confirmed selection | Permanent deletion outside editor undo |

Keep [runtime properties](property-system.md) separate from authored edits. Resolve references, validate patches and prepare GPU changes when inputs change. An idle tool must add no frame polling, scene traversal, readback, texture upload or server traffic. Close sessions and release resources on owner disposal. Preserve existing scenes without migrating them on open.

R7.2 and R7.3 can proceed independently. R7.4 uses both to record the lighting and compare the same framing. R7.5 can proceed independently once every persisted reference type is accounted for. R7.6 depends on R7.5. Run R7.7 after the workflows pass their individual tests. Keep camera effects, lighting calibration, automated photo matching and background asset deletion outside R7.

## R7.1 — Shader preview light

The [shader preview](../src/ShaderEditor/Preview.tsx) shows **Preview Light** beside **Checkerboard** for PBR graphs. It starts on and controls the existing white, shadowless directional light. Turning it off can leave a surface dark when it has no other illumination. The choice survives channel and lighting model changes until the preview unmounts. Scene lights, environment and other previews remain independent.

**Acceptance.** Run the [shader rendering tests](../tests/rendering/shader-models.jsx) with `node tests/rendering/run.mjs`. Compare default, off and restored PBR images. Check RGB, alpha and checkerboard controls, dragging the preview, non-PBR graphs, repeated toggles and unmount. Verify the original appearance returns, at most one key light exists per preview, and toggling causes no graph compilation, asset write or history entry.

## R7.2 — Named lighting presets

An artist can save **Evening**, preview **Morning**, move between cameras and return to the original lighting. Camera selection, lens, exposure, white balance, tone mapping and playback state stay independent. Names are examples chosen by the artist. Existing scenes start with an empty list.

### R7.2.0 — Data and references

Implemented in the editor and game-server. Run the server migration `1732487084686_scene_lighting_presets` before deploying the updated API. Scene and tree reads include `lightingPresets` and `lightingPresetsRevision`. Existing scenes start with an empty list at revision zero. Opening a scene leaves its saved data untouched.

[Version 1](../src/Scene/LightingPresets.ts) stores a stable scene-local ID, a trimmed name unique without regard to case, and one or more selected lights. Each entry has a stable ID within its preset, a [scene-relative target](scene-object-references.md), expected light type and mode, enablement, RGBA color, temperature flag and kelvin. Physical point and spot lights use luminous flux in lumens. Directional physical lights use illuminance in lux. Legacy lights use a unitless intensity multiplier. The first version excludes transforms, hierarchy activation, type changes, shadows, environments, cameras and bake data.

- Call `scene.setLightingPresets(list)` for an explicit edit. The client snapshots the list and [resolves changed entries](../src/Scene/PresetTargets.ts) against one expanded scene. The server validates the entire payload and checks changed targets against effective prefab overrides. Disabled lights remain valid. Duplicate placements within one preset are rejected.
- `PATCH /api/scenes/:id/lighting-presets` accepts the list and expected revision. A successful change produces one history entry with a server-issued token. Undo and redo submit the token and current revision. Stale writes fail without replacing the saved list.
- Hierarchy transactions remap each affected scene once, including closed scenes. Deleting a placement clears its target while retaining the entry and values. Signed history restores that slot. Removing only a Light component leaves the reference in place and the binding becomes incompatible. Unchanged broken entries can be retained while repairing others.
- For a scene copy, pass a complete source-to-destination placement map to `copyLightingPresets`. The helper preserves local IDs, copies values, rejects missing mappings and starts a fresh revision. The fixture builds the destination hierarchy explicitly. This milestone adds no scene duplication command.

Run `npm run test:scene-history` with the sibling server for validation, repeated instances, reparenting, conversion, deletion, copy, undo, stale writes and reload. Run `npm run test:environments` for older room comparisons. Only the untouched empty list at revision zero is excluded from pre-preset baseline hashes.

### R7.2.1 — Preview

Open a scene containing saved presets. Click the **Scene Settings** gear in the Scene toolbar and choose **Lighting preview**. Closing the dialog leaves the preview active. Select another preset to compare it from the current camera. Choose **Off** or **Exit preview** to return to the prior live lighting. The selector is hidden in prefab editing and in scenes with no presets.

[LightingPreview](../src/Scene/LightingPreview.ts) validates the whole set before applying it. It snapshots the affected live channels and each light's enabled flag by value. Switches restore omitted lights and reuse the original baseline for common targets. Legacy intensity scales RGB once. Physical lights use their native units. A disabled light leaves its children alone and a disabled parent stays disabled. Runtime setters leave the animation sample free and allow the static lighting checks to compare actual values. No frame callback, persistence request or history command is needed to preview.

- Scene close, hierarchy edits, light edits, undo, redo, playback and animation recording end preview. Finish competing edits, playback, baking or reflection capture before entering preview.
- A broken target ends the preview and reports the affected entry. Close Scene Settings, select a compatible replacement in the hierarchy, reopen Scene Settings and choose **Use selected light**, or choose **Remove entry**. Removing the only entry removes the preset. These explicit repairs save one undoable edit. Dismiss the message to leave the preset untouched.
- Static input changes suspend baked bounce until the inputs match again. Movable lights leave the bake valid. During preview the last reflection capture remains visible and is conservatively marked stale. Exit restores its previous status unless an authored edit invalidated it. Baking and refreshing captures are blocked during preview.

Run `npm run test:scene-history` for preset switches, restoration, interruption, placement repair and undo. Run `npm run test:indirect` and `npm run test:environments` for the selector, WebGPU lighting, bake reuse and reflection capture lifetime.

### R7.2.2 — Authoring

Click the **Scene Settings** gear in the Scene toolbar and choose **Lighting presets…**. Use **Back to settings** to return to preview and indirect lighting controls. The first preset opens directly in the light picker. For subsequent presets choose **New preset**. Enter a unique name, choose lights by their hierarchy paths and select **Save preset**. The current light selection is checked initially. **Select all** includes inactive placements. **Light On** controls the light during preview independently of its parent and children.

| Action | Result |
| --- | --- |
| Rename, Duplicate, Delete | Edit the scene's preset list. Duplication creates a new preset ID. Deletion requires confirmation. |
| Preview, Exit preview | Temporarily change live lighting and restore it without creating history. |
| Update from Scene | Recapture selected lights from authored properties, including prefab overrides. Preserve entry IDs for retained lights. Omitted entries are removed. |
| Apply to Scene | Exit preview and write supported values to the referenced placements as one undoable scene edit. Camera settings and node activation stay unchanged. |

The [preset editor](../src/Scene/LightingPresetEditor.tsx) captures color, temperature settings and physical intensity in lumens or lux. Legacy intensity starts at 1. A disabled light or a legacy intensity multiplier other than 1 has no matching authored field. The editor identifies those entries and blocks application of the entire preset. Missing and incompatible placements can be repaired through **Lighting preview**.

Deploy the companion game-server with the editor. R7.2.2 uses the R7.2.0 database schema. The new `PATCH /api/scenes/:id/lighting-presets/apply` endpoint checks the preset revision, placement identities, base properties and all override layers in a transaction. It derives changes from the stored preset, preserves unrelated properties and creates overrides only for differences. Undo and redo verify the expected state against a server-issued history token. Reapplying identical values adds no history. Normal [indirect lighting validity](../src/Scene/SceneIndirectRuntime.ts) and shadow updates continue without an automatic rebake.

Run `npm run test:environments` for the [browser workflow](../tests/inspector/lighting-presets.jsx) and `npm run test:scene-history` for atomic application, stale writes, nested instances, reload and history.

**Acceptance.** Exercise A → B → exit with overlapping and disjoint targets, a pre-existing runtime adjustment, two instances of one prefab, a disabled parent and a camera switch. Verify exact restoration, unchanged undo and redo stacks and zero preview saves. Test reparent, prefab conversion, removal, undo, reload and scene copy without retargeting by name. Check one-step authored undo and redo, incompatible data, interrupted preview and static versus movable light changes.

## R7.3 — Camera reference image

In **Output** with a resolved camera, choose **Reference → Load photo…**. To adjust framing, select the same camera in **Camera** view and choose **Pilot Camera**. The photo starts at 50% opacity. Use the slider from 0–100% or the eye button to hide and show it. **Replace photo…** keeps the opacity and shows the replacement. **Clear reference** resets the controls.

Each camera keeps its own photo and settings until the scene closes. Switching cameras during playback follows the active shot. The [reference controls](../src/Scene/CameraReference.tsx) decode files locally using the browser. If HEIC decoding fails, use a local JPEG or PNG copy. A failed replacement leaves the previous photo intact. Replacing, clearing, removing the camera or closing the scene releases the old image. Late decode results cannot restore a discarded photo.

The overlay uses the same fitted [canvas rectangle](../src/Canvas3d.tsx) as the camera. It respects image orientation, centers the full photo without stretching and leaves letterbox bars clear. Pointer input passes through to the viewport. The photo stays outside project storage, undo history, GPU rendering and captured output.

**Verification.** Run `npm run test:inspector-saved`. The [photo checks](../tests/inspector/cameraReference.mjs) and [camera workflow](../tests/inspector/cameraPreview.jsx) cover a 4:3 JPEG, an EXIF-rotated portrait, frame bounds across resizing and render scales, opacity endpoints, piloting, shot changes, replacement failures and cleanup. At full opacity the captured pixels and GPU pass count must still match clean Output.

## R7.4 — Repeatable comparisons

1. Select **Output → Compare**. Stop playback for a still scene or pause at a specific time for animation. Leave **Capture width** blank for the current Output pixels and render scale. Enter a width to render at full resolution with the same camera aspect. For example, 1400 at 4:3 produces 1400 × 1050. The viewport returns to its previous sizing after capture.
2. Enter the **Intended change**, such as fixture temperature. Choose **Capture Before**, close the dialog and edit the scene or preview a lighting preset. Reopen **Compare** and choose **Capture After**.
3. Drag the divider or select **Before** and **After**. Both images share the same zoom and scroll position. Expand changed settings to see both values. A different scene, camera reference, world pose, lens, playback time, aspect, pixel size or render scale blocks the comparison. Correct the listed differences and recapture either side.
4. Download the PNGs and **Export metadata** for a JSON record. Clear the pair when done. Changing the open scene root also releases the pair. The reference photograph remains separate and its filename and pixels stay out of the exports.

[Capture](../src/Scene/OutputCapture.ts) checks for pending edits, materials, geometry, textures, environment, probe and bake work. It requires two stable submissions and reads automatic gain only during capture. Meter readings must agree within 0.001 EV over at least 250 ms. A 30-second timeout, cancellation or graphics device loss leaves existing captures intact. The [comparison dialog](../src/Scene/OutputComparison.tsx) retains two compressed images and releases download URLs when closed. Idle comparisons install no frame listener.

Each image records the scene ID and a local edit revision that advances with history entries, undo and redo. These revisions are meaningful within the open scene. The report includes camera and display settings, actual EV, lighting values and preview preset revision, environment, reflections and indirect lighting status. Stopped scenes can still animate time-based shaders or particles. Shader time is recorded separately. Pause at the same playback time to match animated content.

**Verification.** Run `npm run test:inspector-saved` for the [browser checks](../tests/inspector/outputComparison.mjs). They exercise identical PNGs with an opaque reference, camera and resolution mismatches, preset changes, automatic exposure, export dimensions, cancellation and cleanup. Run `npm run test:viewport` for viewport lifetime checks.

## R7.5 — Project asset dependency viewer

Open **Project → Asset Dependencies…**. The viewer starts with the selected project entry when available. Search by name, path or type. Select an asset to see all of its folder entries. **Uses** lists its direct targets. **Used By** lists incoming references and identifies the field on each owner. Follow a link to change the selection or expand a chain in place. A repeated item ends that branch.

**R7.5.0 — Inventory contract.** Deploy the companion game server with the editor. No database migration is required. `GET /api/projects/:id/dependencies` builds a read-only, repeatable-read snapshot on demand. Each asset has a canonical type and ID. Folder paths and entry IDs identify aliases separately. A prefab entry points to a scene definition. Links contain the owner, field and target. AssetReferences supplies the shared embedded ID fields and unassigned values. AssetDeletion checks all embedded types in components, overrides, clips, shader descriptors and material parameters, including named and indexed material slots. Shader assignments and scene environments are relational links.

**R7.5.1 — Saved dependencies.** The scan includes closed scenes, disabled components, prefab placements and overrides. Reachability starts at saved project scenes and follows references through a visited set. An unplaced material still protects its shader. Owners outside the project contribute a protected-use flag without their names, paths or field details. Missing targets, invalid IDs, unresolved folder entries and unreadable records make the report incomplete. Legacy empty override arrays contain no assignments. Large databases can take longer to scan because the server checks owners across projects.

**R7.5.2 — Viewer.** The [viewer](../src/Project/AssetDependencies.tsx) retains the timestamped snapshot for the open project. Successful editor writes mark the snapshot stale. Unsaved work is excluded. Use **Refresh** after saving or when another session may have changed data. The viewer performs no writes, polling or automatic cleanup. A lack of known links is insufficient evidence for deletion.

**Verification.** Run `npm run test:inventory` with the companion server. The [disposable PostgreSQL fixture](../tests/inspector/inventory.mjs) covers collisions across types, folder aliases, a closed scene, prefab and override-only links, clip cycles, external owners, unreadable data, missing targets and deletion protection. The [browser checks](../tests/inspector/inventory.jsx) verify navigation, cycle handling, refresh and read-only requests.

The read-only Geometry Study check found 203 canonical items in local project 14. English walnut (`texture:85`) has one incoming link from the **Surface** default on **Lit • Interior surfaces** (`shader:35`). All 100 materials assigned to that shader override Surface. The saved default still protects the texture.

## R7.6 — Find Unused Assets and safe cleanup

Open **Project → Find Unused Assets…**. Start with a saved project. Finish any recording or animation preview and stop playback. Review the results in a disposable copy before deleting anything important. **Deletion is permanent and cannot be undone.**

**R7.6.0 — Candidates.** The companion server provides `GET /api/projects/:id/unused-assets`. No migration is required. The read-only scan uses the same inventory as Asset Dependencies. Eligible models, textures, materials, shaders, environments and clips must have a positive asset ID, one verified project entry and zero incoming references across owners. Shared assets, aliases, ambiguous ownership, cycles and dependencies of unplaced assets stay protected. Incomplete scans offer no candidates. Shader bindings embedded in animation track property names now count as references.

**R7.6.1 — Review.** The [dialog](../src/Project/UnusedAssets.tsx) starts with nothing selected. Each row shows the name, folder path, type, ID, entry, reason and estimated bytes. The estimate uses the database row size plus known file size and excludes shared files. Actual disk space recovered can differ. Select individual items and choose **Review** to see the exact selection. **Cancel** leaves all assets intact. Removing one folder alias is a separate operation. Finish pending saves and resolve errors before continuing. Refresh if edits made the scan stale.

**R7.6.2 — Commit.** **Permanently delete** sends only the reviewed selection and explicit confirmation to `POST /api/projects/:id/unused-assets/delete`. The server takes the exclusive reference lock, locks folder membership and project ownership, then locks selected asset rows in a consistent order. It rechecks privileges, ownership, folder paths, row versions and dependencies before deleting anything. One conflict rejects the entire selection. Both success and conflict trigger a new scan with an empty selection. Newly eligible assets require another review. The editor removes committed entries from the project tree and clip library.

The current server uses a single database role and has no per-user project permissions. Cleanup requires database read and delete privileges and rejects row-filtered visibility or ambiguous project roots. Shared files survive while another asset uses them. File cleanup jobs commit with the database changes. The existing worker processes them after commit and retries failures on its periodic drain.

**Verification.** Run `npm run test:inventory` against the companion server. The [database checks](../tests/inspector/cleanup.mjs) use temporary PostgreSQL and upload storage. They cover competing saves, moves, aliases, simultaneous deletion, revoked privileges, rollback, shared filenames and retry after failed file removal. The [browser checks](../tests/inspector/cleanup.jsx) cover save errors, review, cancellation, project tree updates and reload. The read-only Geometry Study scan on December 22 found zero eligible assets. English walnut and its shader remained protected. Keep deletion tests confined to disposable projects.

## R7.7 — Music Room review

**Completed December 22, 2026.** See the [matched views, measurements and reproduction steps](rendering-r7.7.md). Both runs reproduced all six R6.8 frames. Keep bounce optional and investigate the entrance and shaded surfaces separately.

Follow the [comparison protocol](rendering-system.md#comparison-and-performance-protocol) on a copy of the [R6.8 control](rendering-r6.8.md) (local project 21, scene 260). Keep the Geometry Study asset check separate (project 14, scene 252). Identify copies by name and camera references.

| Camera | Night reference | Inspect |
| --- | --- | --- |
| Reference Photo | IMG_6756 | Table, piano, sofa and floor contact |
| Reference Photo 2 | IMG_6757 | Drawer side, California map and music stand |
| Reference Photo 3 | IMG_6763 | Bench, sofa, entrance and highlights |

Use IMG_6762 for highlight checks. Reserve IMG_6761 for daylight. Keep the hallway and window dark at night. Preserve the 1,800 lm, 3000 K fixture and adjoining-room spill above the partition and through the passage. Keep environment intensity zero, local reflections off and bounce optional. Match 1400 × 1050 Output, original camera poses, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder.

Record all three matched pairs, preset switch and restore results, dependency paths and a disposable cleanup report. Compare with [R6.8 measurements](../tests/performance/rendering-r6.8.json) on the same hardware. Separate first use, preset switches, overlay interaction, capture and inventory time from warmed still and moving frames. Repeat in reverse order. Report median and p95 host and GPU times, frame intervals, draws, uploads and peak memory. Check disabled tools against the unchanged baseline and investigate repeated regressions. Retain the 16.67 ms GPU and 5 ms host targets and document existing misses separately.

**Exit criteria.** Reopen the control and verify its saved lighting, cameras and assets are intact. Publish reproducible comparison settings, test results, timing deltas and remaining visual issues. Track orange entrance spill and cool shaded surfaces separately from workflow correctness.
