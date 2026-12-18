# Scene history regression test

From the client repository, run:

```sh
npm run test:scene-history
```

Install dependencies in this repository and the sibling `game-server` repository first. The test runner needs Node.js and PostgreSQL's `initdb` and `pg_ctl` on your PATH. Set `GAME_SERVER_DIR` if the server repository is elsewhere.

The runner creates a fresh temporary PostgreSQL cluster, applies the server migrations, and starts the game server on localhost. It stops both processes and removes the temporary cluster when the run ends. It uses its own database configuration.

To exercise the mounted browser controls with the same temporary server and database, run `npm run test:inspector-saved`. This additional suite requires WebGPU-enabled Chrome. Set `CHROME_BIN` to override the executable. It starts a separate temporary browser profile at the server origin so the editor's HTTP client can load and save real scenes, prefab overrides and clips. The [test setup](../tests/inspector/saved.mjs) seeds a project with a Stage scene, two Rig placements and nested Box and Emitter prefabs. The [browser test](../tests/inspector/saved.jsx) checks the Inspector against WebGPU pixels and reopens the scene and clip after edits. Run `npm run test:inspector` separately for the wider control and simulated failure tests.

The saved particle test opens Emissions on one Rig's Emitter, previews zero, cancels with Escape, disables emission and commits a rate of 37. It reverts and undoes the rate change, applies it to the Emitter prefab, then undoes and redoes Apply. Reopened scenes are matched by Rig placement ID because both placements share the nested Emitter ID. The final database checks require a source rate of 37 and exactly one local particle override containing only `emissions.enabled = false`. The particle renderer stays disabled to isolate the cube pixel test. Run `npm run test:rendering` for particle WebGPU coverage.

