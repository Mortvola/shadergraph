# Game Restoration and Shared Runtime

**Planning draft · December 22, 2026** · [Rendering roadmap](rendering-system.md) · [Property system](property-system.md) · [Project and scene data](project-and-scene-elements.md)

Restore the tactical RPG in `../game` as the first standalone application built on shadergraph2 and game-server. An author should be able to change a character prefab, material, particle effect or camera in the editor, publish a revision and see it in the game without editing gameplay code. The same runtime should serve animation, simulation and other interactive applications.

**First proof of playability.** Launch a standalone browser build with the editor closed. Load a small authored arena, spawn a human and a goblin, take a turn, move around an obstacle, attack, let the opponent respond and finish the encounter. Restart without reloading the page. Repeat with a fixed random seed and compare the combat log. Use distinct primitive stand-ins until the original models are available.

## Start here

1. Inventory and preserve the local assets and representative party saves before cleaning, upgrading or moving the old project. Record what can be restored from a clean checkout.
2. Capture a small, deterministic rules test and an equivalent dynamic rendering workload for R9. Keep this independent of the obsolete server endpoint.
3. Trace one scene from server data through editor playback and identify the smallest reusable loading and rendering path. Prove that path in a standalone page before extracting more subsystems.

These are proposed work items. No asset backup, repository move, server migration or runtime extraction has been performed as part of this plan.

## Starting evidence

The review used `game` at `7da79d46`, `shadergraph2` at `568cdb6b` and `game-server` at `500bb97`. Paths to sibling repositories assume the existing checkout layout. The legacy client passed TypeScript checking. An end-to-end encounter remains unverified.

| Area | Existing behavior | Restoration decision |
| --- | --- | --- |
| [Game loop](../../game/src/Game.ts) and [participants](../../game/src/Participants.ts) | Prepares teams, rolls initiative, advances actors, awards XP and starts another encounter. Enemy generation uses party thresholds and goblin or kobold groups. | Preserve encounter rules. Separate simulation steps from rendering and asynchronous preparation. |
| [Characters](../../game/src/Character) and [dice](../../game/src/Dice.ts) | Twelve classes, ten race choices, equipment, spell slots, conditions, attacks and dozens of spells with varying completeness. | Establish tested behavior per feature. Keep rules and balance in the game. |
| [Actor decisions](../../game/src/Character/Actor.ts) and [path planner](../../game/src/Workers/PathPlanner.ts) | Automated opponents choose actions. A worker runs Jump Point Search on a 512 × 512 grid and handles terrain. Q-learning is disabled in the active actor. | Preserve the heuristic AI and pathfinder first. Keep training as a separate experiment. |
| [Scripts](../../game/src/Script) | Sequential and parallel operations drive movement, delays, projectiles and cleanup. | Preserve observable timing and ordering. Test against a simulation clock and cancellation. |
| [React UI](../../game/src/UserInterface/App.tsx) and [party storage](../../game/src/Character/CharacterStorage.ts) | Party editor, targeting, messages, action and status controls, browser storage. | Reuse the UI where practical. Route commands through the game session and separate player saves from authored content. |
| [Scene object manager](../../game/src/SceneObjectManager.ts) and [legacy renderer](../../game/src/Renderer) | Looks up objects by name and builds render nodes from models, particles, lights and decals. The renderer was copied into the game via Git subtree updates. | Keep the old implementation as a reference during migration. Replace its responsibilities incrementally with the shared runtime. |

### Recovery risks and defects

| Finding | Evidence and verification to add |
| --- | --- |
| Asset loading blocks spawning | The client requests `/game-objects-list` on port 3333. A local GET returned 404. The current [routes](../../game-server/start/routes.ts) expose `/api/scene-objects-list`, whose rows contain names. The old loader expects nested item records. Load the selected project's scene and dependencies through current APIs. Verify actual spawning with the legacy route unavailable. |
| Local art is outside Git | `../game/public/models/goblin.fbx`, `kobold.fbx` and `SoulerCoaster.fbx` exist locally and match the game's `/public` ignore rule. Inventory textures, sound, server uploads and older database backups too. Verify files, provenance, redistribution rights and hashes before import or publication. Test recovery in a separate location. |
| Party save fails on a fresh profile | Reproduced with empty storage. Restore returns one party while serialization reads two. Persist the player roster separately from generated opponents. Test empty, one-party, legacy two-party and malformed saves without overwriting the originals. |
| Incorrect saving throws | The second roll for advantage and disadvantage uses a d2. With inputs representing 11 and 19 the current results are 11 and 2. Test for 19 and 11 respectively, plus neutral rolls and modifiers. |
| Rules need confirmation | Initiative sorts low to high. XP is divided by total party size but awarded to included members, and the party record omits XP. Confirm intended initiative order, participation rules and progression before changing them. |
| Incomplete behavior and tests | Several spells contain TODOs. The existing App test still looks for the Create React App tutorial link. Inventory working, partial and unavailable actions. Replace the placeholder with rules, integration and playable encounter tests. |

