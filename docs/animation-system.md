# Animation system design

**Status** — All ten milestones are implemented across the editor and game-server repositories. For a new development database run `node ace migration:run` in game-server before starting the editor.

An artist should be able to select a cube, key its local position twice, scrub the motion, and reuse the resulting clip on another cube. Stopping preview must reveal each cube's own saved pose. Playing or scrubbing must produce zero scene writes, prefab overrides, or undo entries.

## First release

Use a component called **Animation Player** to play named project clips directly. One player can reference several clips and play one at a time. A clip contains typed tracks. The Dope Sheet and Curves view share the same keys.

The first milestone covers local translation on the player's own node, explicit Inspector keys, linear and stepped interpolation, playback, persistence, and undo. Use the existing [Create cube action](../src/Scene/SceneToolbar.tsx) and [cube drawable](../src/Scene/Types/SceneNode.ts). Support adding a player to an ordinary object or editing it in a prefab definition. Inherited players can preview independently. Defer per-instance library overrides, blending, events, and simulation seeking.

| Owner | Saved data | Session state |
| --- | --- | --- |
| Project clip | Duration, display rate, loop flag, tracks and keys | Shared draft, revision, clip undo stack |
| Scene object's player component | Named clip references and playback defaults | None on the shared definition |
| Expanded player instance | Existing scene and prefab data only | Resolved targets, active clip, local time, playback state |
| Animation panel | None | Pinned player, selection, zoom, playhead, pending gesture |

## Managing clips

- In **Project**, choose **+ → Create animation clip** in the destination folder. Double-click a clip to open it. Use Enter to rename it or the context menu to duplicate or delete it. Remove all player and sequence references before deleting a clip.
- **Bounce** and **Slide** are temporary examples. Use **Save as copy** in the Animation toolbar to turn the current motion into a project asset. On an editable player this replaces the current reference with the new copy. Other players keep the original.
- Selecting a saved clip on an editable player assigns it and puts it first in the player's list. A check mark identifies assigned clips. **Unassign** removes the first reference. Each expanded instance can preview the shared clip independently.
- Key edits autosave to the shared clip. Animation undo and redo operate on the current clip, with up to 100 edits per clip in this session. Scene undo and redo cover player assignments. **Retry** checks the saved revision. If someone else changed the clip, use **Reload** to discard local edits or **Save as copy** to preserve them separately.

### Prefab player overrides

- Select a prefab instance or a player inside a nested prefab. In **Animation Player**, select a saved clip to assign it, then choose **Autoplay** to play it when the scene starts. **Speed** changes that player's rate. Selecting a temporary sample only previews it.
- Clip assignments, autoplay and speed inherit independently. Changing the clip list overrides the full list for that placement. Choosing **Off** overrides inherited autoplay. An alias missing from the effective list falls back to Off. State machines remain shared and take priority when enabled.
- Returning **Speed**, **Autoplay** or **Clips** to the parent’s value keeps an existing override. Leaving an inherited setting unchanged keeps it inherited.
- Overridden **Clips**, **Autoplay** and **Speed** labels turn blue and underlined. Click a blue label and choose **Revert Override** to inherit that setting again, **Apply to** to update the underlying prefab, or **Apply as override in** to update an intermediate prefab. Use scene undo and redo for these changes.
- If the destination does not have the autoplay alias, apply **Clips** there first. Applying or reverting a clip list also clears an autoplay choice that the new list no longer supports.
- Override settings belong to the placement. Editing keys still changes the shared clip. To give one instance its own motion, use **Save as copy** and edit the copy.
- To verify, place the same prefab twice. Set one instance to autoplay Walk at 2× and the other to Idle at 1×. Play the scene, reopen it and check both settings. Revert speed on the first and verify its autoplay choice remains.

## Authoring workflow

1. Add Animation Player in the Inspector and click **Edit clip**. During preview, selecting a descendant keeps the player active. Selecting outside its subtree ends the preview.
2. Select **New clip** and enter a name. The editor creates a two-second clip at 30 frames per second in the current project folder and assigns it to the editable player.
3. Click the Position diamond to key the current local XYZ values. Expand Position to key an individual axis.
4. Move to frame 60, drag the cube to X = 10 using the viewport or Inspector, then key X. With X starting at zero, frame 30 now shows X = 5. Y and Z hold their first values.
5. Play, pause, step, scrub, and stop. Stop exits Preview and clears the temporary pose. Reopen the clip to continue editing.

