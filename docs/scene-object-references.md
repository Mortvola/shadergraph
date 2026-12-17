# Scene object references

**C3.1.0 audit completed December 17, 2026.** Baseline editor `f08c941` and sibling game-server `86e5302`. This is a design and code audit. Open-scene tracking is implemented. Saved camera selection and persistent remapping are still planned. See the [camera roadmap](camera-system.md#c3) and [animation binding rules](animation-system.md).

## C3.1.1 implementation

The [shared resolver](../src/Scene/SceneObjectReference.ts) uses the same serialized addresses as existing clips. Use `referenceFor(root, target)` for a known placement. It returns `undefined` for a detached or out-of-scope target. Build `new SceneReferenceIndex(descendants(root, false))` once per hierarchy snapshot and call `resolve(reference)` to distinguish resolved, invalid, missing and ambiguous addresses. Rebuild after structural changes. Resolve the object before testing component availability.

[Playback](../src/Animation/Playback.ts) validates addresses during compilation, caches the index per player on demand and skips ambiguous tracks. Self-only tracks bypass the index. The [animation editor](../src/AnimationEditor/AnimationDock.tsx) excludes conflicting placements from binding choices.

Run `node --test tests/animation-*.test.mjs tests/scene-object-reference.test.mjs` for clip compatibility and resolver cases. The scene-history suite also checks the address after conversion and replay, plus paused playback when a duplicate appears and disappears.

## Open-scene remapping

**C3.1.2 completed December 17, 2026.** [Scene](../src/Scene/Types/Scene.ts) invokes the [reference remapper](../src/Scene/ReferenceRemapper.ts) after successful structural edits. An authoring consumer registers before the edit using `scene.references.track([root], address)`. Read `handle.current.status` and use `handle.current.address` only when resolved. Dispose the handle when its owner stops using it. Leaving the expanded tree clears registrations.

- Moving a branch preserves the live root and target. The tracker recomputes their relative address, including added objects under prefab interiors. Leaving the root's scope reports missing. Moving back can recover the same live object.
- Conversion replaces expanded nodes. The server's deleted row list identifies which definition IDs and nested modifier IDs to translate. Resolve within the replacement subtree, check scene object identity and recompute relative to the new owner. This also works when conversion produces no undo token.
- Deletion suspends affected roots and targets. Only a restore with the matching history token, relative address and scene object ID can reconnect them. Without a token, deletion permanently invalidates the handle. Replay uses the existing scene history step. Rejected writes leave registrations unchanged.
- For shared values, pass all consumer roots in one registration. Disagreement reports conflict and keeps the previous address. Missing and ambiguous references also withhold updates. Registration does not discover consumers in other scenes. Project clips remain unchanged until the complete consumer set can be verified.
- This is an in-memory authoring API. There are no new database writes, history entries or frame callbacks. C3.1.3 covers persistent owners in unopened scenes and C3.2 introduces the saved camera owner.

## Decision

Keep the ordered address relative to an explicit root. For a saved default camera the root is the scene. For an animation track it is the player. Preserve the existing prefab override encoding. Repair changes in address as part of the structural write. Start with the existing reverse prefab graph for closed scenes. A separate reference index can wait until measurements or another reference owner justify it.

### What conversion actually does

Suppose a scene contains two placements A and B of Vehicle. The default camera is on node 42 in B. In the Vehicle definition, convert the ordinary subtree containing that camera into a prefab with modifier 300.

| Consumer | Before | After |
| --- | --- | --- |
| Scene default in B | `([B], 42)` | `([B, 300], 262)` |
| Player on Vehicle | `([], 42)` | `([300], 262)` |
| Player on the camera targeting itself | `([], null)` | `([], null)` |
| Existing override relative to B | `42` | `300 ^ 262 = 42` |

The server's `app/Models/TreeUtils.ts` function `createPrefab` changes every traversed row's ID to `oldId ^ modifierId`, moves it to the new definition, rewrites ordinary parent links and moves modification records keyed by those rows. The scene object ID survives. XOR cancels the extra boundary for the outer override. The ordered address changes in **both** fields. A player inside the converted subtree may also need a new descendant ID even though the new boundary is above its root. Preserve B throughout. Looking up the surviving scene object alone also finds A.

## C3.1.0 baseline guarantees

[SceneNode](../src/Scene/Types/SceneNode.ts) uses the modifier's ID and scene for edits at an instance root. [Binding traversal](../src/Animation/Bindings.ts) uses the expanded definition node and includes the target's own modifier when crossing into it below the root. The root has the reserved self address. [Clip keys](../src/Animation/Clip.ts) preserve path order. Names and ordinary parent IDs play no part.

| Operation | Current identity behavior | Required treatment |
| --- | --- | --- |
| Rename, change a property, apply or revert a value override | Tree IDs and placement chain survive. | Keep the reference. Ignore display labels. |
| Disable an ancestor or remove Camera | The object remains addressable. | Distinguish inactive and missing component from missing object. Recheck on restoration. |
| Add an ordinary child or place a prefab, including a nested placement | New row or modifier. Repeated placements share definition IDs. | Preserve existing addresses. Resolve the new occurrence independently. |
| Move an ordinary node or whole instance between ordinary parents | Row and modifier IDs survive. | Preserve if the chain and root scope survive. A target moved outside its player becomes unresolved. |
| Attach, detach or move between prefab interiors | A locally owned row can keep its ID while its visible ancestors change. The server updates parent or modification `addedNodes` membership. | Recompute addresses for affected descendants, including locally attached branches. Compare full chains even when the leaf ID is unchanged. |
| Move inherited content | Direct reparent requires `isTopLevel` and a parent. Editing the source definition can affect every containing scene. | Propagate through enclosing placements. Respect cycle, stale parent and ambiguous attachment checks. |
| Convert to prefab | See example. Conversion follows stored parent links. Attached children are separate relationships. | Capture actual row correspondence and compare expanded occurrences. Verify attachments and nested modifiers explicitly before promising coverage. |
| Delete subtree or placement | Removes target occurrences. Server protects externally attached children. Only eligible snapshots support replay. | Invalidate exactly those occurrences. Restore their references with the original IDs on eligible undo. Never select a sibling. |
| Duplicate subtree, unpack, replace prefab, apply structural overrides | No complete general workflow found. Placing the same asset again and undoing conversion have narrower semantics. | Future duplication should retarget internal references within the copy and preserve external ones. Other operations need explicit correspondence. |

### Existing gaps and evidence

- [Playback](../src/Animation/Playback.ts) builds a Map from address pairs. Duplicate keys would select the last entry. Reject ambiguity before filtering by component. Keep the self-only fast path.
- Rebuilding playback bindings cannot repair a stale serialized key. Server `app/services/AnimationClips.ts` validates address shape and duplicate tracks. A project clip has a revision and descriptor, with no fixed player root. Never rewrite a shared clip solely because one player moved. Require equivalent mappings across consumers or preserve keys and offer explicit rebinding. Include inherited and overridden player assignments in that analysis.
- [Scene history](../src/Scene/Types/Scene.ts) records conversion only with a conversion token. Server `app/Models/PrefabConversionHistory.ts` requires an eligible ordinary subtree without an ancestor attachment. Undo checks definition changes and other uses. Redo reuses generated IDs. `SubtreeHistory.ts` also restricts placement and deletion snapshots. Some successful writes clear redo without adding an undo entry. Remapping must cover these writes too.
- The legacy [connection override action](../src/Inspector/OverrideConnection.tsx) calls `applyConnectionOverride` with a different payload from reparent. Server `app/Validators/scene_node.ts` requires modifier and path fields, and `TreeNodesController.patch` only reparents with a previous parent. Treat this as a separate repair item. The value override flow cannot establish structural correspondence.
- Server `TreeUtils.getUniqueId` chooses random integers. Undo checks for occupied IDs, but a deleted ID is not permanently reserved. For deletion, keep an explicit broken reference with its previous address or clear it with an undo snapshot. A stale key alone cannot prove continuity if reused.

## Proposed write and recovery protocol

1. Flush pending authoring edits. In the existing server hierarchy transaction, validate the expected parent or history token and lock affected owners in deterministic order. Resolve affected saved references against the before state, including the identity of each enclosing placement.
2. Record old and new row IDs during the operation. Derive each new address relative to its own surviving root. Follow attachments as well as ordinary children. Validate unique correspondence and component requirements. Preserve unresolved data for repair when correspondence is absent. Never infer a replacement from a name, matching leaf or first enabled camera.
3. Persist hierarchy and dependent reference changes atomically. Include owner, expected value or revision, and before/after reference values in history. Reject conflicting writes and roll back together. Undo and redo must respect later changes in another scene. Return changed owners to invalidate loaded views and cached bindings.
4. For recovery on load, use only verified persisted correspondence if available. Otherwise report missing or ambiguous and offer explicit repair. Loading and runtime resolution must never silently rewrite assets. No redirect ledger is required for the initial atomic design.
5. Resolve on load and relevant structural or component changes. Keep direct live handles for rendering and sampling. Runtime switching and preview remain independent of the saved default, history and database.

### Closed scenes and indexing

Reuse the reverse walk in server `TreeUtils.protectExternalAttachments`. Query `tree_nodes.root_scene_id` for each changed definition, then follow the owning scenes transitively. Deduplicate scene queries while retaining every distinct placement chain. Read the single proposed default per candidate scene, including the edited scene itself. Resolve only affected references. The existing walk protects deletion and does not yet remap anything.

This covers scene-owned defaults without loading other editors. It does not enumerate project clips or arbitrary future script properties. Measure owner count, query plans for reverse edges, transaction time and lock contention on deep and wide graphs. Check ordinary SQL indexes first. Consider a maintained dependency table if consumer discovery or scans become expensive.

## Verification

C3.1.2 passed 153 [scene-history tests](../tests/scene-history/scene-history.test.cjs) and 64 animation and [reference tests](../tests/scene-object-reference.test.mjs). These cover attached children through history, conversion from scene, player and self roots, rejected replay, nested conversion without a history token, consumer disagreement, scope changes and ID reuse. A reload check resolves the in-memory candidate against the reopened tree. It does not exercise persistence of that candidate.

Before shipping persistence, test two placements of a nested prefab with B selected. Close the containing scene, change the definition, reopen, and verify B through conversion, undo, redo and reload. Repeat with an attached child, a player inside the conversion, a shared clip, and a target moved outside player scope. Cover deletion and ID reuse, same-name replacements, disabled ancestors, component removal, rejected writes, stale history and duplicate keys. Verify no per-frame tree walks or authoring calls.
