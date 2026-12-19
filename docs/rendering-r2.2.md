# R2.2 — Scene environment controls

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment architecture](rendering-r2.0.md)

## R2.2.0 — Scene settings contract

Each scene owns one environment. All cameras, Scene and Output share it. Selecting an HDR asset in the Project panel still opens its independent preview. Preview exposure, orientation and projection stay local to that preview.

The [scene environment schema](../src/Properties/SceneEnvironment.ts) uses the editor's property codecs, defaults and capability flags. Its fields are serializable and readable by scripts. Only the numeric controls allow runtime writes. The schema stays outside the node component registry. No field participates in prefab inheritance, overrides or animation.

| Property ID | Default | Contract |
| --- | --- | --- |
| `SceneEnvironment.assetId` | `null` | Clear with null. Otherwise use the positive 32-bit signed ID of an environment in the same project. |
| `SceneEnvironment.intensity` | `1` | Nonnegative linear lighting multiplier within finite float32 range. Zero disables environment illumination while retaining the asset. |
| `SceneEnvironment.rotation` | `0` | Finite yaw in radians about world +Y. Preserve signed values and full turns. Display degrees in the Inspector. Apply inverse yaw to world lookup directions. |
| `SceneEnvironment.backgroundMode` | `"Default"` | Preserve the existing background. R2.5 adds panorama visibility and independent background intensity. |

### Persistence boundary

R2.2.1 implements this API. Scene and tree reads include the same complete pair of fields. A successful update returns that pair too.

```json
{
  "environment": { "assetId": 42, "intensity": 1, "rotation": 0, "backgroundMode": "Default" },
  "environmentRevision": 3
}
```

`readSceneEnvironment` accepts a scene or tree descriptor. If both fields are absent, it supplies fresh defaults and revision zero without modifying the descriptor or requesting a save. Prefer the current tree response when it includes the pair. Fall back to the scene descriptor only when both fields are absent. Reject incomplete pairs, incomplete settings, unknown settings and invalid values. Keep a valid ID on load even when the asset is missing or fails to prepare. Report the problem and use legacy lighting until repaired.

Send a complete authored snapshot to `PATCH /api/scenes/:id/environment` for a commit, undo or redo.

```json
{
  "environment": { "assetId": null, "intensity": 1, "rotation": 0, "backgroundMode": "Default" },
  "expectedRevision": 3
}
```

- Map `assetId` to the existing nullable `scenes.environment_id` foreign key. Validate scene ownership, project membership and the complete snapshot on the server. Reject prefab targets and invalid settings with 422.
- Compare the nonnegative integer revision under a scene lock. Return 409 for stale edits. Increment once per changed snapshot and preserve the revision for a no-op. The scene environment revision is independent of the default camera revision and the HDR asset's content revision.
- Use the latest acknowledged revision for each history operation. History stores authored values. Omit leases, GPU objects, preview controls, diagnostics and runtime values.
- Keep runtime edits in a separate live copy. Coalesce numeric changes into dirty uniforms. Resolve resources only on reference, asset revision or device changes. Unchanged frames need no property traversal or uploads.

Run `npm run test:properties` for the [contract cases](../tests/properties/scene-environment.test.mjs) and compile-time descriptor checks. This milestone defines data and validation only. It leaves saved scenes, Inspector controls and rendering unchanged.

## R2.2.1 — Persistence and scene loading

The sibling `game-server` migration `1732487084683_scene_environment` adds double-precision intensity and rotation, background mode and a scene environment revision. It keeps the existing nullable asset foreign key and deletion protection. Run `node ace migration:run` in the server repository when upgrading a development database. Existing rows receive the defaults without an editor save.

Both `GET /api/scenes/:id` and `GET /api/tree-nodes/:sceneId/:id` return the complete pair above. The [editor scene](../src/Scene/Types/Scene.ts) reads the tree snapshot in preference to the earlier scene read. It retains the owning scene's settings during prefab navigation and emits an independent copy in `toDescriptor()`. Reading the descriptor alone does not download the HDR source or prepare GPU resources.

The PATCH endpoint validates the full snapshot, serializes changes under a scene row lock and checks the owning project while folder ancestry is stable. The asset reference lock coordinates assignments with deletion. Only a changed snapshot updates the row and advances its revision.