Keep legacy saves and recovered assets intact. Use a new project for the arena and a separate save namespace for migration trials. Do not depend on a particular local database ID or silently map missing models to unrelated assets.

## Architecture

### Responsibilities

| Owner | Owns | Boundary |
| --- | --- | --- |
| shadergraph2 editor | Project browsing, scene and prefab editing, authoring validation, undo, saving, preview controls and publication | Builds or loads a runtime session. Translates explicit authoring edits into changes to the preview. |
| Shared browser runtime | Resolved scene instances, transforms, animation, cameras, rendering, particles, live properties, resource ownership, clocks and lifecycle | Takes a content provider, viewport and host services. Can run without the editor UI, authoring store, undo stack or database client. |
| game-server | Authored projects, scenes, asset files and revisions, access control and any required publication endpoints | Supplies versioned content. Keep gameplay state changes off the authoring API. |
| game | Encounters, characters, combat rules, AI, game-specific navigation policy, UI and player progression | Issues commands and consumes runtime events through public APIs. Owns the mapping from gameplay identities to authored content. |

### Repository and dependency strategy

Start with the three existing repositories. Define a public runtime entry point in shadergraph2 and build a consumable package from it. During development test a locally built package in the game and use the same runtime source for editor preview. Verify a packed, versioned dependency in a clean game build to catch accidental imports from sibling directories. Keep one renderer implementation and a single owner for GPU resources per session.

G1 should decide package location, release tooling and supported versions after examining the import graph. A monorepo, a fourth repository and a rewrite of the React UI are unnecessary prerequisites. Track runtime API versions separately from content schema versions. Test the editor and game against the same candidate release before retiring the embedded renderer.

### Loading and publication

1. Select an entry scene and output camera. In development, load the selected revision through an adapter for the current server. The [editor scene implementation](../src/Scene/Types/Scene.ts) imports the store and HTTP client, so using it directly would carry authoring dependencies into the player.
2. Resolve prefab inheritance, overrides, references and dependencies at load or publication time. Preserve [scene object reference semantics](../src/Scene/SceneObjectReference.ts) across nested instances. Give spawned objects session-local identities. Never modify an authored prefab to change a live instance.
3. Produce a versioned manifest with the entry scene, asset identities, revisions or content hashes, required runtime capabilities and script entry points. Validate missing dependencies, incompatible versions and unsupported types before replacing a working release. Specify which steps run in the client, build tool or server in G1.
4. Support a published build served independently of the editor. A read-only server provider is sufficient for the first development proof. Verify a deployable snapshot with no authoring API dependency before release. Retain the prior manifest and compatible runtime for rollback.

Map legacy names such as `Human`, `Goblin`, `Kobold`, `Shot`, `magic-missile`, `Grease`, `Guiding Shot` and `SoulerCoaster` to explicit project assets or prefabs. Track source, import settings, scale, pivot, orientation, materials, dependencies, replacement status and fallback for each. Rename an asset in the editor and verify that existing bindings survive.

### Runtime state and scripts

