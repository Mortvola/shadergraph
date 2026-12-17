# Property system design and migration plan

**Status — All ten property system milestones are complete.** [Final verification](#milestone-106--cleanup-verification) records two variable allocation measurements. [Remaining technical debt](#remaining-technical-debt) includes the cost of editable particle curves. The ten main milestones below track the property redesign independently of the [animation milestones](animation-system.md). Scripting is a design requirement for the runtime API. Choosing a language and building a script host are future work.

**Runtime performance is the first constraint.** Resolve inheritance when authored data changes. Give rendering, simulation, animation and scripts direct access to live component state. A runtime write can invalidate a matrix or a GPU buffer, but it must never create a prefab override, save to the database or change either undo or redo history.

## A concrete example

A particle prefab emits 100 particles per second. A derived prefab sets the rate to 200. One scene placement overrides it to 300.

1. Resolve the placement once and initialize its emitter with the number 300. Another placement without that override starts at 200.
2. During play, a script sets the first emitter's rate to 500. Simulation reads 500 directly. The second emitter stays at 200.
3. Stop play. The first emitter returns to 300. Its override, the prefab assets and the editor's history are unchanged.
4. In edit mode, click the blue **Emission Rate** label and revert the override. The emitter now uses 200. Changing the derived prefab to 250 updates both placements. Undoing those two edits restores the original 300 and 200.

The [scene history suite](../tests/scene-history/scene-history.test.cjs) exercises this scenario against PostgreSQL. It uses a temporary 250 override and applies it to the intermediate prefab, so restoring the starting values takes three undo steps in that test. The test writes directly to the runtime API in place of a script host.

## Milestone 2 implementation

Each expanded emitter has its own [ParticleRuntime](../src/Renderer/ParticleSystem/ParticleRuntime.ts). Access the live value from a scene node after resolving the target once.

```ts
const emitter = node.particleRuntime
if (emitter) emitter.emissionRate = 500
```

- [Emissions](../src/Renderer/ParticleSystem/Emissions.ts) initializes the live rate from the resolved descriptor. Both authored edits and silent replacements update that same instance, including inheritance rebuilds, revert, undo and redo. Serialization reads the authored field. The runtime uses plain values and pure codecs. It has no MobX observers or persistence callbacks.
- [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) reads the live number once per emission step. Authored rates keep their fixed schedule. Animation and script writes use the existing variable-rate calculation, accumulating fractional emissions over each interval. Script writes must be finite and nonnegative. Zero stops continuous emission without removing existing particles.
- [Playback](../src/Animation/Playback.ts) restores authored rates across the scene when starting, replaying a finished scene or stopping. Pause and resume preserve live writes. An emission track masks the live rate until release. Writes during sampling remain available when the track releases. Previews of unrelated fields leave a script-controlled rate alone.
- The existing Inspector remains an authoring interface. The isolated write API is available to engine code and tests. A script host, play-mode Inspector routing and replay of script commands during backward seeks remain future work.

## Milestone 3 implementation

[Schema.ts](../src/Properties/Schema.ts) defines shared component metadata and codecs without React or MobX. [Components.ts](../src/Properties/Components.ts) declares Light, Cube, Transform, Animation Player and registers the complete [particle schema](../src/Properties/Particles.ts). A component ID and its nested field names form the persisted identity, for example `ParticleSystem.emissions.rate`. Keep these keys stable when changing Inspector labels. A rename needs a migration.

A project can register a user-defined component with the same API as built-in components.

```ts
import { createPropertyRegistry } from './Properties/Components'
import { defineComponent, field, flag, numeric, vector3, type ValuesOf } from './Properties/Schema'

const registry = createPropertyRegistry()
const rotator = registry.register(defineComponent('Rotator', {
  speed: field(numeric(0), 90, { animatable: true, scriptReadable: true, scriptWritable: true }),
  clockwise: field(flag, true),
  axis: field(vector3, [0, 1, 0]),
}))

const values: ValuesOf<typeof rotator> = rotator.decode({ speed: 0 })
const snapshot = rotator.encode(values)
const patch = rotator.encodeOverrides({ clockwise: false })
const tracks = rotator.entries.filter(entry => entry.animatable)
```

- Definitions, nested groups and discovery entries are frozen. Mutable defaults and snapshots are independent copies. Use `group` for individually overridable nested fields and `record` for a value replaced as a unit.
- `decode` fills missing defaults. `encode` writes complete stored values, excluding transient fields. `decodeOverrides` and `encodeOverrides` operate on explicit sparse patches. They omit undefined fields and empty groups, retain explicit falsy values and reject definition-only fields. The caller chooses override membership. These methods do not compare values with parents.
- Use `ValuesOf` and `OverridesOf` for authored values, and `DescriptorOf` and `OverrideDescriptorOf` for stored data. A custom `codec` supplies a decoder and encoder. Both must validate their input and return independent mutable data. See the [custom duration test](../tests/properties/schema.test.mjs) for a stored number converted to an authored object.
- The schema rejects unknown fields. Only pass the migrated portion of a component to a partial definition. Field codecs check local constraints. Cross-field rules such as matching autoplay aliases, valid state transitions and ordered cone angles still belong to the component editor and server.
- Light uses shared defaults and cone bounds. Animation Player derives its descriptor and override types, defaults and speed validation from the definition. Their existing component writers retain compatibility with saved scenes. The particle serializer uses the rate codec directly and preserves the other modules. The 3.6 migration converts historical negative rates to zero. The editor rejects negative rates on load and edit.
- Discovery and conversion happen on the authoring side. Simulation continues to read the live number directly. No schema lookups, wrappers or observers were added to the frame loop.

Run `npm run test:properties` for compiler checks and standalone codec tests. Run `npm run test:scene-history` for actual component descriptor round trips and scene persistence, and `npm run check:properties` for the browser budgets.

## Milestone 3.1 — Normalize stored particle emission rates

**Deployment order** — Close editor sessions and run `node ace migration:run` in the game-server repository before opening existing projects with this editor. The editor now reads and writes only `emissions.rate`. Run the same migrations after restoring a pre-migration database backup.

The server migration `1732487084676_normalize_particle_emission_rates` moves the old root-level `rate` on ParticleSystem components and sparse prefab overrides into `emissions.rate`. Existing nested keys win, including an explicit zero. Bursts, module enablement, other components and unrelated override fields stay intact. Rows without a root rate are untouched. Malformed emissions values other than objects or null are skipped to avoid overwriting their contents.

The migration is idempotent. Rolling back leaves the nested format in place because the previous editor can read it and the original location cannot be reconstructed reliably. The [scene history suite](scene-history-testing.md) exercises the migration against PostgreSQL, including edits back to the default rate.

## Milestone 3.2 — Normalize particle speed and renderer settings

Close editor sessions and run `node ace migration:run` in game-server before using this editor with existing data or a restored backup. Migration `1732487084677_normalize_particle_descriptors` updates ParticleSystem components and sparse prefab overrides. The editor uses the migrated names directly.

| Legacy field or value | Current field or value | Reason |
| --- | --- | --- |
| `startVelocity` | `startSpeed` | Matches the Inspector, runtime and animation bindings. The entire distribution moves together. An existing `startSpeed` wins. |
| `Streteched Billboard` | `Stretched Billboard` | Corrects the stored spelling. |
| `FlatBillboard` | `Horizontal Billboard` | The original mode used horizontal geometry before the rename in `24ff0bc`. |
| `World,` | `World` | Removes the trailing comma from renderer alignment. |

Rollback restores the old speed key and alignment spelling. Both corrected billboard names work in the preceding editor. Rollback cannot recover a discarded duplicate speed value.

## Milestone 3.3 — Particle module flags

`ParticleSystem.emissions.enabled` defaults to true. A saved false value disables continuous emission and bursts, even with an animated rate. Existing particles finish their lifetimes. Once the last particle expires, a disabled looping emitter no longer keeps playback running. The simulation advances the emitter clock and clears fractional emission while disabled, so enabling the module resumes from the current time without replaying missed births. Setting the rate to zero still allows bursts.

The editor copies the resolved flag into a plain boolean on each emitter's runtime when loading, editing or restoring properties. The simulation reads that flag without traversing prefab inheritance or observing editor state. Existing descriptors require no migration for this change.

Particle scalar type, vector style, color style and color setters preserve the current override state when the caller omits `override`. Passing `override: false` explicitly clears the flag and removes the field from sparse override serialization. A stored property value of `false` can itself be an active override.

## Milestone 3.4 — Burst correctness

The [Inspector](../src/Inspector/ParticleSystem/PSEmissions.tsx) and [simulation](../src/Renderer/ParticleSystem/ParticleSystem.ts) use [shared validators](../src/Renderer/ParticleSystem/Types.ts). Time must be finite and nonnegative, interval finite and positive, cycles a nonnegative safe integer and probability between 0 and 1 inclusive. An invalid edit returns to the last accepted value on blur. Invalid saved rows are skipped independently and remain editable. An omitted interval still defaults to one second.

Time is relative to each emitter period. A burst with time 2 and one cycle fires at two seconds, even when the interval is shorter than the delay. Zero cycles repeats until the end of the period. An event on the period boundary belongs to the next period. Updates include the current tick and exclude the previous tick, so time-zero events fire immediately and repeated updates do not duplicate them.

Probability applies to the whole burst on each cycle. Zero always skips and one always fires without consuming a random draw. Intermediate probabilities use the emitter's seeded random stream during replay. Particle capacity still applies. To prevent stalls, the scheduler stops when successive times become indistinguishable and checks at most 100,000 cycle candidates per row per update. It skips excess events for that update.

## Milestone 3.5 — Particle value correctness

[ParticleSystem.emitOne](../src/Renderer/ParticleSystem/ParticleSystem.ts) samples Lifetime at the normalized birth time within the emitter period. For example, a particle born one second into a two-second period samples the midpoint of the curve. Start delay shifts the period, and looping starts the curve over.

**Random between two curves** opens both curves on one graph through **Curves**. The shaded band shows the possible values at each time. Both use the same output range. The [sampler](../src/Renderer/ParticleSystem/Samplers.ts) evaluates both curves at the same time, interpolates between the results using one random draw and maps that result into the range. Shared axes reuse one sample. With **3D** enabled, X, Y and Z each have a curve pair, range and independent draw. The existing `RandomCurve` descriptor stores both curves, so no migration is required.

## Milestone 3.6 — Descriptor cleanup

Close editor sessions and run `node ace migration:run` in game-server before opening existing projects or restored backups. Migration `1732487084678_normalize_particle_values` runs after the nested rate and renderer migrations. It updates ParticleSystem components and sparse prefab overrides. Absent fields stay absent so instances continue inheriting them.

- `startSize`, `startRotation`, `lifetimeSize.size` and `lifetimeRotation.angularVelocity` use the same [three-axis descriptor](../src/Renderer/ParticleSystem/Types.ts). A legacy scalar becomes a shared vector with its value pair, curves and range copied to each axis. The distribution type stays on the vector. Existing axis data takes precedence. Missing axis mode defaults to shared and missing type defaults to constant.
- Negative numeric `emissions.rate` values become explicit zeroes. Bursts and module settings stay intact. Reverting an instance's zero override restores the inherited rate.
- [Lifetime Size](../src/Renderer/ParticleSystem/LifetimeSize.ts) and [PSValue3D](../src/Renderer/Properties/PSValue3D.ts) now read the same format. The enum member and persisted spelling are both `RandomCurve`.

The migration is idempotent. Rollback keeps the normalized data because previous editors support it and the original scalar form and negative values cannot be reconstructed reliably.

## Milestone 3 findings

The [particle simulation findings](to-dos.md#particle-simulation) are covered by the [milestone 7.0 tests and benchmarks](property-benchmarks.md#particle-migration-baseline).

### Architectural follow-ups

The [migration milestones](#migration-milestones) already cover the remaining structural issues. Milestone 4 introduced a shared editing API. Milestone 5 centralized inheritance and field propagation. Milestones 6–7 expanded typed field coverage and removed observable reads from particle loops. Milestone 8.1 consolidated built-in animation metadata. Milestone 9 consolidated repeated Inspector controls.

## Ownership and data flow

| Owner | Holds | Updates |
| --- | --- | --- |
| Shared component definition | Stable field IDs, types, defaults, validation, serialization rules, animation and script capabilities | Registered once per component type |
| Editor | Authored descriptors, sparse overrides, prefab relationships, edit transactions, history and Inspector state | Explicit authoring commands |
| Runtime instance | Resolved values, mutable simulation state, resource references and dirty flags | Initialization, targeted editor synchronization and live writes |

Keep Inspector controls, labels and formatting in editor metadata keyed by field ID. Shared definitions must be usable without React or MobX. A standalone runtime should be able to load resolved data without importing the Inspector, prefab editor, history or persistence code.

The editor resolves defaults, the prefab definition, intermediate overrides and local overrides in order. It sends affected values to the runtime on load, instantiation or an authored change. Keep dependency information on the editor side so a parent change can skip unaffected fields and overridden descendants. Never walk ancestors during a runtime read.

Separate mutable storage across placements and across the authored/runtime boundary. Share immutable assets and prepared data where practical. Copy mutable arrays at ownership boundaries. Avoid cloning whole components during a frame.

## Editing and persistence

The [scene](../src/Scene/Types/Scene.ts) owns authoring transactions, history and the save queue. [Field adapters](../src/Properties/Editing.ts) identify the component, path, default and live value. Registered fields use their codecs to validate and copy values before preview or persistence.

```ts
const edit = node.scene.beginPropertyEdit(node, lightTarget(lightProps, 'color'))
// On each move
edit?.preview(rgb)
// On release
edit?.commit()
```

Call `edit?.cancel()` on interruption. Each scene supports one active preview. Starting another edit cancels it. Preview updates the display while preserving the original override flag. An invalid value returns false and leaves the last valid preview visible. Reading `scene.pendingSaves` never commits a preview. Cancel restores the captured value. Releasing at the starting value creates no history entry.

A changed gesture queues one save and records one history entry on success. For immediate changes use `setComponentProperty`, or `setComponentProperties` for an atomic preset. Typing groups changes to the same field until blur or 250 ms of inactivity. If a save fails, the scene restores the last confirmed value unless a newer edit is visible. A newer preview stays visible and cancel returns to the confirmed value.

Light controls, spotlight cone handles and particle emission rate and enablement use this API. The scene patches the base descriptor or the local override at the selected placement. Changing an overridden field to its parent's value keeps it pinned. Use the blue label menu to revert it or apply it to a prefab. The scene preserves sibling overrides and distinguishes absent fields from zero, false and explicit null. Other component adapters can migrate incrementally as inheritance and typed field coverage expand.

MobX can refresh the Inspector. Only explicit authoring commands may initiate persistence. Recording a take writes through the animation editor's explicit recording workflow. Sampling a clip never records an edit.

## Milestone 4.1 — Prefab identity and collision handling

**Decision — retain XOR and the current integer format.** No database migration is required. Deploy the editor and game-server changes together. Identity checks run during scene expansion and authoring. Rendering, simulation and live property access do no additional work.

### Address and restructuring

An override or attachment is scoped by the containing scene, the owning modifier and a relative `pathId`. [SceneNode.getPathId](../src/Scene/Types/SceneNode.ts) XORs the target node ID with each inner modifier ID, excluding the owner. The same relative ID under two different owners is valid. [Scene expansion](../src/Scene/Types/Scene.ts) applies the inner layers first. An attached node belongs to the containing scene and skips the instance it attaches to.

When extracting a subtree into a prefab, game-server's `TreeUtils.ts` changes each moved ID from `n` to `n ^ m`, where `m` is the new modifier. An outer reference now resolves to `(n ^ m) ^ m`, which equals `n`. The original override survives conversion, undo, redo and reopening. This cancellation works when the modifier is known. XOR alone cannot recover the ordered path. Continue using ordered IDs for animation bindings.

### Capacity and widening

The server generates node IDs from 1 through 2,147,483,646. XOR over those inputs can produce any 31-bit nonnegative value, including zero. Existing signed IDs must also round-trip. A raw node ID conflict and a derived path conflict are different problems. Distinct stored nodes can still produce the same relative address.

For independent, uniformly distributed addresses, the approximate probability of at least one collision among `n` addresses under one owner is `1 - exp(-n(n-1)/(2 * 2^bits))`. At 1,000 addresses the 31-bit estimate is 0.023%. At 10,000 it is 2.30%. Real paths share inputs, so these figures illustrate capacity rather than predict a project's failure rate. In particular, XOR with one common prefix preserves uniqueness within a set of distinct IDs.

Revisit widening if large expanded prefabs become common or actual projects encounter conflicts. A 63-bit space brings the independent estimate at 10,000 addresses down to about 5.4 in a trillion. Widening alone cannot distinguish reordered inputs or repair existing collisions. A migration would need PostgreSQL bigint columns, lossless decimal strings in JSON, BigInt XOR on both sides, and coordinated updates to references, attachment lists, paths, history and animation bindings. JavaScript number XOR truncates to 32 bits. Widening columns alone would leave the effective capacity unchanged. Preserve legacy signed XOR results and test mixed old and new paths before rollout.

### Conflict behavior and recovery

- The editor checks each modifier occurrence during expansion. A duplicate stops the affected tree from opening and reports the scene, modifier and path. The temporary sets are discarded after expansion.
- The server rejects an ambiguous override, attachment destination or new placement of an already ambiguous prefab with HTTP 409. Existing placements in other scenes are not all rescanned when a source prefab changes. A conflict introduced later can therefore surface when reopening a dependent scene.
- Open the source prefab separately and identify the two relative paths. Preserve the original override and any attached children. Undo the structural edit that introduced the conflict if possible, then reload the dependent scene and verify the intended target. Avoid automatically reassigning stored data when its intended owner is unclear.

## Milestone 4.2 — Explicit overrides

The presence of a local field determines whether it overrides its parent. Changing an inherited field creates an override. Returning an overridden field to the inherited value keeps it local, even if the parent later changes. The blue label stays visible. Revert removes the local field. Apply transfers it to the chosen prefab and removes it from the source placement. Undo and redo restore membership even when the value on screen stays the same.

Submitting an unchanged inherited value leaves it inherited. The existing menu and override granularity stay intact, including whole transform channels, colors and clip lists. A stored zero, false, null or empty list remains an explicit override wherever the field accepts that value.

[Animation Player](../src/Animation/AnimationPlayer.ts) uses [Property.replaceOverride](../src/Renderer/Properties/Property.ts) to compare an edit with the current value. Omitting the argument restores inheritance. A clip list change still removes an invalid local autoplay alias in the same history step. The comparison runs during authoring. Stored descriptors and runtime reads are unchanged.

## Milestone 4.3 — Mixed property persistence

At milestone 4.3, changing an instance's emission rate queued a field edit, while adding a burst sent a snapshot of its particle overrides. That snapshot could contain an optimistic rate that the server subsequently rejected. [Tracked burst edits](../src/Inspector/ParticleSystem/PSEmissions.tsx) now write the whole burst list as one field. During the migration, the editor tracked which paths belonged to field edits and previews and merged queued component snapshots against confirmed storage. [Milestone 10.3.4](#milestone-1034--retire-obsolete-descriptor-paths) removed this temporary merge after the final callers migrated.

The regression tests still cover rejected changes followed by newer edits. A rejected rate cannot become a local override through a subsequent burst edit. A rejected burst list cannot leak into a later enablement change.

## Milestone 5 — Centralized inheritance

The [inheritance resolver](../src/Properties/Inheritance.ts) computes each placement's modifier chain and relative paths. Component constructors supply defaults and read the definition. The resolver applies intermediate prefab fields from the innermost layer outward and the editable placement last. An attachment skips the instance it attaches to. The Inspector comparison uses the same chain with the local layer excluded, so it shows the value Revert will restore.

The resolver tracks the effective value and whether it is local. Missing fields inherit. Explicit zero, false, null and empty lists survive. Each transform channel, color, curve, vector distribution and clip list remains one field. Particle modules merge their independently editable children. The resolver gets group boundaries from the particle schema.

[Scene](../src/Scene/Types/Scene.ts) indexes the active hierarchy by definition object ID. Navigation replaces the index. Placement, conversion, deletion and history update the affected subtrees. Reparenting retains node identity and the resolver reads the current chain on the next command.

Apply, revert and history compare confirmed values and local override flags before and after the command. Local changes target one placement. Parent changes examine placements of that definition and send only changed fields to component adapters. An equally valued local override still has its own membership. Animation Player remembers the latest underlying value when a local field hides a parent change. A speed edit leaves clip assignments and clip previews alone.

The index belongs to the open editor scene. Runtime reads do not consult it. An unrelated edit leaves live particle rates, emission flags and sibling overrides alone. Component addition, removal and recovery from a failed transform save use component reconstruction. Opening another scene resolves its descriptors afresh. There is no database migration or cross-session synchronization.

## Milestone 6.1 — Light runtime

Each expanded Light owns a [LightRuntime](../src/Renderer/LightRuntime.ts). The Inspector and spotlight handles edit [LightProps](../src/Renderer/Properties/LightProps.ts). Authoring commands copy affected fields into live storage, including preview, cancel, rollback and prefab history. Serialization reads authored values. Existing scene descriptors and override labels are unchanged.

Use `node.lightRuntime` for live reads and writes. Scalar setters check inputs before updating plain storage. Assigning RGB or RGBA copies the channels into stable per-placement storage. RGB sets alpha to 1. The first read of `color` creates a fixed-length view that also supports checked writes to individual channels. These writes bypass MobX, history, inheritance resolution and saves. Play and stop restore current authored values. Pause and resume retain live changes. The [drawable](../src/Renderer/Drawables/Light.ts) reuses a temporary animation sample. Untracked fields read live values, and releasing a track reveals the underlying live state.

The renderer reevaluates light types and shadow eligibility each frame. Inspector shadow warnings use the stable runtime identity during animation. Each view [compares the packed lighting data](../src/Renderer/LightBuffer.ts) with its previous upload, including camera-relative positions and shadow slots. A changed buffer gets one upload per frame. Replacing the GPU buffer forces an initial upload. This still costs a packing pass and up to 556 word comparisons per view with the current shader layout.

## Milestone 6.2 — Cube runtime

The [Cube Inspector](../src/Inspector/Cube.tsx) sends Material and Cast Shadows through the same field edits for definitions and prefab instances. Each override has its own blue label with Apply and Revert actions. The stored material ID retains its existing meaning.

| Stored material ID | Meaning |
| --- | --- |
| Absent | Inherit the parent assignment. Use Default lit if no layer supplies a material. |
| Zero | Explicitly select Default lit, even if the parent assigns a material. |
| Positive integer | Reference the material asset. |

Only the Cube material codec opts into zero. No stored data needs conversion. [CubeProps](../src/Renderer/Properties/CubeProps.ts) keeps the authored values and override flags. A field edit or history step synchronizes only the affected settings.

Each placement exposes [live values](../src/Renderer/CubeRuntime.ts) through `node.cubeRuntime`. Both zero and undefined select Default lit at runtime, where the effective ID reads back as undefined. Runtime writes leave the authored scene, overrides and history alone. Play and stop restore the current authored settings. Pause and resume retain live changes.

Changing `castShadows` updates the bound drawable directly. A material switch starts asynchronous binding only when the effective ID changes. [SceneNode](../src/Scene/Types/SceneNode.ts) ignores obsolete completions and attaches the latest shadow flag, visibility and animated material pose when the new drawable arrives. Animation discovers material channels from the live assignment. A compatible replacement supplies new defaults for unkeyed channels. An incompatible shader leaves the track missing until a compatible material returns.

## Milestone 6.3 — Transform runtime

Transform retains the stored fields `translate`, `rotate`, `scale` and `enabled`. Existing scenes need no migration. The Inspector displays degrees and stores radians. Each vector has one prefab override, so applying or reverting Translate affects all three axes. Enabled has its own blue label and menu. Axis edits retain their existing history grouping and a viewport drag commits once on release. Editing a field synchronizes only that field to live state.

Each placement exposes a [live transform](../src/Renderer/TransformRuntime.ts) through `node.transformRuntime`. Read the local XYZ vectors through `position`, `rotation` (radians) and `scale`. Treat these views as read-only. Use `setPosition(x, y, z)`, `translateBy(dx, dy, dz)`, `setRotation(x, y, z)` and `setScale(x, y, z)` to trigger invalidation. Set `enabled` locally and read `active` for effective activation through the hierarchy.

Live writes bypass prefab resolution, saves and undo history. Animation masks only keyed axes. Removing a track exposes the latest live values. Pause and resume preserve live changes. Starting and stopping scene playback restore authored values.

[RenderNode](../src/Renderer/Drawables/SceneNodes/RenderNode.ts) coalesces changes and skips clean branches. Reading `worldMatrix` or `worldInverse` resolves pending ancestor changes and the current animation pose immediately. Treat these cached matrices as read-only and copy them for snapshots. A singular transform returns an undefined inverse and picking skips it until it becomes invertible again. `node.cubeWorldBounds` caches the transformed unit cube bounds by world revision. Imported model geometry needs separate bounds. Particles retain their direct billboard matrix path.

## Milestone 6.4 — Animation Player runtime

Each placement with an Animation Player exposes a [live handle](../src/Animation/PlayerRuntime.ts) through `node.animationPlayerRuntime`. The handle reads frozen clip assignments, the effective autoplay alias and the shared machine definition from detached snapshots. An unavailable alias reads as `null`. Changing these settings remains an authoring operation. Existing descriptors, override granularity and save formats are unchanged.

During a scene session, set `speed` to a positive finite multiplier. Call `play(clipId?)`, `pause()` and `stop()` to control that player. An explicit clip ID must be assigned to the player. An enabled machine takes precedence. Use `getParameter(name)` and `setParameter(name, value)` for machine inputs. Commands require an active scene session. The Inspector's **Play in scene** action can also start a session. The handle has no save or history operations.

[Playback](../src/Animation/Playback.ts) records rate changes at the current scene time, preserving elapsed player time, pause state, machine transitions and existing bindings. Writes at the same instant coalesce. Playback searches earlier commands when seeking and uses the latest command directly during forward play. Editing the past replaces later player commands. Session memory grows with distinct recorded changes until scene stop.

A fresh scene start initializes speed from the authored value. Pause and resume retain live state. Seeking or replaying from the end follows recorded commands and machine inputs. Scene stop drops the session and restores the latest authored speed and parameter defaults. Editing **Speed** in the Inspector still updates the authored property and history. That edit uses the same timing path while playing. Structural changes can rebuild bindings.

## Milestone 6.5 — Built-in component verification

The [scene-history suite](scene-history-testing.md) places two nested prefab instances containing Transform, Light, Cube and Animation Player. It verifies sparse overrides after reopening, Apply to an intermediate prefab, Revert, undo and redo. The same test changes all four live components during a session and checks both placements, the save queue and both history stacks through pause, resume, seek, player stop, scene stop and restart.

This test exposed a light color bug. A clip keyed only on red also held green and blue at their authored values. Scene playback and clip previews now identify which RGB channels are sampled. The renderer reads the remaining channels from the live light even while paused. Releasing the track exposes the entire live color and stopping the scene restores the authored color.

The [WebGPU regression suite](property-benchmarks.md#rendering-regression-suite) checks pixels, lighting uploads, directional shadow casters, material switching and picking. Run it separately from the CPU regression checks so GPU synchronization and pixel reads do not affect their timings.

## Milestone 7.0 — Particle simulation behavior

Use the following behavior when migrating [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts). Existing scenes keep their stored descriptors. Effects relying on the previous sampling, damping, collisions or stationary Box shape may look different.

- Sample a burst count at the scheduled time normalized to its own emitter period, even when one update covers multiple cycles. Round to the nearest integer with positive halves rounded up. Clamp to zero and remaining capacity.
- Speed Modifier multiplies physical velocity at the current normalized age. Gravity and impacts update physical velocity. A zero multiplier can stop movement temporarily without erasing momentum. Constant speed scales no longer compound across frames. Time-varying speed and gravity still use discrete integration. Playback uses the fixed simulation clock.
- Lifetime gravity, speed, angular velocity, color and size each have stable random factors keyed by emitter seed, birth order, field and axis. Shared axes reuse one factor. Curves and gradients continue to evolve with age. Presentation uses no draws from the simulation generator. A backward seek with the same seed and fixed steps reproduces the same values.
- Ground contact uses a sphere with radius equal to half the largest absolute starting size. Move to contact, reflect vertical velocity with bounce, apply damping and advance through the remaining time. An incoming embedded particle starts its rebound at contact. Tangential motion alone does not cause a bounce.
- Box samples the volume of a unit cube centered at the emitter and emits along local +Y. Existing emitter transforms control world placement and orientation.

The [particle baseline](property-benchmarks.md#particle-migration-baseline) measures the corrected implementation before replacing observable properties. Keep the original property benchmarks as a separate check.

## Milestone 7.1 — Particle schemas and runtime architecture

[Particles.ts](../src/Properties/Particles.ts) defines the persisted fields, defaults, group paths and codecs. A sparse edit can target one cone parameter or one module flag. Distributions, three-axis values, gradients and burst lists are replaced as whole fields. The existing editor wrappers still serialize authored data. No database migration is required.

Each placement exposes a typed handle through `node.particleRuntime`. Cache the handle and read `settings` for the current immutable snapshot. A previously returned snapshot keeps its values. Direct rate and enablement writes take effect immediately without rebuilding a descriptor. A subsequent settings read incorporates those writes.

```ts
const emitter = node.particleRuntime
if (emitter) {
  emitter.update({ duration: 8, shape: { cone: { angle: 25 } } })
  emitter.replaceBursts([])
  emitter.setMesh() // Clear the live mesh assignment
}
```

The handle validates an entire patch before applying it and copies caller-owned arrays. The editor observes the resolved authored descriptor and synchronizes changed fields only. An edit to the cone radius preserves a live angle. Play, replay and stop restore the latest authored snapshot. Pause and resume preserve live changes. An animated rate takes precedence in simulation while the track is active, including a sample of zero.

## Milestone 7.2 — Runtime particle samplers

[Samplers.ts](../src/Renderer/ParticleSystem/Samplers.ts) prepares scalar, three-axis and color samplers from each emitter’s immutable settings. Initialization and playback reset prepare the full set. Replacing one distribution rebuilds its sampler. Unrelated edits leave the others intact. Burst counts and their scheduling fields come from the same replacement list, with an omitted interval defaulting to one second.

Births sample lifetime, speed, size, rotation and color at normalized emitter time. Changes to these initial values affect subsequent births. Gravity, speed modifier, angular velocity, color and size over lifetime use normalized particle age and can change for existing particles. An animated lifetime, start speed or gravity sample takes precedence and skips the corresponding random draw.

Sampling reads plain data and writes vectors and colors into caller-owned buffers. Every particle retains its own initial size, rotation and color. Temporary buffers are reused synchronously. Shared axes take one sample, independent axes take three in X, Y, Z order. Random gradients blend all four channels with one factor. Lifetime factors retain the seeded behavior established in 7.0.

Curve sampling retains cubic interpolation and the editor’s endpoint normalization. Beyond the last point the normalized curve value defaults to one before range mapping. Gradient RGB and alpha independently default to white and opaque after their own final keys. The scene-history suite compares the runtime against [samples captured from the former editor samplers](../tests/scene-history/particle-samples.json) for every distribution mode and verifies live replacements, reset and animation precedence.

## Milestone 7.3 — Runtime emitters

[Emitter.ts](../src/Renderer/ParticleSystem/Emitter.ts) prepares timing in milliseconds, loop, capacity, simulation space and a shape sampler from the resolved settings. [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) reads one immutable emitter snapshot per update. Playback completion uses the same live timing. The Inspector continues to edit authored values. Runtime replacements remain local to the placement.

| Live change | Effect on simulation |
| --- | --- |
| Duration or loop | The next update uses the existing start time and elapsed time. Past events are skipped. |
| Start delay | Takes effect at the next initialization, including simulation restart. |
| Maximum particles | Existing particles finish normally. New births resume once the count falls below the limit. A limit of zero suspends births. |
| Simulation space | Convert surviving positions through the previous root transform and the new inverse transform. World-space velocities remain unchanged. Local particles follow subsequent emitter translation. |
| Shape | Only new births use the replacement shape. |
| Bursts | Replacing the schedule changes future events. Each event uses its own prepared count sampler. |
| Rate | Live and animated rates retain fractional emission. An active track masks the live value until release. |

Fixed-rate births are indexed from the emitter start. The scheduler stops at capacity or when indices or timestamps can no longer advance reliably. Continuous emission checks at most 100,000 candidates per update. Each burst row also has a limit of 100,000 birth attempts per update in addition to its cycle limit. Excess events are skipped as the clock advances.

The cone samples a ring using one azimuth draw and a prepared angle. Its direction is computed directly, so small floating-point differences from the old matrix calculation are expected. Sphere and hemisphere use two draws, Box uses three and a disabled shape uses none. Position and direction are written into the new particle’s own buffers.

## Milestone 7.4 — Lifetime and collision modules

[ParticleRuntime](../src/Renderer/ParticleSystem/ParticleRuntime.ts) prepares the lifetime flags, collision flag, bounce and velocity retention from the effective settings. Edits, live replacements and playback resets synchronize this data outside the simulation loop. Changes to module flags reuse the existing distribution samplers and random factors.

- Rotation stops accumulating when disabled. Re-enabling resumes from the current orientation.
- Speed scaling retains the underlying physical velocity through gravity and impacts. Disabling the module restores that velocity on the next simulation step, including after a zero multiplier.
- Color and size use the current particle age on each presentation. Disabling either restores its birth value even when playback is paused.
- Collision changes affect the next simulation step. Each particle caches half the largest absolute starting diameter at birth, even if collisions are disabled then. Later size animation leaves that radius unchanged. Damping retains a fraction of velocity equal to `1 - dampen`.

Tests block editor property access during simulation and presentation. They cover live toggles on existing particles, animated gravity precedence, impact response, playback reset and placement isolation.

## Milestone 7.5 — Particle presentation

[ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) advances simulation synchronously and presents the surviving particles together. Fixed-step playback presents the final pose separately, including when paused. The pass reads live renderer settings from the placement. [ParticleOrientation](../src/Renderer/ParticleSystem/ParticleOrientation.ts) prepares camera or local axes once per pass and reuses its vectors and matrix for each particle.

- Disabling the renderer hides its render root. Particles keep aging and existing nodes retain their drawable attachments. Re-enabling shows all surviving particles. Mesh mode with no selected model also hides the root.
- Billboard modes share geometry. Alignment and billboard orientation changes take effect on the next presentation without reloading assets. A model supplies its first usable drawable. Mesh geometry uses a separate instance batch per emitter.
- [ParticleResources](../src/Renderer/ParticleSystem/ParticleResources.ts) resolves geometry and material together. The first presentation awaits initial setup. Subsequent replacements keep the previous batch visible while loading. A successful replacement reaches existing and new particles together on the next pass. Each particle has its own drawable component and color.
- A stale request cannot replace a newer selection. Completion only publishes resources. The presentation pass attaches components to surviving particles. Removing or restarting an emitter invalidates pending work. Failed loads report an Inspector error and wait for a new selection or explicit retry. Click **Retry**, drop the selected asset again or repeat the live `setMesh` or `setMaterial` assignment to retry.
- Animation binding discovery follows the live material ID. Changing material refreshes the available tracks and their unkeyed channels. Each emitter owns its animated material instance. Runtime assignments leave authored settings, persistence and history alone.

The [WebGPU checks](property-benchmarks.md#rendering-regression-suite) verify instanced billboard and mesh draws across visibility and assignment changes. Scene-history tests also exercise loading races, retry, all billboard modes, paused alignment, material animation and playback reset.

## Milestone 7.6 — Particle integration and verification

Each placement exposes a typed `node.particleRuntime` handle. A script can change emission, update distributions and module settings, replace bursts or select a mesh or material. These writes stay local to the placement and bypass persistence and undo history. Animation masks keyed values until the track releases them. A backward seek replays the seeded simulation with the **current live settings** for the entire interval. Playback does not record a timeline of script calls. A fresh playback session restores the effective authored settings, including nested prefab overrides.

The scene node owns synchronization with authored properties. [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) takes only the runtime, and the prepared samplers now provide the sole implementation of particle sampling. Seeking clears the simulated particles and keeps the loaded batch. Removing a component or subtree also detaches the separate render root, cancels pending presentation and releases the emitter’s references to the batch.

The [integration tests](../tests/scene-history/scene-history.test.cjs) exercise two nested placements through playback, seek, stop, restart, apply, undo, redo and revert. A MobX reaction first detects an authored property read, then records zero dependencies during synchronous simulation, completion checks and warmed presentation with and without animation. This check excludes asynchronous asset loading, binding discovery and editor synchronization. See the [final performance comparison](property-benchmarks.md#milestone-76-final-particle-comparison).

## Milestone 8.0 — Animation and material baselines

The [animation benchmarks](property-benchmarks.md#milestone-80-animation-and-material-baselines) exercise the existing playback implementation before changing property metadata or runtime bindings. Run `npm run check:animation` alongside the property and particle checks during milestone 8. Preserve clip property names, ordered prefab addresses and shader property IDs. Keep the checks for live writes, track release, incompatible materials, history and persistence when changing how destinations are represented.

The CPU measurements separate steady playback from material replacement. They include resolving sampled channels to shader field names. GPU buffer updates, drawing and particle simulation are outside these timings. Continue to run the rendering and scene-history suites for integration coverage.

## Milestone 8.1 — Shared animation metadata

The [animation definitions](../src/Properties/Animation.ts) describe each built-in track once. Fifteen fields in the [component](../src/Properties/Components.ts) and [particle](../src/Properties/Particles.ts) schemas expose the same frozen definitions through their `animation` metadata. The [clip registry](../src/Animation/Clip.ts) indexes those definitions by stable clip ID at module initialization and includes four additional pose controls. The module can load in headless clip tools without starting the renderer.

- `cubeEnabled`, `lightEnabled`, `intensity` and `particleEnabled` exist only in an animation pose. They do not add fields to saved scenes.
- `ParticleSystem.emissions.rate` retains the clip ID `emissionRate`. Its component default is 2 and its clip fallback is 0. Animation limits, channel counts and interpolation rules remain independent of Inspector defaults and codec bounds.
- Binding discovery reads authored values only for available tracks. Point and spot controls follow the light type. Only constant start speed, lifetime and gravity distributions expose scalar tracks. Reading them consumes no random samples.
- Dynamic material keys retain the shader ID, property ID, slot and type. Clip editing shares [material channel labels](../src/Animation/Material.ts) with shader discovery. See 8.4 for uniform destinations.

When adding a built-in track, update the matching field and the game server’s clip validator. The [scene-history tests](../tests/scene-history/scene-history.test.cjs) verify one-to-one schema coverage, round-trip every built-in track and exercise server rejection of unsupported channels, out-of-range keys and continuous toggle interpolation. Existing clips require no migration.

## Milestone 8.2 — Compiled track bindings

[Playback](../src/Animation/Playback.ts) resolves the expanded scene and reachable clips during binding. Each [destination](../src/Animation/TrackBindings.ts) groups the tracks for one node by property, player and channel. It retains the property constraints, channel indices, mask bits and references to the immutable curves. A channel gets a lookup table for additional clips only when another clip contributes to that same player and channel.

- The frame loop samples keyed channels and uses a per-property bit mask to detect multiple writers. It applies the same constraints before and after blending. A repeated nested clip can also conflict with itself. Other channels continue to animate.
- Position, rotation, scale and light color refer to stable live vectors. Script writes remain visible on unkeyed channels and when tracks release. Milestone 8.3 extends this behavior to live scalar properties.
- Pinned preview compiles its clip sequence when the document or a nested clip changes. Sampled values, unkeyed authored values and staged edits remain separate. Preview uses the same numeric channel indices and curve references as playback.
- Material track sampling uses resolved channel metadata. Milestones 8.4–8.5 cover shader uniform destinations and resource invalidation. Playback still allocates intermediate samples and pose objects. See the [8.2 measurements](property-benchmarks.md#milestone-82-compiled-track-bindings).

The scene-history suite checks that frames, player commands and backward seeks reuse the bindings. It counts curve samples and mix calls, blocks descriptor reads and checks that no property metadata, scene addresses or authored values are resolved again. The [preview tests](../tests/animation-bindings.test.mjs) cover sparse alpha, clip revision replacement and overlapping nested clips.

## Milestone 8.3 — Live writes and animation precedence

Animation controls the rendered or simulated result of a keyed channel. The runtime handle retains the latest live write, which scripts can read immediately. A new scene session starts with effective authored values, including prefab overrides.

| Situation | Result during scene playback |
| --- | --- |
| One side of a crossfade keys a channel | Blend against the current live value on the missing side. Two keyed values blend directly. |
| Activation track | Switch at the midpoint. Release the mask if the winning state has no key. |
| Multiple players or overlapping nested clips write the same channel | Report a conflict and release that channel to live control. Other channels continue playing. |
| Pause or seek | Preserve live writes. Reevaluate blends against current values when sampling, including on a paused frame. |
| Stop one player | Remove that player's contribution. Remaining players and live values continue to apply. |
| Stop scene playback | Release animation and restore the latest effective authored settings. |
| Pin an editor preview | Use authored fallbacks, samples and staged edits for preview. Unpinning restores the suspended scene pose immediately. |

[Compiled bindings](../src/Animation/TrackBindings.ts) retain the runtime owner of each scalar reader. These cover object activation, spot angles and range, point attenuation, particle emission rate, lifetime, start speed and gravity. Sampling reads plain runtime fields without resolving inheritance or materializing particle settings. Animation-only controls keep their neutral defaults. Shader parameter channels use the live arrays described below.

For example, fading a keyed emission rate of 0 halfway toward a live rate of 8 gives 4. A live write of 12 at the same time changes the next sample to 6. Stopping the player reveals 12. Neither write changes history or persistence.

If a live write replaces a constant particle field with a random range or curve, there is no single value to blend toward. A single contributing key holds its full value until release. Two keys blend directly. The [mixer](../src/Animation/Machine.ts) never samples a distribution. Simulation resumes the live distribution when animation releases it, with lifetime and start speed applying to subsequent births.

## Milestone 8.4 — Compiled material bindings and live parameters

Resolve a handle once after the material loads. The cube and emitter APIs accept a stable shader property ID or the current display name. IDs take priority. Missing, unloaded and nonnumeric parameters return `undefined`. Look up the handle again after changing the material assignment.

```ts
const tint = node.cubeRuntime?.material.parameter('Tint');
if (tint?.type === 'color') {
  tint.value = [1, 0.5, 0, 1];
  // Later, release this override and follow the latest material default.
  tint.reset();
}
const gain = node.particleRuntime?.material.parameter('Gain');
if (gain?.type === 'float') gain.value = 2;
```

- [Live parameters](../src/Renderer/Materials/MaterialRuntime.ts) belong to a single placement and renderer slot. Reads return live values even under animation. Writes accept finite float32-range numbers and arrays of the declared length. Vectors are copied on write and exposed as immutable snapshots. Repeated reads reuse the snapshot. No write changes the asset, undo history or database.
- Track binding captures stable channels for mixing. Animation masks individual channels and release reveals the latest write. Pinned preview uses authored fallbacks and staged edits. Stopping the scene resets live values. Replacing a material or removing an exposed field invalidates its old handles. Check `valid` before reuse. Accessing an invalid value throws.
- The [renderer](../src/Renderer/Materials/Material.ts) compiles connected fragment fields at material creation by renderer slot, shader identity, property identity and type. A placement retains its uniform values and lazily acquires a buffer and bind group. Particles in one emitter share that buffer. Vertex uniforms belong to geometry.
- A live change, default edit or pose submission triggers a comparison of effective channels on the next material use. Changed channels dirty the buffer. A single upload flushes all pending changes. Repeated draws and fully masked writes skip uploads. With no active overrides the renderer uses the shared material. See the [measurements](property-benchmarks.md#milestone-84-material-bindings).

## Milestone 8.5 — Binding invalidation

[Playback](../src/Animation/Playback.ts) uses one MobX reaction per playback or preview session. It caches player sequences, address maps and destination bindings separately. Live field writes and ordinary frame evaluation use the compiled results. Structural edits in a single MobX action trigger one reconciliation.

| Change | Result |
| --- | --- |
| Rename an object | Playback resolves IDs and prefab paths without reading display names. |
| Move a node or change a prefab boundary | Refresh affected address maps and regroup tracks. Retain a destination when its ordered inputs are unchanged. Missing addresses release their pose and can bind again. |
| Edit a clip, nested sequence or player configuration | Recompile dependent player plans. Preserve timed commands and machine inputs when the machine and initial clip remain compatible. |
| Add or remove a component | Publish membership and renderer ownership together. A missing destination remains observable for recovery. |
| Replace a material or change an exposed field | Rebind affected destinations without rebuilding sequences or walking the scene. A destination with only material tracks can refresh without replaying particle simulation. |
| Delete a placement or replace the scene tree | Release handles, callbacks and poses. Ignore obsolete cube and particle requests. Reparenting preserves the placement. |
| Refresh a shader during compilation | Discard stale results and errors. Waiting drawables share the latest build for that material variant. |

After an edit, playback reconciles the destination list and reapplies an already displayed pose at the current time, including while paused. The evaluation pass still visits all active destinations. Milestone 8.6 reuses valid results within that pass. See the [binding measurements](property-benchmarks.md#milestone-85-binding-invalidation).

## Milestone 8.6 — Evaluation performance

[Playback](../src/Animation/Playback.ts) retains one sample lookup per player and a list of active destinations. A simple clip updates its existing time entry. Nested sequences and machine blends still build their active parts when time changes. Playback commands, speed edits and machine parameter changes invalidate the affected player's sample, including at the same playhead time.

Each [destination](../src/Animation/TrackBindings.ts) owns its numeric rows. A stable set of channel masks reuses the pose object. When a mask changes, playback submits a replacement so that the renderer can detect released channels. Treat a pose as a live view. Copy the numeric values if a consumer needs a historical snapshot.

- Repeated evaluations at the same time can reuse uncontested, unblended keys. This includes the final display pass after a matching fixed simulation tick.
- Unkeyed axes continue to read live values. Blends and conflicts are evaluated again because their result can depend on a live write. Inspector updates and material submission follow changed values even when the clock is paused.
- Ending a track restores live channels. Stopping playback releases the destination list and sample storage. Runtime property writes require no new listeners or persistence operations.

See the [allocation profiles and timing measurements](property-benchmarks.md#milestone-86-evaluation-performance).

## Milestone 8.7 — Integration verification

The [scene history suite](../tests/scene-history/scene-history.test.cjs) loads a saved clip and a legacy material into two nested prefab placements. The clip keys position X, light red and material alpha. Live writes to one placement remain isolated during playback, seeking, player stop and scene restart. The test checks the saved clip revision and descriptor, stored material values, reopened overrides, save count and undo/redo history. The headless fixture supplies the shader definition. The [WebGPU suite](../tests/rendering/builtins.mjs) checks the compiled shader separately.

A fixed simulation step can update a reused channel row before the display pass sees it. Playback now remembers that change until the final pass. A regression test observes the Inspector's read-only values through 31 particle simulation ticks at a paused playhead. It checks that the final pose reaches the Inspector once and a repeated frame causes no additional update.

The rendering suite checks two cubes using one material and separate uniform buffers. Removing one cube preserves the other's live handle and buffer. Pinning a preview masks live edits. Unpinning restores scene animation and releasing the track reveals the latest live value. See the [8.0 comparison and remaining performance risks](property-benchmarks.md#milestone-87-integration-verification).

## Runtime access and invalidation

Use plain fields for simple values. Use small setters or explicit methods when a write must invalidate derived state. Compare inexpensive values before marking work dirty. Coalesce repeated writes until the next consumer needs the result.

| Value | Runtime behavior |
| --- | --- |
| Transform | Invalidate dependent matrices. Ensure a subsequent world-space query sees the update. |
| Light color or shader parameter | Mark affected uniform data dirty and batch uploads. |
| Particle settings | Read emitter-wide constants once per update where practical. Preserve per-particle randomness and lifetime sampling. |
| Mesh or material | Resolve references when assignments change and refresh bindings affected by resource replacement. |
| Animation track | Bind the destination once and reuse it until the target or layout changes. |

A mutable vector needs an explicit write contract. For example, a script calling `transform.setPosition(x, y, z)` can invalidate the matrix once. Only expose writes such as `position.x = x` if they also invalidate correctly. Avoid allocating a fresh vector on every read.

Keep observable tracking, string path resolution, structural comparison, descriptor conversion and per-property listeners out of frame loops. Prepare curves and gradients ahead of time where profiling justifies it. Check approximation error and memory before adopting lookup tables.

## Preview, play and scripting

| Operation | Live effect | Authored effect |
| --- | --- | --- |
| Edit-mode Inspector commit | Synchronize affected values | Save and record an undoable change |
| Animation preview or scrub | Sample temporary values | None. Unpinning restores the suspended scene pose or the authored pose outside play. |
| Enter play | Initialize isolated state from effective authored values | None |
| Script, animation, simulation or play-mode Inspector write | Change only the live instance | None |
| Exit play | Discard live changes and restore the current authored scene | None |

Keep the existing [animation preview behavior](animation-system.md). During play, a script must be able to read its own writes immediately. A future **Apply Runtime Changes** action could copy selected values through an explicit editor transaction. Automatic copying on exit would violate isolation.

**Proposed frame order** — input → script update → animation → script late update → simulation → flush dirty rendering state → render. A keyed channel masks live writes until release. The runtime handle always reads the underlying live value. Avoid retaining a stack of writers on every field.

**Language choice remains open.** TypeScript is the leading candidate for typed component access, autocomplete and compilation to browser JavaScript. Keep the API usable from other languages that compile to JavaScript. A future script might read and change the same emitter like this.

```ts
const rate = emitter.emissionRate
emitter.emissionRate = rate * 2
```

Expose runtime handles with explicit read and write capabilities. Keep editor and database objects outside that API. Allow script-defined fields to register stable IDs, types, defaults and optional Inspector ranges so they can participate in serialization, inheritance, animation and history. Generate declarations and discovery data from definitions where useful.

Before selecting a host, evaluate project trust, access to browser resources, runaway code, exception recovery, debugging, hot reload and the cost of crossing an isolation boundary. JavaScript compilation alone provides no isolation. Prototype representative reads and writes in the candidate host before committing to the interface.

## Milestone 9.0 — Mounted Inspector baseline

Run `npm run test:inspector` with Chrome installed. Set `CHROME_BIN` to override the browser executable. The [browser fixture](../tests/inspector/baseline.jsx) mounts the production Inspector under Animation Dock with the compiled styles, scene model, playback and clip document. It uses a temporary Chrome profile, skips application startup and substitutes [in-memory HTTP responses](../tests/inspector/fixture.mjs). No project or server is required.

| Interaction | Behavior to preserve through migration |
| --- | --- |
| Type two values in Light → Linear and press Enter | One field save and one undo step. Redo restores the final value. |
| Switch from Point to Directional and toggle Cast Shadows | Attenuation disappears. Undo the checkbox and type separately. Point retains its own shadow flag. |
| Edit one of two nested Lamp placements | Focused edits preview locally. Escape restores the inherited value without saving. The first changed preview turns the label blue. Enter commits one override. |
| Click the blue label | Revert restores inheritance. Undo restores the override. Apply updates the other placement. Undo and redo restore both the flag and sibling value. Reload confirms propagation. |
| Seek paused scene playback, pin clip preview, advance a frame and unpin | The Inspector follows playback read-only. Pinned fields edit the clip. Unpin restores the paused pose. Stop restores authored values. |
| Record Translate X, discard, record again and finish, then edit a keyed frame | Discard leaves the clip and history untouched. The finished take and keyed edit each write only the clip. Scene history stays empty. |

The complete sequence produced 13 scene writes including history replay and two clip writes. Run the [scene history suite](scene-history-testing.md) for server persistence and the [rendering suite](property-benchmarks.md#rendering-regression-suite) for WebGPU output. This baseline exercises DOM events and computed label color. It does not compare viewport pixels or measure frame time.

## Milestone 9.1 — Inspector metadata and field editing

Declare [Inspector metadata](../src/Inspector/Fields/Metadata.ts) once outside React components. The component and leaf path identify the schema entry. Its codec supplies validation, numeric limits and enum choices. Defaults, animation metadata and override eligibility also come from that entry. The presentation can specify labels, tooltips, units, conversion, precision, step, control choice and visibility or enablement conditions. Presentation conversion belongs at the control boundary. All edit methods take authored values.

[Light fields](../src/Inspector/Fields/LightFields.ts) provide the reference declarations. The Light Inspector uses these declarations as of 9.2. A custom editor can supply a field adapter with `get`, `replace` and optional override membership and validation. A list, color or curve remains one field. Only schema groups expose nested paths.

```ts
const rate = inspectorField(ComponentType.ParticleSystem, 'emissions.rate',
  { label: 'Rate over time', unit: 'particles/s' },
  owner => ({ field: owner.emissions.rate }))

// Inside a mounted observer
const binding = useInspectorField(sceneNode, rate, particleSystemProps)
```

Use [useInspectorField](../src/Inspector/Fields/Binding.ts) in an observer and read its getters during render. The binding creates no reactions. The hook cancels previews and finishes its own grouped writes on selection change or unmount. Outside React, call `bindInspectorField` and dispose the binding when done.

| Interaction | Binding behavior |
| --- | --- |
| Display | Read `value`, `visible`, `readOnly`, `isBase` and `override`. Explicit membership is independent of value equality. |
| Toggle or choose | Call `set(value)` for one discrete edit. |
| Group committed changes | Call `set(value, 'typing')` or `set(value, 'gesture')` and `finish()`. Typing retains the scene debounce. Finishing one control cannot flush another control's draft. |
| Preview a cancellable edit | Call `begin()`, then `preview(value)` and finally `commit()` or `cancel()`. A rejected preview returns false. |
| Preview an in-place mutation | Call `begin()` before the first silent mutation. Call `previewApplied()` immediately after each change, then `commit()` or `cancel()`. |
| Open an override menu | Use `actions()` for the scene's Apply and Revert targets. The binding checks editability and override membership again on invocation. |

The API edits authored component fields. Preserve the animation routing and transform axis commands when migrating those controls. No editor metadata is imported by simulation, rendering or playback. The scene tracks field identity on authoring drafts only.

Run `npm run test:inspector` for [type checks](../tests/inspector/types.ts), the mounted baseline and [binding tests](../tests/inspector/bindings.jsx). The tests cover adapter and path types, conditional fields, codec and cross-field validation, grouped history, nested overrides, cleanup and observer lifetime.

## Milestone 9.2 — Shared controls and Light Inspector

The [Light Inspector](../src/Inspector/Light.tsx) arranges [shared field controls](../src/Inspector/Fields/Controls.tsx) in the existing layout. Each control receives the scene node, component owner and field declaration. The binding supplies visibility, editability, effective values and guarded override actions. [Property](../src/Inspector/Property.tsx) keeps the blue label menu and accepts binding actions alongside the existing scene lookup for unmigrated controls.

- Number fields group definition edits while typing. On prefab placements, focus starts a local preview, Escape cancels and blur or Enter commits. The displayed inner spot angle stays bounded by the outer angle. The existing adapter validates both angles.
- Checkboxes and schema-derived enum choices submit discrete edits. Each light type retains its own shadow flag. Shadow slot warnings stay in the Light layout.
- Color fields reuse the color picker. Pointer input previews one gesture, cancellation restores the previous color and release commits one edit. Numeric entry uses typing groups. The popup routes undo and redo to scene history.
- Attenuation presets submit Constant, Linear and Quadratic together through `setComponentProperties`. One history step restores all three fields and their prior override membership.

Run `npm run test:inspector` to check the original 9.0 sequence and the additional [mounted Light interactions](../tests/inspector/baseline.jsx). The Light checks exercise the preset menu, history locks, shadow warnings, spot validation, color drag cancellation and popup history shortcuts. The [scene history suite](scene-history-testing.md) exercises shared control callbacks with real prefab persistence. No changes to stored descriptors or per-frame evaluation are required.

## Milestone 9.3 — Cube, activation and Animation Player

The [component field declarations](../src/Inspector/Fields/ComponentFields.ts) share the existing property schemas. The [choice control](../src/Inspector/Fields/Controls.tsx) displays options supplied by the editor and sends the selected typed value to the binding. Project materials and assigned clip aliases can change while the Inspector is open.

- [Cube](../src/Inspector/Cube.tsx) keeps material errors visible and uses a shared checkbox for shadows. Selecting Default lit clears a definition's material ID. On a placement it stores zero to override an inherited material. Revert restores inheritance.
- The [object header](../src/Inspector/Header.tsx) edits the local Transform enabled flag through a node-aware adapter so the live hierarchy updates immediately. A disabled ancestor leaves that local flag intact. During preview, edits and keys go to the clip. Scene playback shows the sampled value read-only.
- [Animation Player settings](../src/AnimationEditor/PlayerSettings.tsx) use the shared bindings for Speed, Autoplay and the definition-only state machine. Speed keeps its positive-number validation and commits on blur or Enter. Escape restores the previous value. Autoplay displays the effective alias and stores explicit Off as null. Live machine parameters still go directly to playback.
- [Clip assignment](../src/AnimationEditor/AnimationDock.tsx) keeps preview selection separate from saved assignments. Removing a definition's autoplay clip updates Clips and Autoplay in one batch. On placements, the same field batch removes an invalid local alias alongside the clip list.

Run `npm run test:inspector` for the [mounted component checks](../tests/inspector/components.jsx). They use in-memory persistence and substitute mesh and material loading. The [scene history suite](scene-history-testing.md) exercises the control callbacks with PostgreSQL, including nested player overrides. Run `npm run test:rendering` separately for WebGPU output.

## Milestone 9.4 — Transform controls

The [Transform Inspector](../src/Inspector/Transform.tsx) renders one [Vector3Field](../src/Inspector/Fields/Vector3Field.tsx) for each of Translate, Rotate and Scale. The [field declarations](../src/Inspector/Fields/TransformFields.ts) supply the labels, units, display conversion and axis editing commands. A vector has one override label. Apply and Revert operate on all three axes of that channel and preserve other local overrides.

| Editing context | Behavior |
| --- | --- |
| Authored scene or prefab | Read the effective vector and pass only the edited axis to `Scene.setTransformAxis`. Rotation displays degrees and stores radians. Scale accepts zero and negative values. |
| Pinned clip or recording | Use Animation Dock's display values, gesture callbacks and key button. The dock owns rotation conversion. Preview values display up to three decimal places. |
| Scene playback | Follow the sampled pose read-only, including paused seeks. Stop restores the authored values. |

Changing selection or switching editing modes ends the original gesture and resets the focused input, including between nested placements with the same source ID. `Scene.finishTransformAxis` checks the node, channel and axis before flushing. A late blur cannot commit another axis or a viewport drag. The existing 250 ms typing delay, transform history, failed-save recovery and runtime matrix invalidation remain in place.

Run `npm run test:inspector` for [axis editing and nested overrides](../tests/inspector/transform.mjs) and [recording and key insertion](../tests/inspector/baseline.jsx). The 9.4 sequence adds a rotation key to the original 9.0 recording checks. Run `npm run test:scene-history` to check persistence and viewport gestures with PostgreSQL.

## Milestone 9.5.0 — Particle Inspector baseline

The [mounted particle checks](../tests/inspector/particles.jsx) exercise the existing [Inspector](../src/Inspector/ParticleSystem/ParticleSystem.tsx) before migrating its controls. Run `npm run test:inspector` in Chrome. The fixture persists nested fields in memory, replaces descriptors and arrays atomically and reloads a fresh scene. Run `npm run test:scene-history` for [database persistence, simulation and history replay](scene-history-testing.md).

### Editing inventory at 9.5.0

Definitions use `Scene.setComponentProperty`. Numeric typing groups edits until the edit ends or the typing delay expires. Toggles, choices and list operations are discrete. On placements, module enablement and emission rate already use this same API. Most other controls mutate the property directly and rely on `SceneObject.saveComponent` to save the component's sparse overrides. Those saves have override history, but typing groups and history locks differ between paths.

| Controls | Unit of persistence and override | Mounted checks |
| --- | --- | --- |
| Duration, Start Delay, Loop, Max Particles, Space | One field each. Max Particles maps to `maxPoints`. | Duration grouping, default restoration, redo, Loop off and a placement edit |
| [Module headers](../src/Inspector/ParticleSystem/PSModule.tsx) and Rate over time | Each module owns its `enabled` flag. `emissions.rate` is independent and updates the live emitter. | Disable Velocity over lifetime without losing speed. Revert and apply rate on one nested placement, undo and check its sibling. |
| Collision and [Shape](../src/Inspector/Fields/ParticleFields.ts) | Bounce, Dampen, shape type and each shape parameter are separate fields. Hidden parameters survive type changes. | Bounce, cone angle, switch to sphere, radius and reload |
| [Scalar values](../src/Inspector/ParticleSystem/PSValueInput.tsx) — Lifetime, Start Speed, Gravity Modifier, Speed Modifier | One descriptor per field includes mode, both bounds, curves and range. | Edit the second random bound, switch to Curve, undo, reload and check placement isolation |
| [3D values](../src/Inspector/ParticleSystem/PSValue3DInput.tsx) — Start Size, Start Rotation, Size, Angular Velocity | One descriptor includes the mode, separate axes flag and all three axis values. | Edit Start Size Y, return to shared axes, undo and reload |
| [Colors](../src/Inspector/ParticleSystem/PSColorInput.tsx) — Start Color and Color over lifetime | One descriptor includes mode, both colors and both gradients. | Switch to two gradients, undo, redo and reload |
| [Bursts](../src/Inspector/ParticleSystem/PSEmissions.tsx) | The entire `emissions.bursts` list includes each row's count distribution, time, cycles, interval and probability. Selection uses transient row keys. | Add, reject invalid probability, edit cycles and count, delete the selected row, undo and reload |
| [Renderer](../src/Inspector/ParticleSystem/PSRenderer.tsx) | Mode, alignment, mesh ID and material ID are independent. Reassigning a failed asset can retry its load. | Switch to Mesh, check the unassigned state, edit alignment and reload |

### Follow-up checks during migration

- The mounted tests cover scalar and 3D curves, colors, gradient keys, HDR, alpha and burst lists. The [renderer checks](#milestone-957--particle-renderer) cover asset selection, drops and recovery. See [particle integration verification](#milestone-958--particle-integration-verification) for animation and runtime checks.

## Milestone 9.5.1 — Particle field bindings

[Particle field declarations](../src/Inspector/Fields/ParticleFields.ts) bind scalar and 3D distributions, colors and burst lists to their schema paths. Each field edits a complete descriptor. A curve belongs to its distribution, a gradient belongs to its color and a burst count belongs to the list. Read `binding.value` for a detached descriptor. Use `set` for discrete or grouped changes and `preview(value)` when the binding should install the proposed value.

For an editor that changes a live object in place, use the [applied preview API](../src/Inspector/Fields/Binding.ts).

1. Call `begin()` before changing anything. Stop if it returns false. The scene captures the value and override membership at this point.
2. Make each mutation with legacy autosave suppressed. Preserve the current override flag. Immediately call `previewApplied()` to validate and capture the live descriptor. On rejection, read the field again because restoring the last accepted value can replace nested editor objects.
3. Call `commit()` once at gesture end or `cancel()` on cancellation. A changed gesture produces one history step. Promoting an inherited preview to a local override preserves the active curve or gradient. A failed save restores the confirmed state and leaves a newer preview visible.

The editor must supply the begin and preview events when migrating a control that currently only reports completion. The original value cannot be recovered from a callback that first runs after mutation. The specialized editors migrate in milestones 9.5.3–9.5.6. These bindings add no per-frame work.

Run `npm run test:inspector` for [type checks](../tests/inspector/types.ts), [descriptor binding tests](../tests/inspector/particle-bindings.mjs) and the mounted baseline. The binding tests inject failed placement saves and check cancellation, replay, nested ownership, snapshot isolation and reload.

## Milestone 9.5.2 — Common particle controls

The [particle Inspector](../src/Inspector/ParticleSystem/ParticleSystem.tsx) uses [shared fields](../src/Inspector/Fields/ParticleFields.ts) for Duration, Start Delay, Loop, Max Particles, Space, all eight module toggles, Rate over time, Bounce, Dampen, shape type and each shape parameter. The schema supplies defaults, validation and enum choices. Animation preview and playback continue through the existing [component routing](../src/Inspector/Component.tsx).

- Numeric edits on definitions group while typing. On placements, focus starts a local preview. Enter or blur commits one edit. Escape restores the previous value, including the live emission rate. Changing the binding clears unfinished numeric input even when two placements share a node ID.
- Use the [module header](../src/Inspector/ParticleSystem/PSModule.tsx) chevron to expand or collapse settings independently of the enable checkbox. Click a blue label to apply or revert just the module flag.
- Cone angle, cone radius, sphere radius and hemisphere radius each have their own override menu. Switching shapes hides the other parameters and preserves their values and overrides.

Run `npm run test:inspector` for [mounted checks](../tests/inspector/particles.jsx) covering grouped edits, validation, history locks, cancellation, nested Apply and Revert, hidden shape settings and reload. Run `npm run test:scene-history` for persistence and history replay against PostgreSQL.

## Milestone 9.5.2.1 — Immediate prefab override feedback

On a prefab placement, the [property label](../src/Inspector/Property.tsx) turns blue as soon as a valid preview differs from the inherited value. Returning to that value or cancelling restores the original appearance. An existing override stays blue and underlined even if its value matches the parent. The underline identifies a label with override actions.

The [shared binding](../src/Inspector/Fields/Binding.ts) exposes pending feedback separately from override membership. The scene compares accepted previews against the edit snapshot and keeps feedback visible through a pending save. Animation Player Speed checks its local draft against the speed codec so typing leaves playback unchanged until commit. Label feedback creates no save, history step or runtime subscription.

Run `npm run test:inspector` to check focused inputs, invalid values, cancellation, placement isolation, in-place curve edits and failed saves. As specialized particle controls migrate, use the shared binding for their labels.

## Milestone 9.5.2.2 — Undo while editing

The [scene toolbar](../src/Scene/SceneToolbar.tsx) enables Undo for a changed property preview and names the field. Returning to the starting value, cancelling or entering invalid text in a shared prefab number field restores the previous history availability. A pending change temporarily disables Redo. Native text undo shortcuts still belong to the focused input.

- The [scene](../src/Scene/Types/Scene.ts) compares the accepted draft with the original snapshot, including for existing overrides. Undo commits the current edit once and replays it through normal scene history. If blur already committed it, the toolbar uses the queued save. Redo restores the edited value and its override membership.
- [Player Speed](../src/AnimationEditor/PlayerSettings.tsx) uses `field.stage(value)` to validate the draft and update the toolbar and label while playback keeps its previous speed. Enter or blur commits. Escape discards the draft. Existing grouped definition edits retain their typing delay.

Run `npm run test:inspector` for the [mounted toolbar checks](../tests/inspector/focused-undo.jsx) and [direct history commands](../tests/inspector/bindings.jsx). The toolbar checks begin with empty history and repeat with a prior override, including blur before click and cancellation with a pending Redo.

## Milestone 9.5.3 — Scalar distributions and curves

[Lifetime, Start Speed, Gravity Modifier and Speed Modifier](../src/Inspector/Fields/ParticleFields.ts) each bind one complete distribution. Switching modes preserves inactive bounds, curves and range. On definitions and placements, a [numeric edit](../src/Inspector/ParticleSystem/PSValueInput.tsx) previews immediately and commits once on Enter or blur. Escape or invalid input cancels the preview.

In **Random between two curves**, open **Curves** and drag a key or tangent on either line. If handles overlap, click **Curve 1** or **Curve 2** in the legend to bring its handles forward. Both lines stay visible. The [graph](../src/Color/CurveGraph.tsx) draws the sampled values using linear time within each segment and the Bézier control heights. The handles retain their authored horizontal positions. Sampling and storage are unchanged.

Each scalar drag captures the descriptor before the first change and commits once on release. Escape, pointer cancellation, lost capture or changing selection during a drag restores the previous state. Burst counts use the same graph with the entire burst list as their history target.

Run `npm run test:inspector` for [mode, range and history checks](../tests/inspector/particles.jsx) and [mounted curve gestures](../tests/inspector/curves.mjs), including overlapping handles, prefab feedback, cancellation, undo, redo, reload and revert.

## Milestone 9.5.4 — 3D distributions

[Start Size, Start Rotation, Size over lifetime and Angular Velocity](../src/Inspector/ParticleSystem/PSValue3DInput.tsx) each use one binding for the mode, the **3D** checkbox and all three axes. Apply and Revert act on the entire distribution. Module enablement remains independent.

With **3D** off, the shared control edits X and preserves the hidden Y and Z values. Turn **3D** on to edit each axis independently. Each axis uses the [scalar controls](../src/Inspector/ParticleSystem/PSValueInput.tsx) for constants, random bounds, curves and ranges. In **Random between two curves**, each axis opens its own pair in one graph. Numeric edits commit on Enter or blur. Each drag commits once on release. Escape cancels the active edit.

Run `npm run test:inspector` for [axis switching, numeric previews and reload](../tests/inspector/particles.jsx) and [nested prefab curve edits](../tests/inspector/curves.mjs). The latter checks cancellation, Undo and Redo, hidden axis data, sibling isolation and whole-distribution Apply and Revert.

## Milestone 9.5.5 — Colors and gradients

[Start Color and Color over lifetime](../src/Inspector/ParticleSystem/PSColorInput.tsx) each bind one distribution. Switching modes preserves both colors and both gradients. Apply and Revert affect the entire distribution. The module's enabled flag is independent.

In **Random between two gradients**, click the stacked swatch to open both gradients in [one popup](../src/Color/GradientEditorPopup.tsx). Click above a strip to add an alpha key or below it to add a color key. Select a key to edit its position, alpha (0–255) or HDR color. The endpoint keys have fixed positions. Drag interior keys past one another to reorder them, or use **Delete key**, Delete or Backspace to remove the selection.

A slider or key drag previews immediately and commits once on release. Escape, pointer cancellation, lost capture or changing selection during a drag restores the previous value. Numeric edits commit on Enter or blur and cancel on Escape. The editor stores three linear RGB channels per gradient color key and separate normalized alpha keys. The [sampler](../src/Renderer/ParticleSystem/Samplers.ts) already supports values above one.

Run `npm run test:inspector` for [definition and history lock checks](../tests/inspector/particles.jsx) and [mounted color and gradient gestures](../tests/inspector/gradients.mjs), including nested overrides, cancellation, key ordering, Apply and Revert, Undo and Redo, and HDR and alpha sampling after reload.

## Milestone 9.5.6 — Bursts

The [Emissions editor](../src/Inspector/ParticleSystem/PSEmissions.tsx) binds the ordered `emissions.bursts` list as one property. Apply and Revert include every row and its Count distribution. Rate over time and the module's enabled flag remain independent.

Focus a cell or click a row to highlight the target of the minus button. Adding a burst selects it. Deleting the selection clears the highlight. Temporary row keys distinguish identical bursts and stay out of saved data. [Field replacements](../src/Renderer/ParticleSystem/Emissions.ts) preserve row identity while editing. Structural edits use the selected live rows before reporting the preview.

Time, Cycles, Interval and Probability use the existing scheduling rules. Zero cycles repeats until the period ends. Count shares the scalar distribution controls, including the paired curve editor. Enter or blur commits one numeric edit. Escape or invalid input restores the starting value. A curve drag previews the whole list and commits once on release.

Run `npm run test:inspector` for [mounted burst checks](../tests/inspector/bursts.mjs), including duplicate rows, focus, scheduling validation, cancellation, overrides, history and reload. Run `npm run test:scene-history` for database replay, conflict detection and simulation coverage.

## Milestone 9.5.7 — Particle renderer

[Render Mode, Mesh, Material and Render Alignment](../src/Inspector/ParticleSystem/PSRenderer.tsx) use independent [particle field bindings](../src/Inspector/Fields/ParticleFields.ts). Mesh is visible in Mesh mode. Switching to a billboard preserves the model assignment. Choose a project asset from either selector or drop a model or material onto its corresponding label or control. A missing asset keeps its ID until the assignment changes.

Click **Retry** beside an error or drop the same asset again. Load failures request a fresh particle batch. The [material manager](../src/Renderer/Materials/MaterialManager.ts) retries failed shader variants even when a fallback is cached. Neither operation changes the assignment, prefab override membership, database or Undo history.

- `npm run test:inspector` checks [project choices and drops](../tests/inspector/particle-renderer.mjs), missing assets, nested overrides, history locks and retries. The fallback test simulates a pipeline failure.
- `npm run test:rendering` [mounts the renderer controls](../tests/rendering/particle-renderer.jsx), assigns a model and material, then retries an unusable model with a real WebGPU mesh while the emitter stays paused.
- `npm run test:scene-history` covers database replay, load races and paused resource replacement.

## Milestone 9.5.8 — Particle integration verification

Scene playback and pinned clip editing use different particle inputs. During scene playback, the read-only [Inspector](../src/AnimationEditor/AnimationDock.tsx) reads live emission rate and constant speed, lifetime and gravity when the selected pose is published. Keys take precedence. Curves and random distributions have no single live number to display. [Milestone 9.6](#milestone-96--inspector-integration-verification) also covers script writes while playback is paused.

Pinned clip preview uses [authored particle values](../src/Animation/Bindings.ts) for unkeyed scalar channels. Both fixed simulation steps and the displayed pose use these defaults. Unpinning restores the suspended scene and its live values. Stopping scene playback clears the simulation and restores authored settings.

- `npm run test:rendering` [mounts the Inspector with the animation dock](../tests/rendering/particle-animation.jsx). A scripted lifetime of seven seconds and an authored lifetime of four expose any disagreement with spawned particles. The test compares seeded billboard transforms across pause, backward seek and unpin, checks scrubbing and guards against component serialization, saves and history entries.
- `npm run test:inspector` exercises nested placements, Apply, Revert, Undo, Redo and reload. The [binding test](../tests/inspector/particle-bindings.mjs) rejects a rate override during a lifetime curve preview. The rejected rate must stay inherited after the curve saves and reloads. Undo restores the prior curve and the sibling stays unchanged.
- `npm run test:scene-history` covers database replay, placement isolation, runtime resets and paused pose notifications. See the [paired benchmarks](property-benchmarks.md#milestone-958--particle-inspector-integration) for runtime costs.

The [authoring reaction](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) synchronizes changed fields, including silent previews. Particle updates and presentation read prepared runtime state. The Inspector builds a burst count descriptor when editing that row. [Milestone 10.2.1](#milestone-1021--particle-autosave-removal) retired the legacy particle save callback.

## Milestone 9.6 — Inspector integration verification

The [read-only Inspector](../src/AnimationEditor/AnimationDock.tsx) follows effective local transforms, light values, particle constants and exposed material parameters during scene playback. A key masks live writes only on the channels it controls. For example, when X is keyed, a script can still move Y. Light color and intensity remain separate controls. Pinned clip editing continues to use authored defaults.

While scene playback is paused, script writes can change the viewport without publishing a new animation pose. The mounted Inspector compares the selected animated node's displayed channels once per browser animation frame. It requests a React update only when a value changes. The check stops on resume, pin, scene stop, deselection or unmount. This adds editor work proportional to the selected node's channels. It adds no listeners to runtime setters and does not traverse the scene or advance the simulation.

| Command | Coverage |
| --- | --- |
| `npm run test:inspector` | Shared controls, immediate override feedback, focused Undo, gesture grouping, color drag cancellation, failed saves, read-only playback and clip editing. |
| `npm run test:inspector-saved` | [Real server and WebGPU](scene-history-testing.md). Editing Translate X moves one nested cube into the center pixel while its label is blue. Revert restores the background. Undo brings the cube back. Apply, Undo, Redo and reload verify sibling propagation. Auto-key and recording persist in the clip. Discard leaves no keys or extra revision. |
| `npm run test:scene-history` | Database history, nested placements, grouped changes, failures and runtime isolation. |
| `npm run test:rendering` | Live particle and material edits during pause, keyed alpha, shader validation, seeded simulation and GPU output. |

The material check exposed a missing vertex output on lit particle billboards. [Billboards](../src/Renderer/shaders/vertex/billboard.ts) now supply view-space position, a normal derived from the transformed quad and a flat instance ID to the deferred lighting pass. Mesh and billboard shaders share the [vertex output layout](../src/Renderer/shaders/vertex/vertexOut.ts). The test checks that the material stays lit.

See the [runtime benchmark results](property-benchmarks.md#milestone-96--inspector-integration). These suites measure runtime workloads separately from mounted editor interactions.

## Milestone 10.0 — Cleanup inventory and baseline

The [persistence and runtime audit](property-cleanup.md) traces component callbacks, field writes, placement overrides, reaction ownership and runtime bindings at `dac6575`. The [performance baseline](property-benchmarks.md#milestone-100--cleanup-baseline) preserves the pre-cleanup measurements alongside the existing limits.

## Milestone 10.1 — Transform persistence cleanup

[TransformProps](../src/Renderer/Properties/TransformProps.ts) uses [AuthoredProperty](../src/Renderer/Properties/Property.ts) for Enabled and the three vectors. Values and override flags remain observable to the Inspector. Construction and replacement register **zero Transform autosave reactions**, down from four per component. Fields that still depend on change callbacks, including particle modules that attach them after construction, retain the existing `Property` behavior.

[SceneObject.updateComponent](../src/Scene/Types/SceneObject.ts) explicitly synchronizes the changed channels through `transformChanged`. For example, applying a Scale patch leaves a script's live position intact. Rebuilding the component restores all channels. Applying a patch alone does not queue a save.

- For authored edits, use [Scene](../src/Scene/Types/Scene.ts) axis edits, viewport position or rotation gestures, and the [Enabled field binding](../src/Inspector/Fields/ComponentFields.ts). Each vector remains one prefab override, with typing grouped per axis. The old direct vector `set` method has been removed.
- For live changes, use `node.transformRuntime`. Script writes and animation poses remain independent of authoring and history.
- The [scene-history tests](../tests/scene-history/scene-history.test.cjs) reject a position save while a newer Scale X edit commits zero. They verify immediate rendering, sibling isolation, history and reload on definitions and placements. The reverse case preserves an open rotation drag after an axis save fails.

See the [benchmark comparison](property-benchmarks.md#milestone-101--transform-persistence-cleanup). At 10.1 the particle callbacks and the Animation Player placement writer still required the shared descriptor queue.

## Milestone 10.2.0 — Particle authoring baseline

The [gesture tests](../tests/inspector/particle-gestures.mjs) exercise emission rate, lifetime, separate-axis size, gradient opacity and ordered burst counts on one of two nested prefab placements. A preview must update the prepared runtime value immediately, preserve the active editor target and unrelated live speed, and leave the sibling untouched. Cancel discards the pending override without a write. Commit saves once and supports reload, runtime reset, Undo and Redo.

Every 32-update gesture called the full particle descriptor builder 32 times. The Inspector suite reports this count separately from [continuous editing timings](property-benchmarks.md#milestone-1020--particle-authoring-baseline). The count became a regression assertion in 10.2.2. The [save failure tests](scene-history-testing.md#mixed-property-saves) covered both persistence routes before removal of the callbacks.

## Milestone 10.2.1 — Particle autosave removal

Particle Inspector edits use explicit scene field transactions for persistence, override membership and history. [ParticleSystemProps](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) and its modules no longer forward save callbacks. Removing the last caller also retired `SceneObject.saveComponent`. At this stage, names and Animation Player placements still used descriptor saves.

Direct authored setters update the in-memory model and live emitter without queuing a save or creating history. They **change the authored reset value**. Scripts and playback should continue to write to the particle runtime for temporary changes. The [PostgreSQL tests](scene-history-testing.md#mixed-property-saves) verify both definitions and placements, including edits rejected while a newer preview is active.

At 10.2.1 the synchronization reaction still built 32 descriptors per 32 preview updates in each [measured gesture](property-benchmarks.md#milestone-1020--particle-authoring-baseline).

## Milestone 10.2.2 — Particle field synchronization

[ParticleSystemProps](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) resolves schema paths at construction. Scalar assignments record the last value written per path in a MobX action, including silent replacements. Distributions, gradients and the ordered burst list each have a cached descriptor so in-place changes invalidate only the affected atomic field. One component reaction checks the cached references and batches effective changes into one patch. Its first pass initializes the emitter and reset state together.

The editor merges the patch independently into the authored reset state and [live settings](../src/Renderer/ParticleSystem/ParticleRuntime.ts). Unchanged branches retain their identity. Equal authored values leave unrelated live edits intact. Emission rate and enablement continue to update their runtime scalars directly on assignment. Clearing a mesh or material carries an explicit undefined value in the internal patch. Stored overrides keep their existing semantics.

The [Inspector checks](../tests/inspector/particle-gestures.mjs) now require zero whole-component snapshots during all five drags. [Scene history tests](../tests/scene-history/scene-history.test.cjs) cover batched scalar and nested mutations, equal replacements, asset clearing, sampler identity and reset parity. See the [measurements](property-benchmarks.md#milestone-1022--particle-field-synchronization).

## Milestone 10.2.3 — Particle reaction cleanup

A default [particle component](../src/Renderer/ParticleSystem/ParticleSystemProps.ts) registers one MobX reaction, down from 37. That reaction batches authored changes and tracks in-place edits through the cached descriptors introduced in 10.2.2. Silent rate replacements, burst creation, curve drags and gradient edits need no new reaction registrations. The Inspector still groups related changes in MobX actions. The field transaction owns preview, cancellation and persistence.

[Shared properties](../src/Renderer/Properties/Property.ts) create a reaction when a callback is attached, including after construction. Swapping the callback reuses the reaction and clearing it releases the observer. Replacements remain silent for callback-backed properties. The [regression tests](../tests/scene-history/scene-history.test.cjs) cover late callback assignment, silent replacement, disposal and reaction counts. See the [benchmark comparison](property-benchmarks.md#milestone-1023--particle-reaction-cleanup).

## Milestone 10.2.4 — Particle integration verification

The [saved Inspector test](scene-history-testing.md) now edits one of two nested emitter placements against PostgreSQL. It checks focused preview, cancellation, sparse placement overrides, Revert, Apply, Undo, Redo, reload and runtime reset. Applying the rate to the source leaves the disabled emission flag local. The test inspects both the reopened runtime values and the stored rows.

The 119 scene history checks include rejected writes during previews, nested playback and reset, paused renderer updates, stale mesh loads and simulation without MobX dependencies. The mounted Inspector confirmed zero full snapshots across five drags. The WebGPU suite exercised billboard and mesh rendering separately. See the [final particle comparison](property-benchmarks.md#milestone-1024--particle-integration-verification).

This completes particle persistence cleanup. The following milestones cover object names and Animation Player placements. The existing questions about clearing inherited assets and releasing bindings during prefab navigation remain open.

## Milestone 10.3.0 — Persistence regression baseline

The [persistence checks](scene-history-testing.md#animation-player-assignments-and-renames) established the baseline before consolidation. They cover failed clip edits from the mounted Animation Dock, persisted assignments on nested players, both orderings of a rejected write and a newer edit, and definition and placement renames. The tests distinguish confirmed storage from optimistic values.

On a placement, removing a clip that invalidates a local autoplay alias removes the alias override in the same undo step. The inherited alias becomes effective if the new list contains it. Explicit Off persists as a local null even when an inherited alias is available. A valid local alias survives changes to the list.

Before 10.3.3, definition renames waited for confirmation and rejected placement renames left unsaved drafts. See the [queue audit](property-cleanup.md#failure-ordering) for the current recovery paths.

## Milestone 10.3.1 — Atomic field override removal

[Scene.setComponentProperties](../src/Scene/Types/Scene.ts) accepts assignments and explicit removals for one component on one placement. Use [batchChange](../src/Inspector/Fields/Metadata.ts) to assign a value, including an explicit null for Autoplay Off. Use `batchRemoveOverride(target)` to restore inheritance. At the scene API the removal input carries `removeOverride: true` and no value. Assigning undefined on a placement remains invalid.

The scene validates the batch before cancelling a preview or staging writes. Removal requires a registered, overridable placement field. Duplicate paths and definition removals reject the batch. Removing an already inherited field does nothing. A local value equal to its parent still has membership to remove. Inheritance resolution uses the definition, intermediate prefab layers and schema defaults. The parent value is decoded independently of the Inspector's assignment validator because other fields in the batch can change the available choices.

The save queue applies the batch to the last confirmed local descriptor and prunes empty groups. Removing the final field clears the component override. The existing placement endpoint receives one change with the expected previous value. One Undo restores the batch, including override membership. A failed save rebases newer previews and retains newer queued edits. No extra work runs during playback or rendering.

[Regression coverage](scene-history-testing.md#atomic-field-override-removal) exercises this API directly.

## Milestone 10.3.2 — Animation Player assignment migration

The [Animation Dock](../src/AnimationEditor/AnimationDock.tsx) orders the assignments and chooses unique aliases. [assignPlayerClips](../src/Inspector/Fields/ComponentFields.ts) submits one discrete field batch for both definitions and placements. The editor clears the preview selection when the live clip list changes. Repeating the current assignment preserves the preview and history.

When a selected alias disappears, a definition sets Autoplay to null and a placement removes its local selection to restore inheritance. An unavailable inherited alias remains inherited and playback treats it as Off until it becomes available again. Valid selections and explicit Off survive clip changes.

The editor no longer calls the descriptor queue for clip assignments. The [assignment tests](scene-history-testing.md#animation-player-assignments-and-renames) verify single-step Undo, sparse overrides and recovery when either a clip or speed edit fails. Playback and rendering are unchanged.

## Milestone 10.3.3 — Rename consolidation

[Scene.renameNode](../src/Scene/Types/Scene.ts) handles scene hierarchy names for definitions, scene-owned attachments and prefab placements. It trims the submitted name, ignores blank or unchanged input and updates the label immediately. Definitions still use the scene object endpoint. Placements write a name override with the expected previous value.

Each save reads the confirmed name when its turn arrives. A rejected rename reports an error and restores the confirmed label and override membership unless a newer rename is pending. Only successful changes create history steps. Undo requested during a failed save leaves the earlier step intact. The [rename tests](scene-history-testing.md#animation-player-assignments-and-renames) cover consecutive edits, inherited labels, rollback, retries and stale history.

[SceneObject](../src/Scene/Types/SceneObject.ts) keeps the name observable without a save callback. This removes one MobX reaction per scene object and the need to suppress autosave during propagation or replay.

## Milestone 10.3.4 — Retire obsolete descriptor paths

[Scene](../src/Scene/Types/Scene.ts) now persists component edits through explicit field batches and transform commands. Placement edits start from the last confirmed local override and update only the requested fields. The editor no longer accepts arbitrary whole-component saves. Names, component presence, Apply, Revert and history keep their dedicated operations and existing storage formats.

A failed field write restores the confirmed value or rebases an active preview. Transform recovery rebuilds the affected placement and reapplies pending Enabled edits, previews and axis changes. The [save queue](../src/State/SaveQueue.ts) serializes requests and reports errors by key. Scene and project navigation still wait for pending writes. Scene edits no longer leave failed drafts that require a discard prompt. Material saves retain per-material errors and retry behavior.

The [integration tests](scene-history-testing.md#scene-save-recovery) cover the affected write paths. Historical particle fixtures go directly into the temporary database so the current editor never needs to write obsolete data.

## Milestone 10.3.5 — Persistence integration verification

The [saved browser checks](scene-history-testing.md#saved-hierarchy-and-animation-player-checks) exercise hierarchy renames and Animation Dock assignment changes on definitions and nested placements. They reopen the scene, verify the override indicators, use Apply and Revert and inspect the stored PostgreSQL rows. The navigation regression holds two writes across competing scene switches and checks project switching after a rejected rename.

On December 16, 2026 all 132 scene-history tests, 68 property, animation and budget tests, both Inspector suites, WebGPU rendering and TypeScript checks passed. All 23 workloads met their original budgets. The [additional 10.0 comparison](property-benchmarks.md#milestone-1035--persistence-integration-verification) flagged partial-channel allocation estimates twice. Finer paired sampling found no increase against the pre-10.3 control. Retain the original limits and recheck this workload during final verification.

## Milestone 10.4.0 — Runtime isolation baseline

The [dependency audit](property-cleanup.md#runtime-boundaries) separates setup and structural changes from repeated access. The [regression probes](scene-history-testing.md#runtime-isolation-baseline) cover all five built-in components and both material slots on two nested placements. They also check playback after binding, writes after Stop and resource release on prefab entry and return.

On December 16, 2026 the 100-iteration probe observed no MobX dependencies, new reactions or autoruns, inheritance lookups, authoring snapshots, history entries or queued saves on the monitored paths. Reset restored authored values and the sibling retained its own values. The WebGPU test counted six light buffer uploads over 30 frames. These checks establish behavior. They do not measure retained memory or prove that all runtime APIs are allocation-free.

The next steps cover the remaining access patterns, structural invalidation, GPU writes and cached scene ownership. Keep the [partial-channel sampling discrepancy](property-benchmarks.md#partial-channel-allocation-follow-up) open for final verification. Measure retained heap and animation fan-out in 10.5.

## Milestone 10.4.1 — Live property access

Live Transform setters check all coordinates before changing any axis. Translation also checks the resulting coordinates on each moving axis. Values must be finite and within the float32 range. Transform activation and Cube shadow flags require booleans. Cached transform vectors and matrices remain read-only by contract.

Light setters use the existing type, flag, distance and spot bounds. The two angles retain independent bounds because prefab layers and animation can supply them separately. Rendering still clamps the effective inner angle to the outer angle. Attenuation and color values must remain finite at float32 precision. A rejected whole-color assignment preserves all four channels. Animation and rendering read the packed channels directly.

The [scene tests](scene-history-testing.md#runtime-isolation-baseline) exercise successful and rejected writes on nested placements, including both material slots. They cover active playback, pause, resume, Stop and a fresh session. The [performance checks](property-benchmarks.md#milestone-1041--live-property-access) retain the original budgets.

## Milestone 10.4.2 — Animation binding invalidation

The [8.5 binding model](#milestone-85--binding-invalidation) still applies. An owner with no reachable tracks defers address discovery until the first track arrives. Replacing a nested clip then reuses the address map. Changing a prefab boundary refreshes addresses while preserving the player plan.

Replacing a Light or Particle System in a single edit could leave its drawable attached to the previous runtime. [SceneNode](../src/Scene/Types/SceneNode.ts) now checks runtime identity during component synchronization. It clears the old preview, detaches the old renderer component and attaches the replacement before playback reconciles the edit. A paused pose immediately uses the new light channels and emitter settings. Ordinary frames do no additional work.

The [binding tests](scene-history-testing.md#animation-binding-invalidation) cover steady playback, missing targets, stable shader field IDs, incompatible field types and recovery. Switching between playback and pinned preview releases the previous observer. Stop returns the observed dependencies to their idle counts. These assertions cover subscriptions. Retained heap measurements remain in 10.5.

## Milestone 10.4.3 — GPU dirty tracking

Each shared [material](../src/Renderer/Materials/Material.ts) keeps separate vertex and fragment defaults. Initialization combines shader defaults and overrides in one upload per uniform buffer. A direct edit copies changed vectors and writes the complete stage once per changed call. Repeating the same values or editing an unconnected field skips the upload. This keeps partial edits independent of whichever material last used the pipeline's staging view.

Live placement writes still coalesce until the next material use. [UniformValues](../src/Animation/Material.ts) checks revisions before comparing effective channels. A default edit also refreshes shader constants outside the animation plan. Animation masks only keyed channels, and all particles in one emitter share a material instance.

A synchronous queue exception leaves the write pending. Shared material defaults retry on the next edit or bind. Live instances and light buffers retry on their next use, even without a playback tick. A replacement buffer needs its own initial upload. The [WebGPU checks](property-benchmarks.md#milestone-1043--gpu-dirty-tracking) inject synchronous failures and separately report validation errors. Device loss and asynchronous GPU error recovery are outside this retry mechanism.

## Milestone 10.4.4 — Scene and binding lifetimes

A [scene project item](../src/Project/Types/SceneProjectItem.ts) shares a pending load between selection and opening. Reopening the displayed scene leaves playback and the renderer clock alone. Refreshing a folder preserves matching scene and folder entries. A successful project switch releases the previous project's cached scenes, including scenes still loading. A superseded switch leaves the current project intact.

Moving a placement within the same render graph keeps its emitter, pending requests, player commands and material handles. Switching to a different scene stops playback, removes its particles and cancels pending emitter batches. Returning can reuse completed batches and existing placement handles. Permanent removal clears bindings and invalidates late completions. The [ownership table](property-cleanup.md#scene-ownership) describes each transition.

Prefab navigation retains only the scene and node IDs needed for Back. Each successful transition releases the previous tree and reconstructs placements. Leaving the scene invalidates pending navigation. The [regression tests](scene-history-testing.md#scene-and-binding-lifetimes) check identities, observer counts and graph membership. Retained heap and scaling measurements remain in 10.5.

## Milestone 10.4.5 — Runtime integration verification

The [integration checks](scene-history-testing.md#runtime-integration-verification) cover live writes, animation overlays, rendering, scene removal and persistence. Playback observes binding changes at the session level. Warmed property access and frame sampling reuse resolved values without reading placement inheritance or serializing descriptors. Removing a paused scene restores authored placement values and leaves pending redo intact.

All 23 workloads passed their original budgets. The [10.0 comparison](property-benchmarks.md#milestone-1045--runtime-integration-verification) recorded one shader allocation miss that passed on repeat. Keep it in the 10.6 review alongside the partial-channel and billboard measurements. Measure setup, retained heap and animation fan-out in 10.5.

## Milestone 10.5.0 — Scaling baseline

The [scaling suite](property-benchmarks.md#milestone-1050--scaling-baseline) captures seven workloads at three sizes on the runtime from `664087a`. Compare new measurements with `npm run bench:scaling`. The original 23 workloads and their limits remain unchanged. Use these new measurements to prioritize profiling in 10.5.1–10.5.4 and require matching outputs before accepting a change.

## Milestone 10.5.1 — Animation setup and retained heap

The [paired 8.0 comparison](property-benchmarks.md#milestone-1051--animation-setup-and-retained-heap) matched all five workload outputs with identical shader batching. Dense playback used 2.94 MiB less total heap. The loaded scene is smaller, while initial binding takes longer and the active pose adds more memory. Use `npm run bench:animation-setup` to separate those costs from particle simulation and check retention after Stop and disposal.

The [emitter diagnostic](property-benchmarks.md#particle-property-allocation-diagnostic) traced most of the 512-emitter fixture's memory to property construction. Keeping the existing change notifications protects in-place curve editing. No production behavior or benchmark limits changed.

## Milestone 10.5.2 — Animation fan-out

[Playback](../src/Animation/Playback.ts) resolves tracks on the player's own node directly. It creates a descendant address map only when a track targets another node. Each source owns the state and layer rows it uses to evaluate playback. Status queries still return independent poses. A direct clip stores its local time on its row. Nested evaluation uses one lookup row per encountered clip and distinguishes two active instances of a clip from successive visits.

Event-free sources skip event delivery. When a frame crosses transitions, playback gathers state and layer events before dispatching them in time order. An indefinitely playing source lets the scene end calculation stop early. Binding replacement and Stop release the corresponding playback state.

The [fan-out comparison](property-benchmarks.md#milestone-1052--animation-fan-out) separates nesting, layers, crossfades and overlapping channels. At 512 nested blends the median frame fell from 0.85 to 0.50 ms. The next investigation covers a single edit in a paused scene.

## Milestone 10.5.3 — Paused updates

The [paused benchmarks](property-benchmarks.md#milestone-1053--paused-updates) separate idle frames, live and masked edits, nested playback, layers and clip replacement. Repeated blends accounted for the largest avoidable cost in ordinary paused frames. [Playback](../src/Animation/Playback.ts) still visits active destinations. The live setters keep their existing behavior and need no new subscriptions or dirty flags.

On a repeated paused display, a blended [destination](../src/Animation/TrackBindings.ts) records the live bases of its written numeric channels. Subsequent passes can reuse the keyed result while those values match. Unkeyed channels still follow live values on every pass. A conflict prevents reuse. Advancing time or changing a binding forces fresh evaluation. Intermediate simulation steps never create these snapshots.

The emitter snapshot survives unchanged frames. Replacing, adding, removing or reordering emitters invalidates simulation because replay seeds depend on iteration order. The [regressions](scene-history-testing.md#paused-updates) exercise partial weights, sibling isolation, synchronous clip refresh and deterministic replay.

## Milestone 10.5.4 — Navigation memory

The [navigation benchmark](property-benchmarks.md#milestone-1054--navigation-memory) found that sampled prefab trees were collectible after Back and both cached scenes were collectible after disposal. Eight MobX observable accessors retain weak collection storage across tree reconstructions. Cached switching reuses its trees and showed little growth. Run `npm run bench:navigation` to check object lifetimes and measure the two paths separately.

## Milestone 10.5.5 — Scaling verification

The [correctness checks](scene-history-testing.md#scaling-verification) passed. All 69 scaling cases matched their reference outputs, and the first runtime check passed all 23 original and 18 additional milestone 10.0 comparisons. The [measurements](property-benchmarks.md#milestone-1055--scaling-verification) show lower active and paused blend costs at 512 destinations. A three-revision comparison found a 0.1 ms increase in median structural refresh time relative to the pre-scaling control. Recheck structural refresh, dense and emitter startup and earlier variable runtime metrics in 10.6. The original budgets and references remain unchanged.

## Milestone 10.6 — Cleanup verification

The [final audit](property-cleanup.md#milestone-106--final-audit) confirms that the tested live handles bypass authoring, inheritance and history. The [verification sequence](scene-history-testing.md#cleanup-verification) passed 225 tests, both Inspector suites, WebGPU rendering, all 69 scaling output comparisons and all six navigation lifetime checks.

The [before and after measurements](property-benchmarks.md#milestone-106--cleanup-verification) passed all 23 original budgets and 17 of the 18 additional 10.0 comparisons. Partial-channel allocation exceeded the 10.0 limit on the first run. The animation repeat passed partial channels but missed shader parameters. A finer paired comparison passed all five animation workloads. No production code, budgets or references changed during verification.

## Remaining technical debt

The checklist tracks resolved findings and open work after final verification.

### Performance verification

- [ ] **Track animation allocation variability.** The [10.6 review](property-benchmarks.md#animation-allocation-review) found different misses in two standard captures. Keep the limits unchanged. Recheck partial channels and shader parameters together after animation changes and use paired captures to diagnose a recurring increase.

- [x] **Repeat the five workload checks.** The [eight timing misses](property-benchmarks.md#outstanding-timing-checks) from 8.7 did not recur on either revision in the [9.5.8 comparison](property-benchmarks.md#milestone-958--particle-inspector-integration). All 18 workloads passed unchanged budgets. Profile these workloads if the misses recur.
- [x] **Account for animation setup and memory costs.** The [10.5.1 review](#milestone-1051--animation-setup-and-retained-heap) repeated the 8.0 comparison and measured the loaded scene, playback, Stop and disposal separately. The [10.6 review](property-benchmarks.md#scaling-and-startup-review) compares startup and retained heap after cleanup.
- [ ] **Reduce the cost of unused particle curves.** The [diagnostic](property-benchmarks.md#particle-property-allocation-diagnostic) found an 88.39 MiB difference across 512 emitters when point observability was removed. Investigate creating editable points on demand while preserving first-edit synchronization, curve identity, independent placements, descriptors and history. Measure setup, retained heap, first edit and steady playback before adopting a change.

### Milestone 9 — Inspector

- [x] **Enable Undo while a changed input still has focus.** [Milestone 9.5.2.2](#milestone-9522--undo-while-editing) covers active previews and deferred Speed edits, including toolbar focus changes and Redo.
- [x] **Show pending prefab changes immediately.** [Milestone 9.5.2.1](#milestone-9521--immediate-prefab-override-feedback) separates blue preview feedback from override membership and menu availability.
- [x] **Consolidate repeated field wiring.** Milestones 9.2–9.5.7 migrated Light, Cube, activation, Animation Player, Transform and the [particle controls](../src/Inspector/ParticleSystem/ParticleSystem.tsx). The mounted tests cover edit grouping, cancellation and atomic burst lists.
- [ ] **Decide how to clear inherited particle assets.** The Inspector displays **not assigned** as a disabled placeholder. Mesh and Material currently use an omitted ID for an unassigned definition. On a placement, omission means inheritance. Before offering an explicit empty override, choose a distinct persisted representation and verify Apply, Revert, replay and reload. Live script clearing remains independent.
- [x] **Exercise the mounted editor.** The [9.0 baseline](#milestone-90--mounted-inspector-baseline) covers nested prefab menus and animation routing. The [9.6 integration checks](#milestone-96--inspector-integration-verification) compare saved prefab edits with viewport pixels and cover specialized gestures, including color drag cancellation.

### Milestone 10 — Persistence and runtime boundaries

- [x] **Inventory whole-component saves.** See the [10.0 audit](property-cleanup.md#which-writes-still-use-snapshots) for the remaining writers and their tests.
- [x] **Retire redundant component autosaves.** Transform and particle edits use explicit fields. [Milestone 10.2.1](#milestone-1021--particle-autosave-removal) retains the field-only failure and replay tests.
- [x] **Consolidate remaining descriptor writes.** [Retired the legacy queue](#milestone-1034--retire-obsolete-descriptor-paths) after migrating Animation Player assignments and names.
- [x] **[Verify runtime isolation after cleanup](#milestone-1045--runtime-integration-verification).** Audit remaining reactions and descriptor reads in playback, simulation and rendering. Keep binding refreshes on structural changes and GPU uploads on dirty values. Exercise direct live writes during playback and after stop. Verify that steady-state access performs no inheritance lookup, descriptor serialization, database write or history operation. Check that replacing a scene releases obsolete bindings and that writes to one placement leave its siblings unchanged.

### Scaling questions to measure

The [initial measurements](property-benchmarks.md#milestone-1050--scaling-baseline) show where to profile. Establish what accounts for the costs before adding caches or listeners.

- [x] **Animation fan-out.** [Milestone 10.5.2](#milestone-1052--animation-fan-out) measured independent players, nested clips, layers, crossfades and overlapping targets. The tests check live fallback channels, event delivery, binding changes and cleanup.
- [x] **Paused updates.** [Milestone 10.5.3](#milestone-1053--paused-updates) measured live edits separately from structural refresh and simulation. Revisit full destination traversal if larger scenes justify the cost of tracking writes.
- [x] **Nested prefab navigation.** [Milestone 10.5.4](#milestone-1054--navigation-memory) traced the residual to weak collection capacity and verified Back, selection clearing, override targets and cached scene lifetime.
- [ ] **Observable accessor memory.** The 512-node fixture left 4.19–12.68 MiB after 200 prefab round trips and disposal across 10.5.4 and 10.5.5. Evaluate whether a MobX upgrade or a different observable initialization strategy reduces table growth. Compare construction time and retained heap, and verify Inspector reactions and inheritance before changing shared properties.

## Migration milestones

Keep the editor usable after each milestone. Migrate one component at a time through adapters and remove its old write path once tests cover the replacement.

| Done | Milestone | Completion check |
| --- | --- | --- |
| [x] | 1. Establish correctness and performance baselines | Record the workloads below. Reproduce and fix inherited Light persistence. Cover descriptor aliasing and establish consistent zero-scale handling. |
| [x] | 2. Separate authored and runtime state | Demonstrate the two-placement example with a small runtime fixture. Verify isolation, restoration and zero persistence or history changes. |
| [x] | 3. Define typed fields | Round-trip existing descriptors, including absent and nullable values. Register a sample user-defined field without adding component-specific editor logic. |
| [x] | 3.1. Normalize particle rates | Migrate component and prefab rates to the same path. Verify repeatability, inheritance and edits back to the default. |
| [x] | 3.2. Normalize particle descriptors | Migrate start speed, billboard modes and world alignment. Verify sparse overrides, persistence and history. |
| [x] | 3.3. Correct particle module flags | Verify Emissions enablement and consistent handling of explicit false overrides. |
| [x] | 3.4. Correct burst scheduling and validation | Prevent non-advancing loops and verify delayed cycles, probability and deterministic replay. |
| [x] | 3.5. Correct particle value sampling | Verify normalized Lifetime sampling and random interpolation between two curves for scalar and vector fields. |
| [x] | 3.6. Normalize legacy particle descriptors | Migrate scalar values and negative rates, verify sparse overrides and correct naming inconsistencies. |
| [x] | 4. Unify editing | Exercise preview, cancel, commit, undo, redo and failed saves through the same API. A completed drag produces one history entry. |
| [x] | 4.1. Audit prefab identity | Retain XOR, check ambiguous addresses, verify outer references through conversion and assess wider IDs. |
| [x] | 4.2. Standardize override semantics | Keep equal overrides until apply or revert. Preserve unchanged inherited fields, existing granularity and explicit nullable values. |
| [x] | 4.3. Verify mixed persistence | Exercise legacy descriptor writes alongside field edits with delayed and rejected saves. |
| [x] | 5. Centralize inheritance | Verify nested apply, revert, propagation, equal-value policy and sibling independence after reopening. Runtime reads perform no inheritance work. |
| [x] | 6. Migrate built-in components | Move Light first, then Cube, Transform and Animation Player. Verify existing scenes, override menus and runtime invalidation for each. |
| [x] | 6.1. Light | Separate authored and live values, preserve prefab and animation behavior, and skip unchanged lighting uploads. |
| [x] | 6.2. Cube | Migrate shadow and material settings. Preserve inheritance, explicit default material ID zero and positive asset IDs. |
| [x] | 6.3. Transform | Migrate transform channels and invalidate dependent matrices and bounds. |
| [x] | 6.4. Animation Player | Migrate player settings and verify playback updates and resets. |
| [x] | 6.5. Verify built-in components | Test combined scenes, overrides, play transitions, rendered output and runtime performance. |
| [x] | 7. Migrate particles | Remove observable reads from particle loops. Compare seeded output, frame cost, allocation and memory with the baseline. |
| [x] | 7.0. Establish simulation behavior | Correct the seven simulation findings and capture seeded CPU and WebGPU baselines. |
| [x] | 7.1. Particle schemas and runtime architecture | Complete typed field coverage and define live state, synchronization and reset behavior. |
| [x] | 7.2. Samplers | Migrate scalar, vector, curve, gradient and random sampling. |
| [x] | 7.3. Emitters | Migrate emitter settings, emission rates, bursts and shapes. |
| [x] | 7.4. Simulation modules | Migrate lifetime and collision settings. |
| [x] | 7.5. Presentation | Migrate renderer settings and particle presentation. |
| [x] | 7.6. Integration | Verify scripting access, playback, inheritance, zero observable reads in loops and performance. |
| [x] | 8. Bind animation and materials | Reuse resolved destinations, invalidate stale bindings and verify script-like writes alongside playback without saves or history changes. |
| [x] | 8.0. Establish baselines | Capture dense tracks, partial-channel writes, layer blending, exposed shader parameters and material invalidation. |
| [x] | 8.1. Consolidate animation metadata | Connect component schemas and animation metadata while preserving clip compatibility and animation-only channels. |
| [x] | 8.2. Compile track bindings | Resolve destinations, channels and constraints outside steady playback. |
| [x] | 8.3. Standardize precedence | Preserve unkeyed live channels and reveal masked writes on release. Verify stop and preview behavior. |
| [x] | 8.4. Compile material bindings | Resolve exposed shader parameters and per-instance destinations ahead of sampling. |
| [x] | 8.5. Manage invalidation | Refresh stale destinations on hierarchy, component, clip, material and shader changes. Release obsolete bindings. |
| [x] | 8.6. Optimize evaluation | Reduce per-frame allocation and repeated work using the measured workloads. |
| [x] | 8.7. Verify integration | Check compatibility, persistence isolation and rendering. Compare final measurements with 8.0. |
| [x] | 9.0. Establish Inspector baselines | Mount the Inspector and Animation Dock and verify editing, history, overrides and recording. |
| [x] | 9.1. Define Inspector metadata and shared editing | Reuse field definitions. Keep presentation, subscriptions and edit gestures in the editor. |
| [x] | 9.2. Migrate Light | Establish common controls and verify conditional fields, presets and color gestures. |
| [x] | 9.3. Migrate Cube, activation and Animation Player | Preserve asset selection, override menus and specialized player settings. |
| [x] | 9.4. Migrate Transform | Preserve axis editing, units, recording and read-only playback. |
| [x] | 9.5.0. Establish particle baseline | [Inventory editing behavior and mount regression checks](#milestone-950--particle-inspector-baseline). |
| [x] | 9.5.1. Extend field bindings | [Support specialized descriptors and previews already applied by editors](#milestone-951--particle-field-bindings). |
| [x] | 9.5.2. Migrate common particle controls | [Cover common settings, module toggles, rate, collision and shape](#milestone-952--common-particle-controls). |
| [x] | 9.5.2.1. Show pending prefab overrides | [Update labels while editing](#milestone-9521--immediate-prefab-override-feedback) and preserve save and history timing. |
| [x] | 9.5.2.2. Enable Undo while editing | [Track changed previews and deferred input](#milestone-9522--undo-while-editing) while preserving grouped history. |
| [x] | 9.5.3. Migrate scalar distributions | [Edit both curves in one graph](#milestone-953--scalar-distributions-and-curves) with a shared range and one undo step per drag. |
| [x] | 9.5.4. Migrate 3D distributions | [Preserve hidden axes and edit each curve pair](#milestone-954--3d-distributions) with one override per distribution. |
| [x] | 9.5.5. Migrate colors and gradients | [Edit paired gradients together](#milestone-955--colors-and-gradients) with HDR, independent alpha keys and cancellable gestures. |
| [x] | 9.5.6. Migrate bursts | [Edit the ordered burst list](#milestone-956--bursts) with stable row selection, count distributions and scheduling validation. |
| [x] | 9.5.7. Migrate particle renderer | [Bind renderer settings and asset selectors](#milestone-957--particle-renderer) with independent overrides and explicit retries. |
| [x] | 9.5.8. Verify particle integration | [Check persistence, overrides, animation and runtime performance](#milestone-958--particle-integration-verification). |
| [x] | 9.6. Verify Inspector integration | [Check consistency, persistence, overrides, recording and runtime performance](#milestone-96--inspector-integration-verification). |
| [x] | 10.0. Inventory dependencies | [Trace save paths and reactions](property-cleanup.md), capture baselines and add failure and runtime isolation tests. |
| [x] | 10.1. Clean up Transform persistence | [Retire redundant vector autosaves](#milestone-101--transform-persistence-cleanup). Preserve live updates, viewport gestures, atomic channels and replay. |
| [x] | 10.2.0. Establish particle authoring coverage | [Measure continuous editing](#milestone-1020--particle-authoring-baseline) and exercise field-only save failures. |
| [x] | 10.2.1. Remove particle autosave callbacks | [Keep particle persistence explicit](#milestone-1021--particle-autosave-removal) and verify direct mutations leave storage and history untouched. |
| [x] | 10.2.2. Synchronize particle fields | [Batch changed fields](#milestone-1022--particle-field-synchronization) while preserving live values and authored resets. |
| [x] | 10.2.3. Remove redundant reactions | [Retain one component reaction](#milestone-1023--particle-reaction-cleanup) and observe shared fields only while a callback is attached. |
| [x] | 10.2.4. Verify particle integration | [Verify persistence, preview, replay and reset](#milestone-1024--particle-integration-verification) and compare editing and simulation against their baselines. |
| [x] | 10.3.0. Establish persistence coverage | [Verify clip assignment, dependent overrides, renames and rejected saves](#milestone-1030--persistence-regression-baseline). |
| [x] | 10.3.1. Support atomic override removal | [Restore inheritance in a field batch](#milestone-1031--atomic-field-override-removal) while preserving explicit null and single-step history. |
| [x] | 10.3.2. Migrate Animation Player assignments | [Save clips and dependent autoplay changes](#milestone-1032--animation-player-assignment-migration) through field transactions. Preserve preview invalidation and failure recovery. |
| [x] | 10.3.3. Consolidate renames | [Make name edits explicit](#milestone-1033--rename-consolidation). Verify definition and placement history, conflict checks and retry behavior. |
| [x] | 10.3.4. Retire obsolete descriptor paths | [Migrate remaining test callers](#milestone-1034--retire-obsolete-descriptor-paths). Remove unused queue branches and keep recovery needed by field and transform edits. |
| [x] | 10.3.5. Verify persistence integration | [Recheck mounted controls, database storage, conflicts, history and performance](#milestone-1035--persistence-integration-verification) against existing references. |
| [x] | 10.4.0. Establish runtime isolation baseline | [Audit runtime dependencies](#milestone-1040--runtime-isolation-baseline) and guard repeated live access, playback and prefab navigation. |
| [x] | 10.4.1. Verify live property access | [Extend coverage](#milestone-1041--live-property-access) to additional handle operations, invalid inputs, reset and writes during playback and after Stop. Verify sibling isolation and keep authoring and history out of steady-state access. |
| [x] | 10.4.2. Verify animation binding invalidation | [Check clip, hierarchy, component and asset changes](#milestone-1042--animation-binding-invalidation). Verify unchanged frames reuse bindings and Stop releases the session observer. |
| [x] | 10.4.3. Verify GPU dirty tracking | [Trace live, animated and masked parameter changes through material and light uploads](#milestone-1043--gpu-dirty-tracking). Check identical values, resource replacement and paused retries. |
| [x] | 10.4.4. Verify scene and binding lifetimes | [Distinguish cached scene switches, prefab navigation, reparenting and permanent removal](#milestone-1044--scene-and-binding-lifetimes). Check emitters, subscriptions, pending loads and fresh bindings on return. |
| [x] | 10.4.5. [Verify runtime integration](#milestone-1045--runtime-integration-verification) | Repeat isolation, rendering and persistence tests, compare performance against unchanged references and record remaining issues. |
| [x] | 10.5.0. Establish scaling baseline | [Capture three sizes per workload](#milestone-1050--scaling-baseline) before changing runtime behavior. |
| [x] | 10.5.1. Investigate setup and retained memory | [Compare with 8.0 using identical shader timing](#milestone-1051--animation-setup-and-retained-heap) and separate construction, initial binding, playback and teardown. |
| [x] | 10.5.2. Profile animation fan-out | [Measure initial binding, active pose memory and frame costs](#milestone-1052--animation-fan-out). Verify overlapping channels, transitions and event ordering. |
| [x] | 10.5.3. Profile paused updates | [Measure individual edits, repeated blends and clip refreshes](#milestone-1053--paused-updates). Preserve fallback channels and avoid needless simulation replay. |
| [x] | 10.5.4. Investigate navigation memory | Measure repeated prefab entry and Back, cached switching and disposal. Identify retained objects and check whether memory settles. |
| [x] | 10.5.5. [Verify scaling changes](#milestone-1055--scaling-verification) | Repeat correctness checks and compare scaling measurements and existing workload budgets with unchanged references. |
| [x] | 10.6. [Verify cleanup](#milestone-106--cleanup-verification) | Rerun correctness suites and publish comparable before/after measurements against unchanged budgets. |

## First milestone and performance checks

**Correctness checks implemented.** Run `npm run test:scene-history` using the [scene history test setup](scene-history-testing.md). The [Light Inspector](../src/Inspector/Light.tsx) regression exercises real [SceneObject](../src/Scene/Types/SceneObject.ts) wiring and a temporary database. It checks sparse edits, sibling isolation, grouped history, parent changes, reopening and revert. Additional tests cover independent descriptor snapshots and preservation of explicit zero scale during construction and rebuild. Omitted scale defaults to one on all axes.

**CPU and memory baselines recorded.** Run `npm run bench:properties` to measure direct and wrapped reads, nested prefab creation, static transforms, playback, script-like writes and seeded simulation with 10,000 particles. See [property benchmarks](property-benchmarks.md) for the workloads, measured variability, retained heap, allocation sampling and garbage collection.

**Acceptance criteria established.** Run `npm run check:properties` for the [regression checks and numerical budgets](property-benchmarks.md#regression-checks). Require stable workload outputs, zero authoring side effects during play, zero inheritance walks in frame loops and zero allocations for ordinary scalar reads. Sampling alone cannot prove zero allocations. Verify GPU uploads separately in a rendered workload when testing runtime invalidation.