| Result | Meaning |
| --- | --- |
| 200 | Current settings and revision, including for an unchanged submission |
| 404 | Scene does not exist |
| 409 | Stale expected revision. Reload before editing again. |
| 422 | Invalid payload, invalid scene ID, prefab or ambiguous ownership, missing or foreign asset |

### Verification

- `npm run test:properties` checks descriptor validation and legacy fallback, including rejection of incomplete tree snapshots.
- `npm run test:environments` checks both read paths, assignment, clearing, deletion protection, double precision, project isolation, prefab rejection and competing edits. It compares PostgreSQL row versions across an unchanged save.
- `npm run test:scene-history` opens the editor scene from a stale descriptor after an API update, verifies the newer tree snapshot wins and checks that mutating an exported descriptor leaves authored settings intact.

## R2.2.2 — Scene Inspector and history

Double-click a scene in the Project panel to open it. Select that scene again after inspecting a node or asset to return to its **Environment** section. Other scenes display their settings read-only. Return from prefab editing to change scene settings or replay an environment edit.

| Control | Behavior |
| --- | --- |
| HDR asset | Choose an imported environment by folder and name. Choose None or click the X to clear it while preserving intensity and rotation. An unavailable reference retains its ID until explicitly changed. |
| Intensity | Enter a nonnegative lighting multiplier. Drag the label horizontally to adjust by 0.01 per pixel. |
| Rotation (°) | Enter a signed angle or drag the label by one degree per pixel. Storage uses radians. |

The Scene toolbar enables Undo as soon as a valid draft changes. Enter or leaving the field commits typing. Escape cancels it. Invalid input discards the draft, including any valid prefix. Each completed drag, typing session or asset choice creates one undo step when the value changes.

The [Inspector](../src/Inspector/SceneEnvironment.tsx) shows pending changes while the scene retains its last confirmed settings for serialization. Each queued edit updates only its own field on the latest confirmed snapshot. A failed save rolls back that field and reports an error in the Scene panel. Failed undo or redo leaves the history entry in place. A revision conflict requires reloading the project to get the current settings.

Run `npm run test:environments` for [browser coverage](../tests/inspector/scene-environment.jsx), including active scene selection, draft undo, dragging, clearing, unavailable assets, rejected saves and reopening. Run `npm run test:scene-history` for overlapping writes, prefab restrictions and concurrent edits.

## R2.2.3 — Scene environment runtime

The [runtime](../src/Environment/SceneEnvironmentRuntime.ts) belongs to the displayed scene. Scene, camera preview and Output use the same binding on the main renderer. Inactive scenes, isolated prefab editing and material previews have no scene environment binding. An unassigned scene allocates no environment GPU resources.

The scene exposes a synchronous handle while displayed. Its intensity and rotation are independent of serialization, history and the save queue. Rotation uses radians. The asset ID and background mode are read-only.

```ts
const live = scene.environmentRuntime;
if (live) {
  live.intensity = 0.5;
  live.rotation = Math.PI / 2;
}
```

- Inspector drafts, cancellation, failed saves and history replay synchronize the changed authored fields, preserving unrelated live values. Playback starts from the current settings. Pause and resume preserve runtime changes. Stop and restart restore the latest authored values.
- Project metadata resolves on assignment and reacts to item availability and content revision. The scene and Inspector preview share the [cubemap manager](../src/Environment/EnvironmentCube.ts). Reassignment immediately drops the old binding. Removing the last owner cancels pending source work. Late metadata updates cannot reattach a previous selection.
- Until the cube is ready the binding is absent. The Scene panel reports missing assets and offers retry for failed metadata or GPU preparation. Restoring a missing project entry rebinds it automatically. Device replacement rebuilds the cube and uniform for active owners.
- The scene owns one 16-byte uniform outside the cube ledger. The renderer flushes it before submitting a view. Its four float32 values are lighting intensity, cosine of yaw, sine of yaw and a reserved zero. Multiple writes before a draw collapse into one upload. A return to the last uploaded values skips the upload. Clean frames perform a dirty check without property traversal, resource lookup or allocation.
- Changing intensity or rotation never regenerates the cube. R2.3 and R2.4 will consume the binding for lighting. Visible backgrounds follow in R2.5.