Follow the [property isolation rules](property-system.md#preview-play-and-scripting). Build on existing [transform](../src/Renderer/TransformRuntime.ts), [mesh](../src/Renderer/MeshRuntime.ts), [camera](../src/Renderer/CameraRuntime.ts) and [playback](../src/Animation/Playback.ts) code. Reuse the [animation](animation-system.md), [camera](camera-system.md) and [geometry](mesh-and-geometry.md) contracts.

- Resolve handles once. A script reads its own writes immediately. Mark only affected transforms, materials, GPU buffers or render passes dirty. Avoid prefab traversal, reactive authoring reads, HTTP requests and history work in the frame loop.
- Separate a simulation tick from presentation. Define ordering for input, worker results, rules, movement, animation, events and drawing. Specify pause, time scaling, long frames, script versus animation ownership and destruction during dispatch. Keep seeded random decisions and combat results independent of frame rate.
- Use TypeScript compiled to JavaScript as the first candidate. Begin with trusted, application-bundled modules. Keep the host API usable from other languages that compile to JavaScript. A script component references a registered behavior and typed configuration, with local state per instance. Define error reporting, cancellation, disposal and event unsubscription. Loading arbitrary uploaded code requires a separate trust and isolation design.
- Test [Magic Missile](../../game/src/Character/Actions/Spells/MagicMissile.ts) as the concurrency example. Spawn multiple projectiles, follow independent paths, resolve each hit exactly once and release every effect. Define what happens if a target disappears, the player pauses, the encounter ends or the scene unloads. Simulation delays must respect pause.
- On stopping preview discard live state. On restarting the game release workers, event handlers, transient objects and owned GPU resources. Player saves are explicit game operations. Automated tests should run core rules without a canvas or GPU.

## R9 — Performance work before and during restoration

The [R9.9 review](rendering-r9.9.md) hands off the renderer comparison, [frozen samples](../tests/performance/rendering-r9.9.samples.json.gz) and [measurement contract](rendering-r9.md#measurement-contract). Keep the [R8.6 room](rendering-r8.6.md) and [property benchmarks](property-benchmarks.md) as controls. Run `npm run test:r9-review` to validate the archived comparison. Use the [live commands](rendering-r9.9.md#reproduction) before comparing a new player build.

### Runtime acceptance checks

- **G1** owns the deterministic rules fixture. Carry over the [seed 9101 model and load definitions](../tests/performance/arena-model.mjs), [arena renderer](../tests/performance/fixture-arena.mjs) and [replay checks](../tests/performance/fixture-checks.mjs). Preserve 60 Hz ticks, 30/60/144 Hz replay, event order, actor positions, hit counts, particle and projectile lifetimes, and material isolation. Keep this synthetic control separate from actual game rules.
- **During extraction** repeat the 1400 × 1050 controls and identical workloads with both editor and standalone hosts. Keep one priming frame, 120 warmups and 600 measured intervals. Mark renderer revision and asset fingerprints. Retain queue drain, late streaks, draw and upload counts, separate GPU pass times and runs without instrumentation. Use repeated identical controls and reversed pairs before claiming timing changes.
- **When navigation and scripts arrive**, replace the simulated input, replanning, delayed replies and asset completion in a separate integration test. Exercise cancellation, removed actors, scene replacement and restart with outstanding requests. Compare live buffers, listeners, worker tasks, caches, weak references and post-collection memory after queue retirement. Recheck authored state, save traffic and undo isolation. The synthetic arena omits actual workers, character animation, streaming, networking and UI.
- **G11** repeats these checks on the shipped player and records all misses and rollback criteria. Target 5 ms host and 16.67 ms GPU p95 for the room and normal encounter. Use provisional stress limits of 10 ms and 33.33 ms. Report overload separately. Keep the unresolved room GPU costs, automatic exposure cuts and bright baked-light outliers in the release review. Repeat on a second adapter before generalizing.

| Workload | What it should expose |
| --- | --- |
| Resting arena and repeated camera moves | Unnecessary property evaluation, uploads, shadow work and camera-dependent costs |
| Independent actor movement around fixed geometry | Transform propagation, static shadow reuse, picking and batch stability |
| Concurrent projectiles, spell particles and temporary lights | Spawn and disposal costs, material isolation, GPU uploads and transient memory |
| Automated turns and replanning | Worker latency, main-thread stalls, stale results and simulation throughput |
| Repeated encounter and scene restarts | Retained objects, workers, listeners, GPU allocations and cache growth |

Start small with one actor per side and scale actor and effect counts independently. Record device, browser, resolution, seed, counts, lighting, revisions and motion. Separate cold load, edits, capture and first use from warmed playback. Run both orders and use longer interleaved measurements for suspected regressions. Report host, GPU and frame interval median and p95, late frames, shadow and lighting passes, draws, batches, uploads and memory. Retain the 5 ms host and 16.67 ms GPU p95 targets for the existing reference workload. Keep the [R9.1 dynamic baseline](rendering-r9.1.md#arena) alongside future game workloads.

R8.6 found that static shadow reuse cut moving-table draws from 1,168 to 375 without reliably meeting timing targets. Measure before changing static flags or enabling optional effects. Keep diagnostic readbacks outside ordinary playback. Architecture and recovery work can proceed while performance investigations remain open.

## Proposed milestones

Each milestone should leave a runnable demonstration or repeatable check. Keep the old game available as a reference until replacement coverage is demonstrated.

| Milestone | Deliverable | Acceptance check |
| --- | --- | --- |
| [ ] G1 — Runtime architecture and recovery | Dependency map, asset inventory, behavior matrix, versioning decisions and deterministic rules fixture | Restore a representative asset and party fixture in isolation. Trace a scene to its drawable and identify each editor dependency. Record the R9 scenario and missing assets. |
| [ ] G2 — Extract the shared runtime | Public package, host interfaces, lifecycle and dependency checks | A clean standalone page imports the packed runtime, draws a primitive, resizes and disposes it. No editor store, Inspector, history or server startup enters the bundle. Editor rendering regressions pass. |
| [ ] G3 — Standalone project loading | Read-only provider, entry scene, camera, manifest and validation | The game opens the authored arena with the editor closed. Compare a fixed frame with editor Output. A missing asset gives a useful diagnostic. Publishing a material edit changes the next load without a game code change. |
| [ ] G4 — Runtime instances | Spawn, parent, query, modify and destroy prefab instances | Spawn two copies and change one transform and material independently. Destroy and respawn repeatedly. Check stale handles, resource release, unchanged source data and empty undo history. |
| [ ] G5 — Scripts and behavior | Trusted TypeScript behavior modules, typed configuration, lifecycle, events and cancellable sequencing | Run the same behavior in preview and standalone. Verify pause, parallel operations, failure cleanup, per-instance state and immediate readback without persistence. |
| [ ] G6 — Input and spatial queries | Action bindings, pointer targeting, camera controls, collision and navigation interfaces | Select an actor and valid destination, reject blocked movement, restore focus after UI interaction and reject obsolete worker responses. |
| [ ] G7 — Character presentation | Character prefab bindings, imported models, materials and animation requirements | Load a player, goblin and kobold with correct scale, facing, selection and independent poses. Record any missing rigs or clips and scope skeletal support against real assets. |
| [ ] G8 — Movement and turns | Party setup, initiative, worker pathfinding, movement budget and automated opponent | Replay a seeded encounter through player and enemy turns. Restart mid-path without a late callback affecting the next encounter. |
| [ ] G9 — Combat and effects | Attacks, saves, damage, conditions, spells, death and encounter outcome | Complete the first playable encounter above. Verify melee, ranged, healing and multi-projectile examples against rules tests. Match outcomes at multiple frame rates. |
| [ ] G10 — UI, audio and saves | Party editor, action and status UI, messages, sound and versioned player saves | Create, save, reopen and continue a party with equipment, spells and XP intact. Migrate a legacy save without losing the original. Verify audio cleanup and UI focus. |
| [ ] G11 — Integration and release | Standalone distribution, compatibility tests, performance comparison and rollback | Launch a published snapshot on a clean machine with the editor and authoring API offline. Replay the encounter, check resource lifetime and project fingerprints, compare R9 budgets and demonstrate rollback. |

## Decisions to settle as evidence arrives

- **G1** — Which asset sources are recoverable, which rules are intentional, and which parts of scene resolution can be shared without loading editor state?
- **G2–G3** — Where should the package live, who builds published snapshots, and which content and runtime versions must interoperate?
- **G4–G5** — How should animation and script writes to the same property interact? Which script capabilities should be available to project authors?
- **G6–G7** — Which movement and collision primitives belong in the runtime? Do the recovered models require skinning, imported clips or a different asset pipeline?
- **G9–G11** — Which legacy actions are required for the first release, and which partial features can remain experimental?

Multiplayer, reinforcement learning, a general-purpose physics engine and a replacement UI toolkit are outside the first playable encounter. Revisit each when a demonstrated requirement warrants it.
