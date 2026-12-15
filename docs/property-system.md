# Property system design and migration plan

**Status — Proposed.** The ten milestones below track the property redesign independently of the [animation milestones](animation-system.md). Scripting is a design requirement for the runtime API. Choosing a language and building a script host are future work.

**Runtime performance is the first constraint.** Resolve inheritance when authored data changes. Give rendering, simulation, animation and scripts direct access to live component state. A runtime write can invalidate a matrix or a GPU buffer, but it must never create a prefab override, save to the database or change either undo or redo history.

## A concrete example

A particle prefab emits 100 particles per second. A derived prefab sets the rate to 200. One scene placement overrides it to 300.

1. Resolve the placement once and initialize its emitter with the number 300. Another placement without that override starts at 200.
2. During play, a script sets the first emitter's rate to 500. Simulation reads 500 directly. The second emitter stays at 200.
3. Stop play. The first emitter returns to 300. Its override, the prefab assets and the editor's history are unchanged.
4. In edit mode, click the blue **Emission Rate** label and revert the override. The emitter now uses 200. Changing the derived prefab to 250 updates both placements. Undoing those two edits restores the original 300 and 200.

Use this scenario as an integration test across authoring, play, inheritance and history. A test harness can stand in for a script before a language is selected.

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

Build one authoring API on the existing [scene operations](../src/Scene/Types/Scene.ts). Keep the existing scene format, history grouping, persistence queue and failure recovery wherever possible. The following calls illustrate the intended interface.

```ts
const edit = editor.properties.begin(target, Light.color)
edit.preview(rgb)
edit.commit() // One undoable edit for the whole gesture
```

- Resolve the target placement and field, validate the value and capture an independent before-state. Preview updates the display without saving. Cancel restores the original state.
- Commit records the actual change, updates affected instances and persists through the existing scene commands. A failed save must preserve newer edits and restore consistent authored and displayed values.
- Use explicit apply and revert commands behind the existing blue label menu. Applying to an intermediate prefab must preserve unrelated overrides. Reverting removes the local field, allowing future parent changes through.
- Preserve distinctions between missing, zero, false and explicit null. For example, missing autoplay inherits and null means Off. Decide and test whether setting a value equal to its parent pins that value before migrating each existing behavior.
- MobX can refresh the Inspector. Only explicit authoring commands may initiate persistence. Recording a take writes through the animation editor's explicit recording workflow. Sampling a clip never records an edit.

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
| Animation preview or scrub | Sample temporary values | None. Stopping reveals the authored pose. |
| Enter play | Initialize isolated state from effective authored values | None |
| Script, animation, simulation or play-mode Inspector write | Change only the live instance | None |
| Exit play | Discard live changes and restore the current authored scene | None |

Keep the existing [animation preview behavior](animation-system.md). During play, a script must be able to read its own writes immediately. A future **Apply Runtime Changes** action could copy selected values through an explicit editor transaction. Automatic copying on exit would violate isolation.

**Proposed frame order** — input → script update → animation → script late update → simulation → flush dirty rendering state → render. For a field written by multiple stages, the last write wins. An animation can therefore replace an update write, and late update can adjust the sampled result. Define and test what happens when a track releases a field during play, including whether an earlier script value should resume. Avoid retaining a stack of writers on every field.

**Language choice remains open.** TypeScript is the leading candidate for typed component access, autocomplete and compilation to browser JavaScript. Keep the API usable from other languages that compile to JavaScript. A future script might read and change the same emitter like this.

```ts
const rate = emitter.emissionRate
emitter.emissionRate = rate * 2
```

Expose runtime handles with explicit read and write capabilities. Keep editor and database objects outside that API. Allow script-defined fields to register stable IDs, types, defaults and optional Inspector ranges so they can participate in serialization, inheritance, animation and history. Generate declarations and discovery data from definitions where useful.

Before selecting a host, evaluate project trust, access to browser resources, runaway code, exception recovery, debugging, hot reload and the cost of crossing an isolation boundary. JavaScript compilation alone provides no isolation. Prototype representative reads and writes in the candidate host before committing to the interface.

## Migration milestones

Keep the editor usable after each milestone. Migrate one component at a time through adapters and remove its old write path once tests cover the replacement.

| Done | Milestone | Completion check |
| --- | --- | --- |
| [ ] | 1. Establish correctness and performance baselines | Record the workloads below. Reproduce and fix inherited Light persistence. Cover descriptor aliasing and establish consistent zero-scale handling. |
| [ ] | 2. Separate authored and runtime state | Demonstrate the two-placement example with a small runtime fixture. Verify isolation, restoration and zero persistence or history changes. |
| [ ] | 3. Define typed fields | Round-trip existing descriptors, including absent and nullable values. Register a sample user-defined field without adding component-specific editor logic. |
| [ ] | 4. Unify editing | Exercise preview, cancel, commit, undo, redo and failed saves through the same API. A completed drag produces one history entry. |
| [ ] | 5. Centralize inheritance | Verify nested apply, revert, propagation, equal-value policy and sibling independence after reopening. Runtime reads perform no inheritance work. |
| [ ] | 6. Migrate built-in components | Move Light first, then Cube, Transform and Animation Player. Verify existing scenes, override menus and runtime invalidation for each. |
| [ ] | 7. Migrate particles | Remove observable reads from particle loops. Compare seeded output, frame cost, allocation and memory with the baseline. |
| [ ] | 8. Bind animation and materials | Reuse resolved destinations, invalidate stale bindings and verify script-like writes alongside playback without saves or history changes. |
| [ ] | 9. Generate common Inspector controls | Use shared definitions for common fields, retain custom controls and verify override and recording behavior. |
| [ ] | 10. Remove legacy paths and verify | Remove redundant reactions and persistence routes. Check runtime dependencies, rerun correctness tests and publish before/after measurements. |

## First milestone and performance checks

Start with the real [Light Inspector](../src/Inspector/Light.tsx) and [SceneObject](../src/Scene/Types/SceneObject.ts) wiring. An in-memory probe of an inherited color edit submitted a name write instead of a Light override. Assert that only the edited Light field is saved, then reload, undo and revert. Include a sibling instance and a later parent change to catch accidental full-component overrides.

Add regression tests for mutable [property descriptors](../src/Renderer/Properties/Property.ts) and zero scale on initial load versus inheritance rebuild. Extend the [scene history tests](scene-history-testing.md) with real component wiring so test doubles cannot hide routing errors.

Measure production builds on the same browser, hardware, scene, seed and camera path. Warm up first, repeat runs and record variability. Suggested starting workloads are a static scene, deeply nested prefab instances, 10,000 active particles, many simultaneous animation tracks and a burst of repeated script-like writes. Track initialization time and retained memory separately from steady-state CPU frame time, median and 95th percentile, allocations and garbage collection.

Instrument persistence calls, history changes, inheritance resolutions, binding lookups and GPU uploads. Require zero authoring side effects during play, zero inheritance walks in frame loops and zero allocations for ordinary scalar reads. Compare against direct field access and the existing implementation. Set numerical regression budgets from measured baselines before migration. No performance results are claimed yet.