Run `npm run test:environments` for the [WebGPU runtime test](../tests/rendering/scene-environment.mjs). It checks actual Scene and Output submissions, shared ownership, playback isolation, Inspector feedback, cancellation, retries, content revision changes, missing assets, device replacement and cleanup. Use `npm run test:scene-history` for the broader editor and playback regressions.

## R2.2.4 — Regression and performance

The [environment suite](../tests/scene-history/environments.test.mjs) uses temporary projects and PostgreSQL. It covers assignment, clearing, reopen, Inspector history, competing revisions, invalid references, retry, device replacement and cleanup. The [playback test](../tests/performance/scene-environments.mjs) adds a camera and cube, edits live values in Output, swaps assets and reopens two projects twice each. It checks the saved settings and revision on reopen and verifies that playback leaves the undo and redo labels unchanged.

### Playback with a 2K environment

[Recorded results](../tests/performance/rendering-r2.2.4.json) use the Lebombo 2048 × 1024 HDR panorama on an Apple M1 with 8 GiB, Metal 3 and headless Chrome 159. Output was 800 × 450. Each case measured 180 intervals after warmup. Host time includes the edit and frame submission. GPU work overlaps subsequent frames.

| Settings | Callback p95 (ms) | Host p95 (ms) | Environment uniform writes |
| --- | ---: | ---: | ---: |
| Unassigned | 16.7 | 0.3 | 0 |
| Assigned, unchanged | 16.8 | 0.3 | 0 |
| Intensity | 16.7 | 0.2 | 180 |
| Rotation | 16.7 | 0.3 | 180 |
| Two intensity edits and a rotation per frame | 16.7 | 0.2 | 180 |

None of the 900 measured intervals exceeded 25 ms. No measured frame performed an environment asset lookup, fetch, panorama upload or settings buffer allocation. Multiple changes shared one 16-byte uniform write per frame. These numbers cover scene controls and resource management. Diffuse lighting begins in R2.3.

Initial assignment took 118.7 ms. Switching back to the 2K panorama from a generated 1K panorama took a median 88.2 ms across three runs. Reopening a project took a median 84.5 ms across four runs. These end-to-end measurements include persistence or project loading, preparation and queue drain. Treat them as small samples. Asset swaps can span several frames. [Synchronous HDR decoding](rendering-r2.1.md) remains a candidate for a worker before supporting frequent swaps.

The run recorded 11 downloads and 11 panorama uploads. All 11 settings buffers were destroyed by the final scene close. A preview sharing the cube kept it alive after scene close. Tracked texture allocations peaked at 28 MiB (16 MiB panorama and 12 MiB cube) and returned to zero after the last release in each project. This accounting excludes driver overhead and unrelated renderer allocations.

### Legacy Music Room scenes

Both projects were read through a GET-only proxy. The R1 input comparison omits the environment fields only for the exact default settings at revision zero. Chrome receives the full response. All three camera captures matched the stored hashes in both orders, with 230 geometry and 244 PBR batches. Camera settings, placements, materials, upload counts, memory and controls matched the original baselines.

[Playback at 1400 × 1050](../tests/performance/rendering-r2.2.4-playback.json) produced 2,160 intervals across the two rooms and both orders. Callback p95 was 16.7–16.8 ms with zero intervals over 25 ms, matching [R2.0](rendering-r2.0.md). Host submission p95 ranged from 1.6 to 2.0 ms and the longest final queue drain was 17.5 ms. Chrome reported display-link warnings. Headless callback timing cannot establish physical presentation rate or GPU headroom.

### Reproduction

Run `npm run test:environments` for six measured frames per case with generated fixtures. To record a full run, supply a local HDR file and output path. The report includes the source SHA-256. The last two commands require the local editor API and the original room projects.

```sh
HDR_FILE=/path/to/lebombo_2k.hdr SCENE_HDR_REPORT=/tmp/scene-hdr.json npm run test:environments
npm run --silent bench:room -- --frames 3 --verify 14 252 17 255
npm run --silent bench:room -- --playback --frames 180 --verify 14 252 17 255
```

The suite enforces work counts, ownership and persistence. Timing comparisons are for review across runs on the same hardware.