### Live recording

1. Open a clip and position the playhead where you want to start. For a first test, set the duration to ten seconds. Choose **Record at** in the footer to use the clip frame rate or an independent sample rate. Leave **Reduce keys** checked to remove redundant samples.
2. Press **Record** in the Dope Sheet or Curves toolbar. The red indicator shows when recording is active. Drag an object in the viewport to record local position. Edit rotation, scale, component values or exposed material parameters in the Inspector. Auto-key can stay off.
3. Each edited channel holds its latest input until you change it again. Edits snap to the nearest recording frame relative to the start of the take. If several edits land on one frame, the last value wins. A sample just before the first change preserves the incoming pose. Recording replaces keys on that channel from its first recorded sample through the end of the take. Other channels continue playing.
4. Press **Finish recording** to write the keys and pause, or **Discard take** to return to the starting time without writing keys. Recording ends automatically at the clip end, including on looping clips. Closing the panel or switching clips finishes the take.
5. Scrub the Dope Sheet to review the result. One animation undo restores the entire clip. Saved clips autosave once per completed take. Use **Save as copy** to keep a recording made on a temporary sample.

### Milestone 4 · Transform tracks

- **Add Property** lists the player and its descendants. Choose Position, Rotation or Scale to key the current local XYZ values. All resolved tracks play together.
- The **Dope Sheet** groups tracks by object and property. Expand an object to see its properties and a property to see its channels. Use the double chevron beside the track menu to expand all tracks or collapse all channels. Click a property name or choose it in the menu to make it active for **Curves**, rebinding and removal.
- Each summary diamond represents every key below it at that frame, even when collapsed. A half-filled diamond indicates a partial selection. Shift-click diamonds across rows to select a group, then drag to retime it. A collision or a move outside the clip rejects the entire move. Undo restores all affected tracks together. Switching to **Curves** keeps only the active property's visible selection.
- To animate one axis, enable **Auto-key** and edit just that field in the Inspector. Alternatively, stage a value in Preview and click its axis diamond in the panel. The Inspector diamond keys the entire row. Unkeyed axes follow authored values, including prefab overrides.
- Rotation fields use degrees. The clip stores unwrapped Euler angles in radians. To test two turns, key Y at 0° on frame 0 and 720° on frame 60. With linear interpolation the Inspector shows 360° on frame 30.
- Use **Rebind to…** to move a track and its keys to another object with that property available. Missing targets keep their keys and are skipped during playback. **Remove track** deletes the selected property from the shared clip. Both operations support clip undo and redo.

### Milestone 5 · Curve editing

- Click a curve or its channel label to highlight it. Use the eye to hide a channel and **S** to isolate it. Press **S** again to restore the previous visibility, or click the property name to show all curves. Visibility affects editing and framing only. All channels still play.
- Click a stack of diamonds repeatedly to cycle through overlapping keys. Dragging moves the current selection. Highlight a channel first to bring its keys to the front.
- In **Curves**, select a key and choose **Cubic** to shape the segment from that key to the next. **Ease in** starts slowly, **Ease out** ends slowly and **Ease in-out** does both. Presets set the two endpoint slopes for the selected segment. The menu then shows Cubic.
- Select an endpoint to expose its circular tangent handles. **Automatic** follows neighboring keys, flattening at endpoints and extrema. Dragging an automatic handle switches to **Linked**, which keeps the slopes equal. **Broken** lets you adjust either side independently.
- Shift-click, Cmd-click or Ctrl-click diamonds to toggle them. Cmd/Ctrl+A selects every key in the Dope Sheet, including collapsed tracks. In Curves it selects keys on visible channels. Drag horizontally to move the selection in time. In Curves, drag vertically to change values. Press Escape during a drag to cancel.
- Cmd/Ctrl+C copies keys to the animation panel clipboard. Move the playhead, then use Cmd/Ctrl+V. A single copied property pastes onto the active track. A multi-property selection pastes onto its original targets in the Dope Sheet. The earliest copied key lands at the playhead. Spacing, axes, interpolation and manual slopes are preserved. A collision or out-of-range key rejects the whole paste. Delete or Backspace removes the selection.
- Use **−** and **+** for time zoom, **Y−** and **Y+** for value zoom. Shift-drag empty space or drag with the middle mouse button to pan. Press **F** with the timeline focused to frame the active track.
- Edit seconds and fps in the footer. Press Enter or leave the field to commit, or Escape to cancel. Changing fps preserves the timing of every key. Shortening the clip requires moving or deleting any keys beyond the new end first.

