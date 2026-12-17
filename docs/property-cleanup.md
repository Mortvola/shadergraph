# Milestone 10.0 — Property persistence and runtime audit

See the [10.6 final audit](#milestone-106--final-audit) for the current write paths and verified runtime boundaries.

Baseline revision `dac6575`, December 16, 2026. This audit leaves the editor, renderer, database formats and performance limits unchanged. See the [migration plan](property-system.md#migration-milestones) and [runtime measurements](property-benchmarks.md#milestone-100--cleanup-baseline).

**10.1 update.** [Transform cleanup](property-system.md#milestone-101--transform-persistence-cleanup) removed the direct vector setters and the Transform save callback. The tables below describe the original 10.0 baseline. Transform now registers zero reactions.

**10.2.1 update.** [Particle cleanup](property-system.md#milestone-1021--particle-autosave-removal) removed particle save callbacks and `SceneObject.saveComponent`. The runtime synchronization reaction remains active. Name changes and Animation Player placement edits still use the shared descriptor queue.

**10.2.2 update.** [Particle field synchronization](property-system.md#milestone-1022--particle-field-synchronization) reduced the silent rate edit to zero component snapshots. At that point a default particle component still registered 37 reactions and silent rate replacement re-registered one.

**10.2.3 update.** [Particle reaction cleanup](property-system.md#milestone-1023--particle-reaction-cleanup) reduced those counts to one and zero respectively. The remaining component reaction tracks in-place edits and batches runtime patches. Shared fields attach an observer only while they have a callback. The tables below preserve the 10.0 measurements.

**10.2.4 update.** [Integration verification](property-system.md#milestone-1024--particle-integration-verification) completed the particle work. The saved Inspector now verifies rate propagation and sparse local overrides against PostgreSQL. Keep these checks when consolidating the remaining scene save paths in 10.3.

**10.3.0 update.** The [persistence baseline](scene-history-testing.md#animation-player-assignments-and-renames) covers assignment and rename failures before caller migration. The historical paths below describe 10.0.

**10.3.1 update.** [Atomic field override removal](property-system.md#milestone-1031--atomic-field-override-removal) uses the existing field queue and placement endpoint.

**10.3.2 update.** [Animation Player assignment migration](property-system.md#milestone-1032--animation-player-assignment-migration) removed `AnimationPlayer.setOverride`. Both definitions and placements use one field batch for clips and dependent autoplay changes. Name writes and direct scene test fixtures remain for 10.3.3 and 10.3.4.

**10.3.3 update.** [Rename consolidation](property-system.md#milestone-1033--rename-consolidation) removed the scene object name callback and autosave flag. The editor now queues renames explicitly. Keep the pending write tracking shared by renames and history when retiring legacy descriptor saves in 10.3.4.

**10.3.4 update.** [Descriptor cleanup](property-system.md#milestone-1034--retire-obsolete-descriptor-paths) removed `updateObjectComponent`, `saveOverride`, the optional merge mode, `queueDescriptor` and `rebaseDescriptor`.

**10.3.5 update.** [Integration verification](property-system.md#milestone-1035--persistence-integration-verification) covers the completed migration. The table below records the original 10.0 audit.

## Which writes still use snapshots?

[SceneObject](../src/Scene/Types/SceneObject.ts) installs two component save callbacks. Both call `saveComponent`. A definition serializes the effective component and a placement serializes its local component overrides. A separate callback handles names. The [scene save queue](../src/Scene/Types/Scene.ts) also accepts complete placement overrides from the Animation Player.

| Source | Path at 10.0 | Cleanup decision |
| --- | --- | --- |
| [Transform axes](../src/Inspector/Fields/TransformFields.ts), [viewport position](../src/Scene/useViewportDrag.ts), [spot rotation](../src/Scene/useSpotLightDrag.ts) | Scene groups edits by channel and axis or whole vector. `updateComponent` applies the preview silently and calls `transformChanged`. `persistTransform` patches a definition channel. `saveTransformOverride` merges a channel into the confirmed placement overrides. | Keep gesture boundaries, sparse synchronization and conflict checks. These paths already bypass `queueDescriptor`. |
| Direct [Transform](../src/Renderer/Properties/TransformProps.ts) vector setters | `Property.set` triggers the vector's reaction. `handleChange` calls both `transformChanged` and `saveComponent`. Enabled uses a separate bound field. | 10.1. The direct setters remain in compatibility tests. No production Inspector or viewport caller was found. Preserve immediate live updates when retiring autosave. |
| [Inspector bindings](../src/Inspector/Fields/Binding.ts) for activation, Light, Cube, particles and player settings | `beginPropertyEdit`, `setComponentProperty` or `setComponentProperties` stage a field or batch. Definitions use property PATCH requests. Placement edits merge changed paths into confirmed local data and submit an override with the expected previous value. | Keep atomic descriptors, batch history and override membership. The placement endpoint accepts a component-shaped payload even for field edits. |
| Direct [particle setters](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) | Scalar, distribution, gradient, module and renderer callbacks can reach `handleChange` and `saveComponent`. Direct rate, burst and enablement mutations exercise this route in the mixed-save tests. | 10.2. Migrated controls use field bindings. Preserve silent applied previews for curves, gradients and [ordered bursts](../src/Inspector/ParticleSystem/PSEmissions.tsx). Replace runtime synchronization before deleting its reaction. |
| [Animation Player clip assignment](../src/AnimationEditor/AnimationDock.tsx) | Definitions batch Clips and Autoplay when necessary. On placements [setOverride](../src/Animation/AnimationPlayer.ts) may remove a stale local autoplay alias, then calls `saveOverride` with the sparse player descriptor. | 10.3. This is an active production caller of `queueDescriptor`. Preserve inherited fallback and a single undo step when both fields change. |
| [Names](../src/Scene/Types/SceneNode.ts) | `changeName` routes ordinary definition edits through `renameNode`. Placement edits use the name property's callback and `saveOverride(Self)`. The Self branch bypasses component rebasing. | Keep rename history, expected names and placement labels independent of component callback cleanup. |
| Component presence, Apply, Revert and history | Structural operations restore component state, remove a path or replay an Apply token. [Clip documents](../src/AnimationEditor/ClipDocument.ts) save a revisioned clip through separate storage. | Preserve snapshots needed for reconstruction, conflict detection and replay. Keep clip and scene histories separate. |

### Failure ordering

[SaveQueue](../src/State/SaveQueue.ts) runs writes in order. Field commands compute their changes against confirmed storage when they run. A rejected write leaves later commands free to save their own changes. The scene tracks in-flight renames for history and keeps newer labels visible during rollback. An omitted placement field restores inheritance, including when a local value would equal its parent.

[Transform recovery](../src/Scene/Types/Scene.ts) rebuilds the affected node and replays newer drafts for that node. Field rollback retains its own confirmed values and preview handling. Component presence and history still need reconstruction, and Apply and Revert still need expected values for conflict detection.

The former unsaved-key set had no readers after the legacy scene writers were removed. Material persistence uses the queue's observable error map. A successful retry clears only that material's error. Scene and project switches wait until the pending save promise stops changing and ignore superseded navigation requests.

## Reaction costs and ownership

The [scene-history probe](../tests/scene-history/scene-history.test.cjs) counts calls to MobX `reaction` during default component construction, checking separately that an empty scene object registers zero reactions after 10.3.3. These are registrations in the model fixture. They exclude React observers, computed values, playback sessions and GPU resources. They do not measure retained objects.

| Default component | 10.0 reactions | 10.4.0 reactions |
| --- | ---: | ---: |
| Transform | 4 | 0 |
| Light | 0 | 0 |
| Cube | 2 | 0 |
| Animation Player | 4 | 0 |
| Particle System | 37 | 1 |

At 10.0 a silent rate replacement created a full particle snapshot and registered another reaction. At 10.4.0 both counts are zero. [Property](../src/Renderer/Properties/Property.ts) registers a reaction only while a callback is attached. The [particle authoring reaction](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) collects scalar changes and observes computed descriptors for editable distributions, gradients and bursts. It updates the authored reset snapshot and patches the runtime. The component does not retain a disposer. Check reachability during lifecycle verification before attributing a leak.

## Runtime boundaries

The [integration regression](scene-history-testing.md#runtime-integration-verification) exercises both material slots and all five components on a nested placement. The [performance report](property-benchmarks.md#milestone-1045--runtime-integration-verification) records the initial allocation miss and repeat.

The 10.4.0–10.4.5 checks cover live access, [binding invalidation](scene-history-testing.md#animation-binding-invalidation) and [GPU writes](property-benchmarks.md#milestone-1043--gpu-dirty-tracking). See the [test procedure](scene-history-testing.md#runtime-isolation-baseline) for the measured cases.

| Area | Setup or change | Repeated access |
| --- | --- | --- |
| [SceneNode](../src/Scene/Types/SceneNode.ts) | Each expanded placement owns live handles. Light and emitter replacement checks runtime identity before reconnecting drawables. Reset reads authored values at Stop and session start. | Transform, Light, Cube, Particle System and Animation Player handles hold live values. The nested probe checks both material slots as well. |
| [TransformRuntime](../src/Renderer/TransformRuntime.ts) | Vector writes check the entire change before invalidating derived data. | Translation skips stationary axes. World queries resolve pending changes. |
| [LightRuntime](../src/Renderer/LightRuntime.ts) | Scalar validators are selected at module load. The first public color read creates one checked view per light. | Scalar reads use local storage. Animation bindings and the renderer read the underlying channels directly. |
| [Playback](../src/Animation/Playback.ts) | A session autorun observes computed player plans, addresses and layout. Rebinding and Stop dispose the previous observer. [Player settings](../src/Animation/AnimationPlayer.ts) expose clips, autoplay and the state machine to binding discovery. | Sampling uses prepared [track bindings](../src/Animation/TrackBindings.ts). Speed changes go through the command timeline. Pause, live writes and resume did not recompile the player, walk descendants or rebuild layout in the nested playback probe. |
| [ParticleRuntime](../src/Renderer/ParticleSystem/ParticleRuntime.ts) | Authored edits and explicit patches prepare settings, samplers and asset requests. Reading settings after a live scalar change can create a new frozen snapshot. | [Simulation and presentation](../src/Renderer/ParticleSystem/ParticleSystem.ts) consume prepared values. Direct rate and enablement access bypasses settings snapshot creation. |
| [MaterialManager](../src/Renderer/Materials/MaterialManager.ts) | First successful parameter lookup registers a weak reference. Asset edits refresh handles. [Clear](../src/Renderer/Materials/MaterialRuntime.ts) unsubscribes and invalidates them. | Cached lookups use the placement's name and ID map. A vector read after a write can create a frozen copy. [UniformValues](../src/Animation/Material.ts) checks revisions and compares effective channels before [Material](../src/Renderer/Materials/Material.ts) uploads dirty uniforms. |
| [Material](../src/Renderer/Materials/Material.ts) | Each shared stage with uniforms keeps detached defaults. Initialization merges overrides before the first write. Direct edits skip unchanged values. | A bind retries a pending shared write. Live instances compare revisions on access and retain dirty values after a synchronous failure. |
| [LightBuffer](../src/Renderer/LightBuffer.ts) | Replacing a view's target buffer forces an upload. | The buffer compares packed words with the last successful upload. Unchanged frames still perform that comparison. |

### Scene ownership

The [lifetime tests](scene-history-testing.md#scene-and-binding-lifetimes) distinguish the following operations.

| Transition | Retained | Released or invalidated |
| --- | --- | --- |
| Reopen the current scene | Root, clock, playback, simulation and handles | No change |
| [Switch cached scenes](../src/Scene/Types/Scene.ts) | Scene tree, authored state, material subscriptions, cube bindings and completed emitter batches | Playback observer, particle instances, pending emitter preparations, graph registrations and pending prefab navigation |
| [Move within a graph](../src/Renderer/Drawables/SceneNodes/RenderNode.ts) | Component registrations, commands, live values, batches and pending loads | World transforms and addresses affected by the move are recomputed |
| Enter or leave a prefab | Scene data and a stack of node and scene IDs | Previous placements, material subscriptions, emitter batches, preview and selection |
| [Remove a placement](../src/Scene/Types/SceneNode.ts) | Other placements and shared assets | Player callbacks, placement handles, drawable bindings, emitter resources and permission to publish late cube results |
| [Switch projects](../src/Project/Types/Project.ts) | Shared renderer infrastructure | Active and cached scene roots and their bindings. Late scene loads are discarded. |

Scene switches keep cached material handles subscribed to asset changes. A pending cube request can complete on a detached cached root. It cannot add the root to the active graph. A permanently removed placement rejects that completion. The checks cover scene-owned resources. They do not measure garbage collection or global asset cache retention.

## Regression checks before retiring callbacks

Run `npm run test:scene-history` with the [temporary server](scene-history-testing.md). The reaction assertions use the 10.4.0 counts above. The isolation and persistence assertions remain mandatory.

1. Reject an axis write with a newer rotation drag still open. Confirm the viewport retains the drag, reload sees the old values, and finishing creates one undoable edit. Repeat on definitions and placements. Reading `pendingSaves` flushes drafts, so the test captures the older promise before starting the drag.
2. Reject a position write while an Inspector edit sets Scale X to zero. Verify that the scale persists through Undo, Redo and reload without resurrecting the rejected position. This replaced the legacy direct setter case in 10.1.
3. [10.2.0](property-system.md#milestone-1020--particle-authoring-baseline) exercised delayed and rejected saves for rate, emission enablement and bursts on definitions and placements through both mixed and field-only edits. Starting a second field edit cancels an active preview. 10.2.1 retired the mixed particle fixtures and kept the field-only cases. Direct mutation tests now check for zero queued writes and unchanged history. All five measured gestures went from 32 particle descriptors for 32 updates to zero in 10.2.2.
4. Run `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering` for mounted controls, real prefab and clip storage, pixels, materials and GPU uploads. Verify [performance](property-benchmarks.md#milestone-100--cleanup-baseline) separately.

Explicit clearing of inherited particle assets remains a separate storage decision. This audit introduces no new meaning for null or omitted IDs.

## Milestone 10.6 — Final audit

Reviewed `8269e85` against the [10.0 inventory](#which-writes-still-use-snapshots). The inventory describes the starting implementation. Use the following paths for new work.

| Operation | Current owner | Verified boundary |
| --- | --- | --- |
| Author a component field | [Scene](../src/Scene/Types/Scene.ts) field transactions and Transform gestures | Explicit commits preserve grouping, sparse placement overrides, conflict detection and history. Clip assignments can remove dependent autoplay in one batch. Renames have their own queued operation. |
| Run scene logic | [SceneNode](../src/Scene/Types/SceneNode.ts) live handles | Resolve the placement once. Repeated writes operate on live state. A session reset restores the authored values. |
| Animate | [Playback](../src/Animation/Playback.ts) and [track bindings](../src/Animation/TrackBindings.ts) | The session observes structural inputs. Prepared destinations combine keyed channels with live bases. Stop releases the observer and targets. |
| Update a shader parameter | [MaterialRuntime](../src/Renderer/Materials/MaterialRuntime.ts) | A live write checks the binding and values, updates channels and tracks revisions. Repeated equal values preserve clean GPU state. Binding replacement invalidates obsolete handles. |
| Edit a particle distribution | [ParticleSystemProps](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) | One authoring reaction handles in-place changes. Simulation consumes prepared values. Direct live rate access reads and writes a number. |

The old component save callbacks and shared descriptor queue are gone. No calls to `saveComponent`, `updateObjectComponent`, `queueDescriptor`, `rebaseDescriptor` or `saveOverride` remain in `src`. Structural operations, conflict checks and history still use snapshots. Placement field changes can still send a component-shaped payload.

The [scene-history probes](../tests/scene-history/scene-history.test.cjs) reconfirmed the 10.4.0 registration counts above. Across 100 iterations covering all five component types and both material slots, the warmed handle probe observed zero MobX dependencies and zero calls to the monitored inheritance, descriptor, persistence and history paths. Authored snapshots and undo/redo lengths stayed unchanged. The separate playback and rendering tests cover observer disposal, pose release and upload behavior.

These checks cover engine APIs used directly by tests. They do not exercise a script host, global asset eviction or every possible allocation. The [final measurements](property-benchmarks.md#milestone-106--cleanup-verification) and [remaining technical debt](property-system.md#remaining-technical-debt) separate steady-state costs from setup and retained memory.