The test uses the client scene and history models with the real game server and database. It places a prefab, adds a rotation override and an attached child, moves the instance, and deletes it. It checks the live and persisted hierarchy through all five undo and redo steps. It also verifies that a newer override blocks a replayed deletion and keeps the redo entry available for retry. Run the [rendering regression suite](property-benchmarks.md#rendering-regression-suite) separately for WebGPU coverage. Use the manual checks below for browser controls.

A second test converts an ordinary subtree into a prefab after renaming a child. It verifies that undo reinstates the original child ID and that the earlier rename can still be undone. Redo reinstates the same prefab, project item, and instance IDs. An additional instance blocks conversion undo until that reference is removed.

The ordinary particle system test interleaves grouped Duration and Start Delay edits, individual Loop toggles, a node rename, and a Material assignment. It checks replay order, restoration of the default Duration and unassigned Material, and conflict detection for a newer value of the same property.

The Light test covers grouped attenuation field edits and one-step preset replay. It verifies that replay preserves a newer color and rejects the whole preset rollback when a single attenuation value conflicts. It also verifies that a slow color drag stays one undo step and that color and preset changes replay in order.

The particle renderer test covers Render Mode, Mesh, and Render Alignment as separate steps. It checks that replay preserves the Material and that switching away from Mesh mode keeps the saved mesh assignment.

The particle rate migration test runs the game-server migration SQL twice against legacy component and prefab data in the temporary cluster. It checks nested precedence, zero, preservation of unrelated fields and bursts, and zero writes on the second pass. It then reverts an instance override, edits the source rate back to the default, and verifies undo, redo and reopened instances.

The particle descriptor migration test also runs twice. It checks that speed distributions survive the rename, existing `startSpeed` values win, and billboard and alignment corrections preserve sparse overrides. It reopens the scene and verifies inheritance, undo and redo after reverting an instance's speed.

The particle value migration test expands scalar pairs and curve distributions across axes, retains existing axis data, and normalizes negative rates without changing bursts. It verifies sparse overrides and zero writes on a second pass. After reopening, it checks inherited rates, curve sampling, revert, undo and redo.

The Emissions test replays Enabled and grouped Rate edits along with burst additions, edits, and deletion. It checks burst order and count values on restore and verifies that replay rejects a newer saved burst list.

Burst simulation tests check delayed and repeating cycles, exact ticks, period boundaries, updates spanning multiple periods, invalid rows, intervals below clock precision and particle capacity. A seeded replay test checks that probability applies once per burst and a backward seek reproduces the same births.

The emission simulation test disables a looping emitter and checks continuous births, bursts, animated rates, particle expiry and playback completion. The prefab test saves a disabled instance, verifies sibling independence, reopens the scene and exercises revert, undo and redo. Setter tests distinguish omitted override flags from explicit false flags for scalar, vector and color properties.

The particle value test covers Lifetime type changes, separately grouped random bounds, and a Start Speed curve drag. It checks that intermediate curve previews stay local until the drag is committed and that replay preserves the other value field.

The scalar and axis tests edit the second curve in **Random between two curves**, undo and redo the drag, then reconstruct the value from the saved descriptor. Simulation tests check Lifetime at the midpoint of successive emitter periods after a start delay, shared and separate axis sampling, reversed ranges and exact seeded replay after a backward seek.

The particle axis test verifies Separate Axes toggles, independently grouped X and Z edits, and a committed Start Rotation curve drag. Replay preserves Start Speed and Lifetime.

The Start Color test replays gradient key movement, color changes, deletion, and opacity edits. It verifies that a paused drag stays one step and that Start Size, Start Rotation, and Material retain their saved values.

The Shape test covers the Enabled toggle, type changes, and grouped parameters. It verifies that Cone, Sphere, and Hemisphere settings survive switching between shapes and replaying the changes.

The Collision test covers grouped Bounce and Dampen edits and a separate Enabled toggle. It checks that disabling the module preserves its parameters and that replay leaves Duration unchanged.

The over-lifetime test covers Enabled toggles, a size curve drag, separate rotation axes, a color gradient key, and a grouped speed edit. It verifies that disabling a module preserves its settings and that undo restores the original three-axis Size descriptor.

The remaining particle controls test interleaves grouped Max Particles and Gravity Modifier edits with Space and Renderer Enabled changes. It verifies their replay order and preservation of the Renderer material and mesh assignments.

## Property transactions

The integration tests exercise previews, cancellation, invalid input, one-step history, explicit null values and nested prefab edits. They inject save failures to check that a newer preview survives and that cancelling it restores the confirmed value.

### Manual checks

1. Drag a Light color slider slowly, pausing for a second before release. Verify the scene previews the change. Release, undo once and redo once. Repeat with a spotlight cone handle.
2. On a prefab instance, edit an inherited Light attenuation value. Press Escape and verify the original value returns without a blue label. Edit again and tab out. Click the blue label and revert the field.
3. Place two instances of a particle prefab. On one, set the emission rate to zero and disable emission. Reload and verify both edits survived on that instance alone. Revert the rate and check that emission remains disabled.
4. Place a prefab with a custom Cube material twice. Choose **Default lit** on one instance and clear **Cast Shadows**. Reopen the scene and check that both labels are blue only on that instance. Revert Material and check that Cast Shadows stays overridden. Apply Cast Shadows to the prefab, check the sibling and undo.
5. Switch rapidly between two materials and toggle Cast Shadows while the material loads. Check that the final selection renders with the latest shadow setting. Preview a material parameter track and stop. The original material values should return.
6. Place two instances of a prefab with a child Cube. Edit Translate X on one child and disable it. Reload and verify both blue labels. Revert Enabled, then apply Translate and verify the sibling moves. Undo the apply and confirm the original instance retains its override.
7. Drag a parent in the viewport. Check that the child follows and can be picked at its new location. Undo once to restore the whole drag. Set the parent’s X scale to zero, verify the collapsed child cannot be picked, then restore the scale and pick it again.
8. Preview a track keyed only on Translate X. Check that Y and Z retain their values. Stop playback and check that the authored position returns.

<a id="mixed-subtree-history"></a>
## Known limitation with mixed subtrees

**2026-12-18.** With game-server `502b739`, deleting an ordinary parent containing a prefab placement can succeed without creating an undo entry. In the [M5.5.1 fixture](mesh-and-geometry.md#m551), moving Board under Group and then deleting Group with a prefab child left **Move Board** at the top of history. Undo tried to move a deleted node and reported that the hierarchy no longer matched.

The server's `app/Models/SubtreeHistory.ts` excludes prefab modifiers when capturing an ordinary subtree. [Scene.deleteNode](../src/Scene/Types/Scene.ts) records deletion only when the server returns a history token. The current tests verify mixed-subtree cleanup separately from undoable ordinary subtree deletion and standalone prefab deletion. A follow-up should cover capture and replay of mixed subtrees and prevent stale history actions when a deletion lacks a token.

## Prefab path identity

The integration suite deliberately makes an inner node's XOR path equal to the outer root's ID after saving a name override. It checks that the editor rejects the ambiguous hierarchy and that the server rejects targeted and legacy writes, child attachments and prefab placements. Removing the conflicting fixture restores the original override without extra children.

To test restructuring manually, place a prefab containing a child and grandchild in another scene. Override the grandchild's name there. Open the source prefab, convert the child subtree into a nested prefab and reopen the outer scene. Verify the name stays on the grandchild. Repeat after undo and redo of the conversion. The automated conversion test also checks the underlying object ID and relative path at each step.

## Equal-value overrides

1. Place two instances of a prefab with an Animation Player at speed 1. Focus **Speed** on the first and tab out without changing it. Verify the label stays unmarked and no undo step appears.
2. Set the first speed to 2, commit, then set it back to 1 and commit. Verify **Speed** stays blue after reopening the scene.
3. Choose **Revert Override**. The number stays at 1 and the blue label disappears. Undo and check that the blue label returns.
4. Change the prefab speed to 3 and reopen the scene. The first instance should still run at 1 and the second at 3. Revert the first speed and verify both run at 3.
5. On an instance with an assigned clip and inherited autoplay Off, select the clip for autoplay and then choose Off. Verify the label stays blue. Choose the clip again and remove it from the assignment list. Undo once and verify both the clip and its autoplay selection return.

## Animation Player timing

1. Place two instances of a prefab with a long linear clip, autoplay enabled and Speed set to 1. Play the scene and pause at one second.
2. Set **Speed** to 2 on the first instance. Its pose should stay fixed. Resume for half a second. The first player should reach two clip seconds and the other should reach one and a half.
3. Seek before and after the edit and verify both poses. Pause just the first player, edit its Speed again and verify it stays paused while the second advances.
4. Stop the scene. Verify the authored Speed override persists. Undo the Inspector edits and check that the inherited Speed returns. Replay to confirm that both players start together.

The automated suite also exercises runtime-only speed and parameter writes, seeking, binding reuse and saved prefab values. The Inspector's Speed field makes an authored edit.

## Runtime isolation baseline

Run `npm run test:scene-history` with the temporary database. The [headless tests](../tests/scene-history/scene-history.test.cjs) use production scene objects and runtime handles. They substitute drawable creation and preload a shader in the material manager. The probes run only in tests.

1. Check default reaction counts against the [dependency audit](property-cleanup.md#reaction-costs-and-ownership). Silent emission-rate replacement must register no additional reaction and build no whole particle descriptor.
2. Resolve cube and emitter tint handles on two nested Actor placements before starting the probe. Repeat live writes and reads 100 times on one Actor, including all transform vectors, activation, indexed light color edits, particle enablement and both material slots. Check the MobX dependency tree, reaction and autorun registration, inheritance helpers, material discovery, descriptor and field snapshots, save queues and history. Compare authored values before and after. Verify the sibling and reset values independently.
3. Undo a rename to populate redo. Try invalid inputs on each handle, including overflow on the final translation axis, an invalid alpha, a malformed particle patch and invalid asset IDs. Verify that each call throws and leaves both placements, material handles, save queues and history unchanged.
4. Warm the nested animated Light and Cube fixture. Write while playing, check masked and live channels, pause, reject invalid writes, make valid edits, resume and advance two frames. Check that the player plan and layout stay intact. After Stop, change live values again and verify a new session starts with the authored settings. Check reopened values, clip revision and undo/redo history.
5. Enter the Actor prefab and return three times. Each transition must invalidate the previous material handles, empty the subscription registry and detach the old emitters. The reconstructed Actor must resolve usable handles again. The navigation stack must contain IDs without render trees.

Run `npm run test:rendering` for actual light and material buffer writes, and both Inspector suites for the editor-facing behavior. GPU upload counts are independent of the headless access probes.

## Animation fan-out

Run `node --test tests/animation*.test.mjs tests/performance/*.test.mjs` and `npm run test:scene-history` before the [browser comparison](property-benchmarks.md#milestone-1052--animation-fan-out).

- Compare reused sequence rows against fresh samples on both sides of clip boundaries, across overlapping instances and after backwards seeks. Check that leaving a crossfade clears the outgoing endpoint and that saved status snapshots stay unchanged.
- Start a nested blend and advance through a state transition and layer events in one frame. Check chronological delivery, including exit before entry at the shared boundary. Seek through the transition and verify live fallback values without repeating events.
- Overlap two instances of the same clip and then two different clips on X. Y stays keyed while X follows the live position during each conflict. Replacing a clip while paused must refresh the pose immediately. Self-targeting tracks require just one hierarchy walk for player discovery.

## Paused updates

Use `npm run test:scene-history` for playback behavior, `npm run test:rendering` for pixel and GPU upload checks, and `npm run bench:paused` for the [performance comparison](property-benchmarks.md#milestone-1053--paused-updates).

1. Pause two players with partially weighted position, light attenuation and material alpha. Warm the paused pose. Idle frames must skip curve sampling and pose submission. Editing unkeyed coordinates and tint channels updates the visible pose without sampling a curve.
2. Change the keyed live bases on one player. Its three curves must use the new fallback values. Its sibling must receive no new pose. The next idle frame must skip sampling again. Replacing the clip must update the pose synchronously and release the old masks.
3. Seek to 0.25 seconds. The initial simulation requires 16 ticks including tick zero. Repeating the frame preserves the emitter snapshot. Reordering or replacing an emitter requires another 16 ticks with seeds assigned in the new order. Removing the last emitter releases the snapshot.
4. Check the existing paused light and material rendering cases. Masked and identical values leave upload counts unchanged. Visible writes reach the GPU and failed writes can retry.

## Animation binding invalidation

Run `npm run test:scene-history`. The probes use production playback and scene components. The shader test preloads descriptors and uses the material manager without creating GPU pipelines.

1. Warm sparse bindings. During frames, live writes, clip commands and seeking, check for zero new player compilations, layout passes, track bindings, descendant walks and inheritance lookups.
2. Supply a missing nested clip, revise it and change the target's prefab boundary. Check the pose immediately while paused. Only the first reachable descendant track and changed addresses need hierarchy discovery. Unrelated clips leave the plan intact.
3. Replace a Light and Particle System in one action. Expect one reconciliation. Check the detached owners, the new color array and emission-rate reader, then remove and restore the Light.
4. Rename an exposed shader field while keeping its ID, change its type and restore it. Check handle identity, missing tracks and restored unkeyed values for both the Cube and emitter. Material-only changes must leave player plans, layout and particle simulation intact.
5. Repeat playback and pinned previews three times. Count observers on the player's Autoplay field and the library entry. Include scrubbing, unpinning and Stop with a preview active. After Stop, change clips and shaders and check that no reconciliation occurs.

## Scene and binding lifetimes

Run `npm run test:scene-history`. The tests use the production scene graph with controlled asset promises. The navigation fixture substitutes project startup and connects the scene to a headless renderer.

1. Switch between two cached scenes three times, including reopening the active scene. Check clock restarts, player observer counts, graph membership and material handle identity. Switch projects and verify both scenes release their subscriptions.
2. Overlap two requests for one scene. Verify one fetch, then dispose the project item before scene construction finishes. Check that the resulting handles are invalidated. Refresh a folder listing and verify matching cached entries survive.
3. Leave a scene during prefab expansion. Finish the pending request, verify the detached scene keeps its original root and check the discarded tree releases its handles.
4. Move an actor with cube and particle loads pending. Check the new world transform, paused commands and original requests. Start replacement loads, remove the actor and complete the requests. Check that no late drawable or batch is installed.
5. Suspend a scene during particle setup. On three returns, check fresh particle nodes, one reusable completed batch and no duplicate graph roots. Ordinary graph removal must still release its batch.

Use the [ownership table](property-cleanup.md#scene-ownership) when evaluating these counts. Heap measurements are separate from the functional tests.

## Runtime integration verification

Run these checks sequentially on the benchmark host. Keep Chrome idle during the final command.

```sh
npm run test:properties
node --test tests/animation*.test.mjs tests/performance/budgets.test.mjs
npm run test:scene-history
npm run test:rendering
npm run test:inspector
npm run test:inspector-saved
npm run check:runtime
```

The paused scene removal test saves an emission rate override on one of two placements and undoes a rename. It writes live values on all five components, pauses playback and changes both tints. Animated channels must win while the other channels show the live values. The sibling retains its own base values.

Removing and displaying the scene again must restore the saved values and reuse both material handles. No scene or material saves or history entries may be queued. The test compares both placements with a fresh database load, redoes the rename on the original scene and verifies it through another load.

The rendering test checks GPU uploads separately. The Inspector checks cover gestures and reopening saved content. See the [benchmark results](property-benchmarks.md#milestone-1045--runtime-integration-verification) for the reference comparisons.

## Scaling verification

Run the [runtime integration checks](#runtime-integration-verification) above, including both Inspector suites and `npm run check:runtime`. Run the additional checks below in order on the same idle host.

```sh
npx --no-install tsc --noEmit
node --test tests/performance/scaling-report.test.mjs
npm run bench:scaling
npm run bench:fanout
npm run bench:paused
npm run bench:animation-setup
npm run bench:navigation
```

Check all 21 general, 18 fan-out and 30 paused cases against their respective committed references. Compare active and paused blends together. Check binding refresh and paused clip replacement separately because only the latter includes posing the scene. Verify that playback releases its targets on Stop and that discarded trees become collectible after Back and disposal.

The scaling commands check outputs and report measurements. Only `check:runtime` enforces timing and memory budgets. Record the first result for each reference even when a repeat passes. If a miss persists, compare with the same workload on the control revision before attributing it to the scaling changes. See the [10.5.5 results](property-benchmarks.md#milestone-1055--scaling-verification).

## Cleanup verification

For the [10.6 comparison](property-benchmarks.md#milestone-106--cleanup-verification), run the [scaling verification sequence](#scaling-verification) including the runtime integration checks. Use the [10.0 environment](property-benchmarks.md#milestone-100--cleanup-baseline) for direct comparisons. Confirm the default reaction counts, zero particle snapshots in each measured drag, GPU upload checks and the [live access boundaries](property-cleanup.md#milestone-106--final-audit).

If the animation suite misses a limit, compare **one** fresh three-launch capture against both references. This keeps the samples identical for both comparisons. Run from the repository root.

```sh
report_dir=$(mktemp -d)
npm run check:animation -- --capture "$report_dir/animation.json" &&
node --input-type=module - "$report_dir/animation.json" <<'JS'
import { readFileSync } from 'node:fs'
import { animationWorkloads, compare } from './tests/performance/budgets.mjs'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const current = read(process.argv[2])
for (const file of ['animation-baseline.json', 'milestone-10/animation.json']) {
  const failures = compare(read('tests/performance/' + file), current, animationWorkloads)
  console.log(file, failures)
  if (failures.length) process.exitCode = 1
}
JS
```

Keep the original result alongside the repeat. For a finer allocation diagnostic, use separate copies of the control and current source with the same benchmark files and dependencies. In those copies only, change the sampling interval in `tests/performance/run.mjs` from 16,384 to 512 bytes. Run only the capture command in each copy using distinct destinations. Compare the two finer captures to each other with `compare(control, current, animationWorkloads)`. Keep the standard interval for budget checks.

## Scene save recovery

Run `npm run test:scene-history` to check these cases against temporary PostgreSQL storage.

- Queue three Light field batches on one placement. Undo the final batch and verify the earlier fields survive. Redo and reopen without changing the source prefab.
- Reject a translation save while changing Enabled on the same instance. Verify the saved override contains the new Enabled value and excludes the rejected translation. Undo should restore the previous activation state.
- Reject a particle rate edit before a burst change. Verify that only the burst field reaches storage. The particle migration fixtures insert legacy overrides directly into the temporary database.
- The suite also simulates material HTTP failures. Saving another material must leave the failed material's error visible until a retry succeeds.

## Saved hierarchy and Animation Player checks

Run `npm run test:inspector-saved`. The [browser fixture](../tests/inspector/persistence.jsx) mounts a hierarchy row for Stage and a nested Box. Escape cancels the edit. Enter trims the name and creates one history step. Undo and Redo refresh the visible row.

Both Stage and Box start with Slide as their Autoplay clip. Set Stage to Off and undo. On one nested Box, choose Off, undo and redo. Reopen by enclosing Rig ID. Autoplay should be blue and set to Off, with its sibling still playing Slide.

Select Slide for preview. Check that the local Autoplay and scene undo depth remain unchanged. Revert, undo Revert, Apply to Box and undo Apply. The [database check](../tests/inspector/saved.mjs) requires both definitions to keep Slide’s ID and exactly one modified Box with the name Lead box and a null autoplay override.

Run `npm run test:scene-history` for the [navigation test](../tests/scene-history/scene-history.test.cjs). It loads the production store with project and renderer startup stubbed. Two scene switches wait on a rejected placement rename and a successful follow-up queued during the wait. Only the latest destination opens. Two competing project switches also wait for a failed definition rename to roll back before leaving.

## Animation Player assignments and renames

Run `npm run test:inspector` to reject Autoplay edits on a definition and a nested placement. Check a single failed request, restored autoplay, unchanged override membership and undo depth, then a successful retry and Undo.

Run `npm run test:scene-history` for the PostgreSQL cases. Two Rig placements share an Actor. Reopen the scene by Rig placement ID after each operation so the two nested Actors remain distinguishable.

- Select a saved clip for preview and verify that the player, history and storage stay unchanged. Change Autoplay to another project asset and check that the preview stays selected. Repeat the same choice and verify no additional history entry.
- Run the migration regression against nested legacy data. It exercises alias redirection, local aliases resolved through an intermediate prefab, inherited values masked by an empty list, unrelated overrides and repeated migration.
- Hold and reject an Autoplay edit while a speed edit queues, then reverse the order in a fresh scene. Only the successful edit should survive in the live player, storage and history. The sibling retains its inherited settings.
- Rename a definition and a nested placement with surrounding spaces. Both labels should change immediately and display the trimmed name. Blank input does nothing. Reject the save and check that the previous label and override membership return, with an error and no unsaved draft. A successful follow-up clears the error and creates one rename step from the confirmed name. Repeating the same name adds no step. Exercise Undo and Redo, then verify that stale Undo leaves the stack intact. The definition check changes the open label. The placement check writes through a second open scene.
- Queue another rename while the first is pending. Reject the first and check that the newer label stays visible. Verify consecutive successes undo in order. Request Undo while a failing rename is pending and check that it leaves the previous history step untouched.
- Apply a name to an intermediate prefab. Reject a local rename, then retry and Revert. Both rejection and Revert should restore the intermediate name. Undo Revert and reopen to check the local name and sibling separately.
- Rename a scene-owned child attached to a prefab. Verify that it has no local name override and that the definition survives Undo, Redo and reopening.

## Atomic field override removal

Run `npm run test:scene-history` for the PostgreSQL checks. The [field batch tests](../tests/scene-history/scene-history.test.cjs) call the scene API directly so they can run alongside the existing Animation Dock tests.

- Change a placement’s speed and remove local Autoplay in the same batch. Inherited Walk should become effective immediately. Check one override request, one undo step, reload, Undo and Redo. Confirm the sibling stays unchanged.
- Choose Off and check for an explicit null override. Then select the inherited clip locally and remove its override without changing the displayed value. Repeat the membership check on a Light field whose override is tracked through placement storage.
- Give an emitter a source rate of 12, a Rig override of 20 and a placement rate of 30. Remove the placement rate while disabling emissions. Check the inherited rate of 20 and the sparse local enabled flag. Removing the flag should clear the empty group and component override.
- Reject the mixed emitter batch alone, during a newer preview and with a later committed rate. Verify rollback, cancellation and persisted history. An invalid batch must leave the active preview untouched.

The type checks in `npm run test:inspector` cover mixed value types and reject a removal that also includes an assignment.

## Mixed property saves

The PostgreSQL suite holds a save in progress, queues another edit, then rejects the first save. It runs the same cases on a particle definition and a prefab placement. It checks the live emitter, local override flags, sibling placement, undo and redo, and data reopened from storage. The transform case rejects a translation while a newer Enabled change is queued.

For a manual check, place two instances of an emitter with a rate of 12. Slow the network in browser developer tools. On one instance, enter a rate of zero and immediately add a burst. After both saves finish, undo the burst and verify the zero rate remains. Redo and check that the burst returns. Reopen the scene and verify only the edited placement has zero emission and the extra burst.

For deterministic failure testing, run `npm run test:scene-history`. The particle field tests check that no whole component save is queued. They reject individual writes while allowing subsequent requests to reach the server. Separate tests mutate authored particle settings directly and verify that the emitter updates, the save queue stays idle, history stays empty and reload restores the stored values. Blocking every request would also prevent the second edit from saving.

## Nested inheritance and propagation

1. Create an emitter prefab with rate 12. Place it in a second prefab and override the rate to 20.
2. In a scene place two copies of the second prefab and one direct copy of the emitter. On the first nested emitter disable emission and set the rate to 30. The inherited rate in the comparison should be 20.
3. Apply only the rate to the original emitter. Both nested emitters should show 20 because the intermediate prefab still overrides the rate. The direct copy should show 30. Only the first nested emitter should remain disabled.
4. Undo once. The first nested emitter should again have a local rate of 30 and the direct copy should show 12. Redo and reopen the scene to verify step 3.
5. Change the first nested rate to 40 and apply it as an override in the intermediate prefab. Both nested instances should now show 40. The direct copy should still show 30.

The integration suite also writes live values to sibling emitters, checks that masked placements receive no component updates, and verifies that applying Animation Player speed preserves the current clip preview and assignment list.