### Milestone 6 · Component properties

Choose **Add Property** to see available tracks for the player and its descendants. During Preview, the Inspector shows keyable controls for supported components. Use the diamond to record the current value or turn on Auto-key to record edits. Stop restores the authored fields and normal Inspector controls.

| Target | Properties | Behavior |
| --- | --- | --- |
| Object | Active | Use the Inspector header checkbox. Disabling a parent also hides its descendants. |
| Cube, light, particle system | Component active | Switches only that component. All activation keys use stepped interpolation. |
| All lights | Color, intensity | Key HDR red, green and blue independently. Intensity multiplies RGB, defaults to 1 and preserves alpha. |
| Spotlight | Range, inner angle, outer angle | Range starts at 0.1 scene units. Angles use degrees. The renderer limits the inner cone to the outer cone. |
| Point light | Constant, linear and quadratic attenuation | Controls falloff with distance. |
| Particle system | Emission rate, start speed, lifetime, gravity modifier | Rate is particles per second. Speed and lifetime affect new particles. Gravity affects live particles. |

Speed, lifetime and gravity are available when configured as constants. Random ranges and particle curves retain their original behavior. During scene playback and clip preview, scrubbing reconstructs the particle state at the selected time. Switching off the emitter clears its particles.

For a quick check, add a spotlight and an Animation Player. On frame 0, add **Light · Intensity** and set it to 0. Enable Auto-key, move to frame 30 and enter 2. With linear interpolation, frame 15 uses the light's original brightness. Stop and confirm the saved color is unchanged.

The [animation definitions](../src/Properties/Animation.ts) supply both the component schemas and the [clip registry](../src/Animation/Clip.ts) with component identity, channel labels, limits and interpolation constraints. [Bindings](../src/Animation/Bindings.ts) use the same definitions to read supported values from each expanded instance. Scalars use the x slot, RGB uses x/y/z, and activation uses 0 or 1. A removed or incompatible component leaves a missing track that can be rebound. Extend the game server's animation validation alongside any new registry entry.

[Compiled bindings](../src/Animation/TrackBindings.ts) associate each keyed channel with its destination, constraints and curve when playback binds a clip. Players that target the same property share a conflict mask for that placement. Preview prepares the channels for each reachable clip revision and combines their samples with current authored values and staged edits. Replacing a clip rebuilds the affected preview plan.

