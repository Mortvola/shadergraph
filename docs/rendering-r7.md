# R7 — Rendering workflows

**R7.0 complete, December 21, 2026.** [Rendering plan](rendering-system.md#r7--rendering-workflows) · [Music Room controls](rendering-r6.8.md) · [Comparison example](rendering-comparisons/bounce/index.html)

The goal is to answer three questions in the editor. How does this scene look under different lighting? Did the last edit bring it closer to the photograph? Which assets can I safely remove? R7.0 defines the workflows and acceptance tests. All controls, persistence changes and server work below are planned.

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

Start with R7.1. R7.2 and R7.3 can proceed independently. R7.4 uses both to record the lighting and compare the same framing. R7.5 can proceed independently once every persisted reference type is accounted for. R7.6 depends on R7.5. Run R7.7 after the workflows pass their individual tests. Keep camera effects, lighting calibration, automated photo matching and background asset deletion outside R7.

## R7.1 — Shader preview light

Add **Preview Light** beside the existing options in the [shader preview](../src/ShaderEditor/Preview.tsx). Show it for PBR previews and default it on. Keep the choice while the preview stays mounted, including channel changes and switching away from PBR and back. Preserve the current white, shadowless directional light and orientation. Gate its existing creation and cleanup on the option. Leave scene lights, environment and other previews alone.

**Acceptance.** Extend [shader rendering tests](../tests/rendering/shader-models.jsx). Compare default, off and restored PBR images. Check RGB, alpha and checkerboard controls, dragging the preview, non-PBR graphs, repeated toggles and unmount. Verify the original appearance returns, at most one key light exists per preview, and toggling causes no graph compilation, asset write or history entry.

## R7.2 — Named lighting presets

An artist can save **Evening**, preview **Morning**, move between cameras and return to the original lighting. Camera selection, lens, exposure, white balance, tone mapping and playback state stay independent. Names are examples chosen by the artist. Existing scenes start with an empty list.

- **R7.2.0 — Data and references.** Store a scene-owned list with schema version, stable ID, unique display name and light entries. Key each entry by a [scene object reference](scene-object-references.md) containing node ID and instance path. Include only selected lights. Store explicit per-light enablement, color, temperature mode and kelvin, and intensity in the light's native units. Record the expected light type and lighting mode for validation. Keep transforms, hierarchy activation, type conversion, shadow settings, environment assets and bake data outside the first version. Define client and server validation, scene duplication, remapping and undo fixtures before adding UI.
- **R7.2.1 — Preview.** Resolve entries once through the scene reference index. Reject missing, ambiguous, duplicate or incompatible targets before changing anything. Identify the affected entries and offer repair or removal. Snapshot live values by value, including light enablement. Use the existing [light preview](../src/Renderer/Drawables/Light.ts) and runtime setters. Disabling a light must leave its children alone. Switch presets against the same snapshot so omitted lights revert. Restore on exit, error, scene close or before structural edits. Re-resolve after hierarchy changes. End preview before playback, recording, undo, redo or conflicting light edits. Block entry while another tool owns the same values.
- **R7.2.2 — Authoring.** Add create from selected lights, rename, duplicate, update, delete, preview and exit actions. Distinguish updating a preset from changing scene lights. An explicit **Apply to Scene** action commits supported values through normal property and prefab override commands as one undoable edit. Restore preview first and reject the whole operation if any field lacks an authored equivalent. Never silently map light enablement to node activation. Show which fields prevent application.

Use normal dirty tracking for direct lighting and shadows. Respect [indirect lighting validity](../src/Scene/SceneIndirectRuntime.ts) when static inputs change. Indicate suspended bounce or stale reflection captures and restore valid results when inputs match again. Preview must never overwrite a saved bake or trigger an automatic rebake.

**Acceptance.** Exercise A → B → exit with overlapping and disjoint targets, a pre-existing runtime adjustment, two instances of one prefab, a disabled parent and a camera switch. Verify exact restoration, unchanged undo and redo stacks and zero preview saves. Test reparent, prefab conversion, removal, undo, reload and scene copy without retargeting by name. Check one-step authored undo and redo, incompatible data, interrupted preview and static versus movable light changes.

## R7.3 — Camera reference image

Load a local photo in Output for the selected camera. Fit the oriented image inside the actual Output rectangle in [the viewport](../src/SceneViewport.tsx). Center it, preserve its aspect ratio and clip to the camera frame. Keep letterbox bars clear. Start at 50% opacity with a 0–100% slider, quick hide/show, replace and clear. Switching cameras hides unrelated references and restores each camera's settings on return.

Use a pointer-transparent editor overlay above the rendered image. Keep camera controls usable. Decode once per replacement, honor orientation and release old resources on replacement, camera removal or close. Accept browser-decodable files. If HEIC decoding fails, explain how to use a local JPEG or PNG copy and retain the previous image. Ignore late results from superseded loads.

**Acceptance.** Test a rotated portrait, a 4:3 photo, mismatched aspect ratios, resize, high pixel density, render scale and camera piloting. Check opacity endpoints and alignment against known corners. No project upload, history entry, exported overlay or change to rendered pixels is allowed.

## R7.4 — Repeatable comparisons

Capture **Before**, make an edit and capture **After**. Freeze the first image and its settings. Compare at the same scale with a draggable divider, A/B toggle and synchronized detail zoom, following the [R6.8 example](rendering-comparisons/bounce/index.html). Keep the reference photo independent of both captures.

1. Capture the completed, display-transformed Output frame at the requested pixel size, before editor overlays, selection handles and bars. Wait for pending resources and temporal history to settle. Record the frame or paused time and actual exposure.
2. Store scene identity and revision, camera reference, world pose, projection and lens, pixel dimensions, aspect, render scale, antialiasing, exposure mode, white balance, tone mapping, lighting values or preset revision, environment, reflections and bake status with each image.
3. Compare metadata before presenting a matched pair. Require the same scene, framing, time and output dimensions. Explain mismatches and allow recapture. List changed settings and identify the intended variable, including deliberate lighting changes. Preserve both revisions so an authored edit can be compared. Offer explicit image and metadata export without embedding local photo paths.
4. Bound memory to the pair and temporary capture resources. Read back only on request. Cancel cleanly on device loss or scene switch. A failed replacement leaves the last good capture intact.

**Acceptance.** An unchanged deterministic scene produces matching images. Moving the camera or resizing Output flags a mismatch. A preset change retains framing and appears in the comparison details. Verify capture with the reference at 100% opacity, cancellation, export dimensions and resource disposal.

## R7.5 — Project asset dependency viewer

- **R7.5.0 — Inventory contract.** Extend the game server's AssetReferences and AssetDeletion rules so reporting and deletion agree. Identify canonical assets by type and ID. Return folder item IDs and paths separately for aliases. Include models, materials, shaders, textures, environments and animation clips. Record owner, field and target for each edge, including relational links and embedded numeric or string IDs.
- **R7.5.1 — Saved dependencies.** Inspect all saved scenes, prefab definitions, inactive components, instance overrides, clip descriptors, model and material slots, shader assignments, graph defaults, material parameters and scene environments. Include owners outside the current project. Respect access boundaries by reporting protected external use without disclosing inaccessible details. Track unresolved references and incomplete scans. Traverse cycles with a visited set.
- **R7.5.2 — Viewer.** Show **Uses** and **Used By**, direct references and expandable chains back to owners. Distinguish scene reachability from incoming references. Even an unplaced material protects its shader. Show aliases, external use, broken links and scan freshness. Mark reports stale after edits and allow refresh. Explain that unsaved changes are outside the saved inventory.

**Acceptance.** In the [Geometry Study](rendering-system.md), trace English walnut to the Surface default on **Lit • Interior surfaces** even though all 100 materials override it. Test an override-only reference, a closed scene, two types sharing an ID, multiple aliases, an external owner, a cycle and an unreadable descriptor. The viewer must perform no writes.

## R7.6 — Find Unused Assets and safe cleanup

- **R7.6.0 — Candidates.** Limit candidates to project-owned assets with one verified folder entry, complete coverage and zero incoming references across all owners. Protect shared, built-in, ambiguous and externally referenced assets. Keep cycles and dependencies of other unused assets for separate review. Refresh after deletion to reveal newly eligible assets. Require pending saves to finish and resolve unsaved work before cleanup.
- **R7.6.1 — Review.** Present an initially empty selection, names, types, paths, reasons and known storage estimates. Distinguish removing an alias from deleting an asset. Exclude alias removal from bulk cleanup. Preview the exact selection and require explicit confirmation of permanent deletion. Cancel leaves all data intact.
- **R7.6.2 — Commit.** Revalidate authorization, project membership, identities, aliases and all references on the server in one transaction. Follow the existing reference lock, folder lock and asset row lock order. Reject the whole selection if it changed or gained a reference. Report conflicts and refresh. Reuse the shared-file checks and durable cleanup queue. Drain only after commit and retry failed file removals.

**Acceptance.** Use disposable projects. Race confirmation against a new reference, alias, move and concurrent deletion. Verify rollback, shared filenames, interrupted file cleanup, stale selections and permission changes. Confirm English walnut survives and a truly unused test texture disappears after reload. Never run destructive tests against a reference room.

## R7.7 — Music Room review

Follow the [comparison protocol](rendering-system.md#comparison-and-performance-protocol) on a copy of the [R6.8 control](rendering-r6.8.md) (local project 21, scene 260). Keep the Geometry Study asset check separate (project 14, scene 252). Identify copies by name and camera references.

| Camera | Night reference | Inspect |
| --- | --- | --- |
| Reference Photo | IMG_6756 | Table, piano, sofa and floor contact |
| Reference Photo 2 | IMG_6757 | Drawer side, California map and music stand |
| Reference Photo 3 | IMG_6763 | Bench, sofa, entrance and highlights |

Use IMG_6762 for highlight checks. Reserve IMG_6761 for daylight. Keep the hallway and window dark at night. Preserve the 1,800 lm, 3000 K fixture and adjoining-room spill above the partition and through the passage. Keep environment intensity zero, local reflections off and bounce optional. Match 1400 × 1050 Output, original camera poses, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder.

Record all three matched pairs, preset switch and restore results, dependency paths and a disposable cleanup report. Compare with [R6.8 measurements](../tests/performance/rendering-r6.8.json) on the same hardware. Separate first use, preset switches, overlay interaction, capture and inventory time from warmed still and moving frames. Repeat in reverse order. Report median and p95 host and GPU times, frame intervals, draws, uploads and peak memory. Check disabled tools against the unchanged baseline and investigate repeated regressions. Retain the 16.67 ms GPU and 5 ms host targets and document existing misses separately.

**Exit criteria.** Reopen the control and verify its saved lighting, cameras and assets are intact. Publish reproducible comparison settings, test results, timing deltas and remaining visual issues. Track orange entrance spill and cool shaded surfaces separately from workflow correctness.
