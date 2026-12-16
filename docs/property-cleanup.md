# Milestone 10.0 — Property persistence and runtime audit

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

| Component | Registrations | What to investigate |
| --- | ---: | --- |
| Transform | 4 | Three vector callbacks and the enabled wrapper |
| Light | 0 | Explicit [field synchronization](../src/Renderer/Properties/LightProps.ts) is already in place |
| Cube | 2 | Material and shadow wrappers synchronize through [explicit application](../src/Renderer/Properties/CubeProps.ts) |
| Animation Player | 4 | Clips, autoplay, speed and machine wrappers |
| Particle System | 37 | Nested fields plus the component snapshot reaction |

[Property](../src/Renderer/Properties/Property.ts) registers a reaction even without a callback. Silent replacement disables and reinstalls it. [PropertyBase](../src/Renderer/Properties/PropertyBase.ts) reads the current callback when the reaction runs. Some owners attach callbacks after construction, including [module enablement](../src/Renderer/Properties/PSModule.ts). A constructor-only callback check could silently drop notifications.

One silent rate replacement produced **one full particle snapshot and one reaction registration**. [Emissions](../src/Renderer/ParticleSystem/Emissions.ts) writes rate and enablement directly during assignment. The separate particle reaction also maintains the authored snapshot used by reset and applies changed settings to prepared runtime data. It runs on authored changes, including silent previews. The component does not retain the disposer. Verify ownership and reachability before attributing a leak. Retest reset, cancellation, inherited propagation, undo and resource replacement after changing it.

## Runtime boundaries

- [SceneNode](../src/Scene/Types/SceneNode.ts) owns placement-local runtime handles. A fresh playback session and Stop restore authored state. The 100-write probe exercises transform position, world matrices and emission rate. It detected no MobX dependencies, additional reactions, component serialization, top-level modifier resolution or scene saves. The nested playback test also checks both placements after binding, across pause, live writes and resume.
- [Playback.watch](../src/Animation/Playback.ts) owns a session autorun and computed binding plans. Rebinding and Stop release the old subscription. [Track bindings](../src/Animation/TrackBindings.ts) resolve destinations during setup. Keep discovery and structural invalidation outside repeated sampling. [Paused Inspector checks](property-system.md#milestone-96--inspector-integration-verification) run only for the selected animated node.
- [ParticleRuntime](../src/Renderer/ParticleSystem/ParticleRuntime.ts) prepares emitter settings and samplers on changes. [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) consumes prepared data during simulation and presentation. The existing dependency probe checks these loops after resource warm-up.
- [MaterialManager](../src/Renderer/Materials/MaterialManager.ts) registers weak placement references. [MaterialRuntime.clear](../src/Renderer/Materials/MaterialRuntime.ts) unsubscribes and releases handles. [Material](../src/Renderer/Materials/Material.ts) uploads dirty uniforms. Preserve invalidation on asset changes and the paused resource retry path.
- Removing a subtree from the scene index calls `releaseBindings`. Prefab navigation retains prior roots in `rootStack`. In 10.4 check detached emitters and material subscriptions. In 10.5 measure retained heap over repeated navigation and measure animation fan-out separately from binding refresh.

## Regression checks before retiring callbacks

Run `npm run test:scene-history` with the [temporary server](scene-history-testing.md). The diagnostic counts are observations so cleanup can reduce them. The isolation and persistence assertions remain mandatory.

1. Reject an axis write with a newer rotation drag still open. Confirm the viewport retains the drag, reload sees the old values, and finishing creates one undoable edit. Repeat on definitions and placements. Reading `pendingSaves` flushes drafts, so the test captures the older promise before starting the drag.
2. Reject a position write while an Inspector edit sets Scale X to zero. Verify that the scale persists through Undo, Redo and reload without resurrecting the rejected position. This replaced the legacy direct setter case in 10.1.
3. [10.2.0](property-system.md#milestone-1020--particle-authoring-baseline) exercised delayed and rejected saves for rate, emission enablement and bursts on definitions and placements through both mixed and field-only edits. Starting a second field edit cancels an active preview. 10.2.1 retired the mixed particle fixtures and kept the field-only cases. Direct mutation tests now check for zero queued writes and unchanged history. All five measured gestures went from 32 particle descriptors for 32 updates to zero in 10.2.2.
4. Run `npm run test:inspector`, `npm run test:inspector-saved` and `npm run test:rendering` for mounted controls, real prefab and clip storage, pixels, materials and GPU uploads. Verify [performance](property-benchmarks.md#milestone-100--cleanup-baseline) separately.

Explicit clearing of inherited particle assets remains a separate storage decision. This audit introduces no new meaning for null or omitted IDs.