[Binding invalidation](property-system.md#milestone-85-binding-invalidation) also runs while paused. Removing a target releases its pose and shows a missing-target warning. Restoring the matching component, clip or shader field reapplies the pose at the current playhead. Moving an object within the same prefab boundary preserves its live material handles. Deleting the placement invalidates them.

The [evaluation loop](property-system.md#milestone-86-evaluation-performance) reuses pose and channel storage. Consumers that hold a value beyond the current sample should copy it. During a pause, live writes still update unkeyed channels and blends. When particle replay runs multiple simulation ticks, the Inspector receives the final pose even if the playhead stays at the same time. Changing the active clip at the same time releases channels that the new clip leaves unkeyed.

### Milestone 7 · Material and shader animation

1. Create a shader with a **Color** property named `Tint`. Connect the property to the Display color input and save. Create a material using that shader and give it a red tint with alpha 1.
2. Assign the same asset to two cubes using **Cube → Material**. You can also use the Material selector in a particle system's Renderer.
3. Add an Animation Player to one cube. Click **Edit clip**, create a new clip and choose **Add Property → Cube · Material · Tint** at frame 0. This keys the current RGBA values.
4. Turn on **Auto-key**. At frame 30, set R to 0 and B to 1 in the Inspector. Scrub to frame 15. With linear interpolation, the animated cube should have red and blue values of 0.5. The second cube stays red. Stop to restore both authored colors.
5. Rename the existing shader property to `SurfaceTint`, save the shader and reopen the clip. The existing track should show the new name and keep its keys. Deleting and recreating a property creates a new identity.

Exposed floats, two-, three- and four-component vectors and RGBA colors support individual channels, curve editing, nested clips and state machine mixing. Textures and samplers have no numeric tracks. A property must contribute to the shader output to affect the image. Alpha also depends on shader transparency settings.

The [material binding](../src/Animation/Material.ts) combines the renderer slot, shader ID, data type and stable property ID with the existing node address. Legacy fields use a deterministic ID based on their original name until saved. New fields receive UUIDs. A different shader or incompatible field leaves a missing track. Each animated cube or particle emitter uses separate uniforms and shares the shader pipeline and textures. All particles from one emitter use its current values. Preview and playback leave the saved material unchanged.

[Live parameters](property-system.md#milestone-84-compiled-material-bindings-and-live-parameters) supply unkeyed channels during scene playback, including while paused. A key masks writes to its channel until release. For example, if the clip keys alpha, a live RGBA write changes RGB immediately and its alpha appears when the player stops. Pinned clip preview uses authored values on unkeyed channels. Stopping the scene clears live overrides.

### Milestone 8 · Runtime playback and synchronization

1. Assign a saved clip to an Animation Player. Choose its alias under **Autoplay** and set **Speed** to a positive multiplier. Autoplay defaults to Off. Opening a scene leaves the players idle.
2. In the main **Scene** toolbar, press Play. Use the slider to seek, the step buttons to advance or rewind by 1/60 second and the speed menu to change the scene rate. A player at 2× in a scene at 0.5× advances one clip second per real second.
3. Use **Play in scene**, **Pause player** or **Stop player** in the Inspector for individual players. These session commands are remembered at their scene times for replay. Each expanded prefab instance has independent playback state. A nonlooping clip holds its last pose.
4. Use **Edit clip** or the Animation panel for isolated authoring. The main transport switches to **Clip** and follows the clip frame rate. Stop clip preview to return to the previous scene time and play state. Scene playback shows sampled values read-only in the Inspector.
5. **Stop scene** releases the overlays and clears session commands. Autoplay and player speed are scene properties with scene undo and redo. Removing an assigned autoplay clip clears its alias in the same edit.

Scene playback pauses on the final pose when all playing clips and terminal states finish and any particles have expired. Press Play again to replay from zero. Loops, possible state transitions and individually paused players keep the scene clock available. Scenes without an active player can still run shader time.

To check synchronization, give two cubes the same two-second Slide copy. Set autoplay on both, with speeds of 1× and 2×. At scene time 0.5 s they should show X values of 2.5 and 5. Pause just the second player, advance the scene and check that the first continues. Stop the scene to restore both authored poses.

The toolbar contains clip selection, preview, jump to start, step, play/pause, stop, time, snapping and loop. Below it, align a property tree with a scrollable time ruler and key rows. Group diamonds summarize the union of child key times. Dragging a group moves just the child keys at that time. Display an empty, outlined, or filled diamond for untracked, tracked, or keyed here, with corresponding accessible labels. Indicate partial groups separately.

| Mode | Inspector and viewport edits | Persistence |
| --- | --- | --- |
| Scene editing | Existing scene operations | Existing scene history and saves |
| Preview, paused | Stage local values on supported channels. A diamond commits them to the clip | Existing keys update immediately. Use a diamond to add a key |
| Preview, playing | Pause before beginning a property gesture | Playback alone saves nothing |
| Auto-key | Key changed channels at the playhead on gesture completion | One clip command per gesture |

Show staged values distinctly. Discard unkeyed values on seek, play, clip change or stop, with a visible hint while staged. Escape cancels an active gesture. Disable unrelated scene edits during Preview and provide a clear exit. Stop and release bindings on unpin, scene close, player removal or hierarchy replacement. Ignore late async responses for a previous selection.

### Milestone 9 · Animation events and sequencing

Open a clip in **Animation** and toggle **Sequence**. Move the playhead to the desired start time, then choose **+ Marker**, **+ Event** or **+ Nest clip**. Each item gets a row. Click its label to seek, drag it to retime, or scrub and choose **Move to playhead**. Named items support **Rename**. **Remove**, Delete and Backspace remove the selection. Changes share the clip's undo stack and autosave. Toggle **Sequence** again to return to property editing.

- Markers are navigation points. Events dispatch a named browser event and show the latest name in the transport or clip panel.
- A nested clip uses the same player and hierarchy as its parent. Its start time offsets its tracks and events. A nonlooping child releases its channels at its end so adjacent clips can hand off. If both end together, the final pose is visible at the parent's exact endpoint. A looping child repeats until the parent ends. All children restart on a parent loop.
- Different channels can run together. Simultaneous writes to the same channel show a warning. Scene playback releases that channel to its live value. Clip preview holds its authored value. Only the parent needs to be assigned to the player. The editor and server reject circular references. The server also rejects missing and cross-project assets.
- Forward playback delivers each event once as its time is crossed, including every loop crossed in a single frame. Playback from the beginning includes time zero. Pausing, stepping, scrubbing and particle reconstruction do not dispatch events. Preview events carry a flag so listeners can skip side effects.

Register actions in application code. For example, this handler runs a callback for a scene event named **Flash** and returns a cleanup function.

```ts
function onFlash(flash: () => void) {
  const handler = ({ detail }: WindowEventMap['animation-event']) => {
    if (!detail.preview && detail.name === 'Flash') flash();
  };
  window.addEventListener('animation-event', handler);
  return () => window.removeEventListener('animation-event', handler);
}
```

The detail also includes the originating player (when bound), clip ID, cue and elapsed time in the root clip's playback interval. See [Sequence.ts](../src/Animation/Sequence.ts).

To verify, create a four-second parent and nest a two-second nonlooping Slide at 0 and 2 seconds. Add **Flash** at 1 second in Slide. Playing the parent should show two slides and fire at seconds 1 and 3. Scrub backward across 3 and check that the handler stays silent until forward playback crosses 3 again.

### Milestone 10 · Blending and state machines

**Try a crossfade**

1. Add an Animation Player to a cube. Use **Save as copy** on the Slide and Bounce samples to make two project assets. Stop isolated clip preview.
2. In the Animation Player Inspector open **State machine…**. Choose Slide as the entry state's clip and name the state Slide. Use **+ State** to add Bounce. Each state can reference any saved clip in the project. Drag cards to arrange the graph.
3. Click Slide, then **Connect**, then Bounce. Leave **When** on **Clip ends** and set **Fade (s)** to 0.5. Keep **Run on scene play** checked, click **Save graph**, and press Play on the **Scene** toolbar.
4. Slide reaches X = 10 at 2 seconds. At 2.25 seconds the state readout shows Bounce at 50% fade. Scrubbing back to the same time should reproduce the same pose. Stop the scene to restore the cube.

**Parameters and conditions**

Open **Parameters**, add a parameter named Run with default 0, then select the Slide card. Switch the outgoing transition's **When** to Run and choose `> 0`. Connect Bounce back to Slide with `Run <= 0`. Save, play the scene, enter 1 in the Inspector's Run field and press Enter. Set it back to 0 to return. The live values belong to that player session. From code, use `playback.setParameter(player, 'Run', 1)` during scene playback.

- Solid arrows show automatic exits. A looping state with an automatic exit leaves after its first cycle. A nonlooping state with no exit holds its final pose. A fade lasts the specified number of player seconds. Zero switches immediately.
- Dashed arrows use numeric comparisons. Conditions are checked at startup, on parameter changes and at automatic exits. The first matching condition in the outgoing list wins. During a fade, changes wait for the fade to finish. Each input batch can trigger one transition, so reciprocal links cannot spin at the same time.
- The destination owns events when the transition begins. Outgoing end events are delivered once. Seeking and replaying simulation steps are silent. Seeking reuses recorded parameter changes. Editing a parameter in the past replaces later inputs in that run. Stopping the scene clears the session.
- **Run on scene play** takes priority over Autoplay. Uncheck it to keep the graph and restore single-clip playback. The Animation panel's Play button continues to preview an individual clip. **Save graph** commits a scene history edit including the layout. **Cancel** discards the draft. Edit inherited graphs in the prefab definition.

**Layers**

In **Layers**, choose **+ Layer**, a clip and a weight from 0 to 1. Each layer runs from player time zero, independently of state changes. The mixer applies layers from top to bottom. A 0.25 weight moves each keyed channel one quarter of the way from the current result toward that layer. Zero mutes the layer and its events. Use the arrows to reorder layers.

Crossfades interpolate continuous channels linearly, including unwrapped rotation axes. An axis keyed on only one side fades from or to its current live value. Activation switches at the midpoint and releases control if the winning state has no key. Layers leave unkeyed channels alone. Conflicting writes within one nested sequence or between independent players retain the existing conflict warning.

## Data contract

[Animation Player](../src/Animation/AnimationPlayer.ts) uses the shared [property wrappers](../src/Renderer/Properties/Property.ts) for Inspector edits and playback. Speed uses `PSNumber`. Clips, nullable autoplay and the optional state machine use typed `Property` fields. The saved descriptor contains plain values. Instance descriptors include only overridden fields, with `autoplay: null` meaning Off and an omitted autoplay field meaning inherit.

Use existing numeric resource IDs. Track and key IDs are persistent client-generated UUIDs so moving a key preserves selection and undo identity. These types describe the first wire format.

```ts
type PlayerProps = {
  clips: { alias: string, clipId: number }[]
  autoplay: string | null
  speed: number
  machine?: Machine
}

type ClipV1 = {
  schemaVersion: 1
  duration: number
  frameRate: number
  loop: boolean
  tracks: PropertyTrack[]
  sequence?: Array<{ id: string, time: number } & (
    | { kind: 'marker' | 'event', name: string }
    | { kind: 'clip', clipId: number }
  )>
}

type PropertyTrack = {
  id: string
  kind: 'property'
  target: {
    instancePath: number[]
    nodeId: number | null
    component: 'Transform' | 'Light' | 'Cube' | 'ParticleSystem'
    property: keyof typeof registry | MaterialKey
  }
  channels: Partial<Record<'x' | 'y' | 'z' | 'w', Key[]>>
}

type Key = {
  id: string
  time: number
  value: number
  interpolation: 'step' | 'linear' | 'cubic'
  tangent?: { mode: 'linked', slope: number } | { mode: 'broken', incoming: number, outgoing: number }
}
```

The optional [Machine](../src/Animation/Machine.ts) holds an entry state ID, enabled flag, positioned states, transitions, parameters and weighted layers. State and layer references use project clip IDs independently of the autoplay alias list. The server checks references, uniqueness, transition endpoints, conditions, weights and durations. Removing a graph releases its clip references.

The folder item owns the display name. Aliases are local to the player, so renaming an asset leaves autoplay intact. Require unique nonempty aliases, a valid autoplay alias or null, and finite positive speed. Default player props are empty clips, null autoplay and speed 1. Autoplay applies when starting scene playback, never on opening a scene for editing.

Use finite seconds and local scene units. Duration must be positive, frame rate a positive integer. Allow an empty clip. Omit empty channels and remove empty tracks. Reject duplicate IDs, duplicate object and property pairs, unsupported schema versions or properties, nonfinite values, and keys outside the inclusive clip range. Require increasing times within each channel. Canonicalize edit times to microseconds after snapping, including the duration boundary. Keep playback time continuous. Frame rate changes affect display and snapping only.

Inserting at an occupied time updates that key. Reject a drag that would collide with an unselected key or leave the clip. Keep the whole selection unchanged on failure. Reject shortening duration past the last key until the user moves or removes it.

## Binding and prefab identity

Use `instancePath: []` and `nodeId: null` for the player itself. This makes Slide portable without storing the original cube's ID. The [clip model](../src/Animation/Clip.ts) supports local translation, rotation and scale with independent X, Y and Z channels. Rotation follows the [renderer's Euler order](../src/Renderer/Drawables/SceneNodes/RenderNode.ts).

For descendants, store the ordered modifier node IDs crossed below the player, then the target tree node ID in its owning definition. Resolve within the expanded player subtree. Exclude the outer placement of the player. Two placements of the same nested prefab then have distinct paths even when their leaf ID matches. Use names only for display. Keep [existing override path IDs](../src/Scene/Types/SceneNode.ts) confined to prefab storage. Their XOR calculation loses path ordering.

Resolve once per instance and invalidate on hierarchy rebuild, component replacement or rebinding. Renaming and moves within the same instance boundary preserve IDs. When conversion, duplication or reparenting changes IDs or boundaries, use an explicit mapping if available. Otherwise keep the keys, mark the track unresolved and offer manual rebinding. Never silently match by name. Skip unresolved tracks while others play. Overlapping players report competing writers and release contested channels to live control. Other channels continue to play.

## Evaluation and rendering

Keep the sampler independent of React, MobX, HTTP and WebGPU. Given a clip and local time it returns channel values. Hold the nearest endpoint outside a channel's keyed span. At an exact key use its value. Between keys use the left key's interpolation, with stepped, linear or cubic segments. Cubic Bézier controls lie one third of the interval from each endpoint. Store slopes in local units per second. An omitted tangent selects automatic slopes. The graph and sampler share the same control values. Missing channels use live values during scene playback and authored values in clip preview. See [animation precedence](property-system.md#milestone-83-live-writes-and-animation-precedence). Sample absolute local values. To preserve a placement offset, animate a child beneath the placement root.

1. Advance the transport from the browser frame timestamp. Separate wall time for camera controls and diagnostics from playback time.
2. Map transport time to local clip time according to the playback mode. Explicit seeks sample immediately while paused and produce zero simulation delta. Step by one display frame. Clamp seeks to the inclusive range. Advancing playback wraps looping clips modulo duration. Nonlooping playback holds the end pose until Stop. Play from the end restarts at zero.
3. Compose live values and sampled channels in scene playback. In clip preview, compose authored values including prefab overrides, sampled channels, then staged edits. Store overlays per expanded node and channel. Clear stale contributions when keys disappear or bindings change.
4. Apply effective local transforms once per affected node before world matrices, particles, shadows and draw submission. Inspector, gizmos and rendering must read the same pose. On preview exit restore the suspended scene pose. On scene stop recompute from current authored values.
5. Keep serialization, prefab comparison and scene history on authored values. Never call scene setters or mutate observable component fields to sample a frame.

[Renderer.updateFrame](../src/Renderer/Renderer.ts) gives the [scene transport](../src/Animation/Playback.ts) a wall timestamp in milliseconds. Playback uses seconds internally. Each player keeps its own local time and speed. The renderer samples animation before propagating world transforms. Camera controls always use wall time.

[Particle simulation](../src/Animation/Simulation.ts) runs at 60 fixed ticks per second during playback and preview. Emitters use independent seeded random streams. Forward seeks advance through the intervening poses. Backward seeks restart from zero. Long seeks process up to 120 ticks per render frame and show **Simulating…** while catching up. The renderer updates camera-facing particle geometry separately, without consuming simulation randomness. Stopping returns emitters to ordinary live simulation.

The shader Time node uses the scene clock during scene playback and the clip playhead in isolated preview. Pause freezes it, and seeking sets it to the selected time. This uniform is shared across the viewport, so individual player speed affects keyed properties while Time follows the scene. Stopping both transports restores wall time.

## Storage and API

Follow the [project entry model](project-and-scene-elements.md). Add `animation-clip` to [ProjectItemType](../src/Project/Types/types.ts) and [server ItemType](../../game-server/app/Models/FolderItem.ts). Add a Lucid model and PostgreSQL migration for `animation_clips` with an integer primary key, project foreign key, JSONB descriptor, integer revision starting at 1 and timestamps. The [folder type migration](../../game-server/database/migrations/1732487084671_folder_item_types.ts) already drops the old check constraint. Verify it has run.

The clip API uses [the server API group](../../game-server/start/routes.ts). Validate payloads on both sides and require the destination folder to descend from the project's root folder.

| Request | Behavior |
| --- | --- |
| GET /api/projects/:projectId/animation-clips | Load all clips and their folder names across the project. |
| POST /api/animation-clips | Accept projectId, parentId, name and descriptor. Create the clip and folder item in one transaction using FolderItem.addFolderItem. Return both records with 201. |
| GET /api/animation-clips/:id | Return id, projectId, revision and descriptor. Return 404 for a missing clip. |
| PATCH /api/animation-clips/:id | Accept expectedRevision and the complete descriptor. Atomically replace only at that revision, increment it and return the saved record. Return 409 for stale edits and 422 for invalid data. |

Rename and move the folder entry through existing folder operations within the project. Both folder-item deletion and `DELETE /api/animation-clips/:id` check asset references and reject deletion of a referenced clip with 409. Removing a player or alias leaves the asset intact.

Add `AnimationPlayer` to [ComponentType](../src/Renderer/Types.ts), scene descriptors, [SceneObject construction and updates](../src/Scene/Types/SceneObject.ts), Inspector dispatch and scene history. Store PlayerProps in [Component.props](../../game-server/app/Models/Component.ts). Use existing component presence and update operations in [SceneObjectsController](../../game-server/app/Controllers/Http/SceneObjectsController.ts). Validate player references against the owning project on writes. Save the alias list and autoplay together. Undoing player assignment removes the reference only. Clip creation and player assignment are separate operations. If the latter fails, show the created asset and allow retry without duplicating it.

## History and recovery

Maintain one draft and undo stack per clip ID in the open project. Route shortcuts by editing context through [MainView](../src/MainView.tsx). While editing animation, including a keyed Inspector field, undo targets the pinned clip. Preserve native text undo and the existing scene shortcuts outside that context. Label the next action and disable it when its target is unavailable.

Commit one command per completed gesture, including multikey moves. Store affected keys before and after. Undo and redo resample the current time and enqueue a save. Selection, seeking and playback never enter history. Player settings belong to scene history.

Serialize saves per clip. Coalesce pending snapshots, acknowledge only the submitted generation and update the revision before sending the next snapshot. Never replace a newer draft with an older response. On failure retain the dirty draft and expose Retry. On conflict pause writes and offer Reload with discard confirmation or Save as Copy. After an ambiguous timeout fetch the current revision and compare the submitted payload before retrying. Warn before closing a project with unsaved changes. A missing asset disables its entry and offers reassignment.

## Delivery and verification

| Order | Deliverable | Acceptance check |
| --- | --- | --- |
| 1 | Pure sampler and transport | X keys 0 at 0 s and 10 at 2 s yield 5 at 1 s, or 0 for step. Exact end yields 10. Looping to 2.25 s yields 1.25. Repeated seeks agree at different render rates. |
| 2 | In-memory player and overlay | Two cubes share Slide at different times. Pausing one leaves the other independent. Stop restores distinct original poses. No one-frame lag or drift after repeated seeks. |
| 3 | Assets and component storage | Test transaction rollback, invalid channels, stale revisions, cross-project references, missing assets and failed assignment. Reopen a project and verify clip identity, player settings and keys. |
| 4 | Panel, Inspector and history | Complete the cube workflow above. Moving three keys produces one undo action. Undo and redo survive a pending save. A canceled drag produces no save. |
| 5 | Prefab and regression checks | Preview one of two instances, check the other stays at its authored pose, then stop. Neither gains an override. Save and reopen during a paused preview and verify authored transforms. Run the [scene history checks](scene-history-testing.md). |

Instrument the network after initial loads. Play, pause, scrub and stop must issue zero mutation requests. A committed key edit updates only the clip. Compare serialized scene descriptors, override indicators and scene undo labels before and after preview. Test camera navigation while paused, switching scenes during a clip fetch, and deleting the final key from a sampled channel.

## Design references

[Godot AnimationPlayer](https://docs.godotengine.org/en/stable/classes/class_animationplayer.html) and [track types](https://docs.godotengine.org/en/stable/tutorials/animation/animation_track_types.html) inform direct playback and track composition. Unity's [Animation Curves](https://docs.unity3d.com/6000.0/Documentation/Manual/animeditor-AnimationCurves.html) and [Preview and Record modes](https://docs.unity3d.com/6000.0/Documentation/Manual/animeditor-AnimatingAGameObject.html) inform the two editing views and explicit preview boundary.
