# Shadergraph2 and Game Server To Dos

The feature backlog is listed in priority order. The network investigation depends on capturing the recurring traffic.

## Ranked feature backlog

- [ ] **1. Combine the editor and server repositories.** Preserve both Git histories, keep Vite and AdonisJS as separate packages, and add a root development command. Keep the current deployment process for the initial migration.

- [ ] **2. Preview playback controls.** Add pause, restart, and scrubbing. Use the same preview time for inline and main previews.

- [ ] **3. Quad and editable text previews.** Add a front-facing quad first, then editable sample text at several sizes for testing font shaders.

- [ ] **4. Help for value and property nodes.** Add short descriptions for Float, Vector, and Property using the existing node help UI.

- [ ] **5. Scene revision history.** Start with project-level snapshots and restore. Evaluate branching once the restore workflow is in use.

## Conditional network investigation

- [ ] Capture a recurring request’s URL, status, and initiator alongside the browser and Vite logs. Prioritize a retry cooldown if the capture confirms repeated failed texture requests. If source modules are repeatedly requested, use the Vite logs to identify what triggers hot updates or full reloads.

## Unranked proposals

- [Camera system and milestones C1–C10](camera-system.md) covers viewport navigation, scene cameras, runtime rendering and camera animation.
- [Mesh and Geometry milestones M1–M6](mesh-and-geometry.md) cover reusable geometry, beveled boxes, rotational shapes and The Music Room comparison.
- **Spot lights.** Add a cone-shaped light with configurable inner and outer angles, range, and shadow casting. Use the scene node’s transform to aim it.
- **Light-emitting particles.** Let selected particles carry real-time point lights that illuminate nearby surfaces. Configure the fraction of particles that carry lights and cap the number of active lights per emitter.
- **Reusable shader subgraphs.** Define a group of shader nodes with named, typed inputs and outputs, then use it as a node in other shader graphs. Start with shared subgraph assets and detect circular references.
- Vertex-stage authoring for shader graphs, starting with mesh displacement and normals.
- Port the Waves ocean simulation and water shader to WebGPU.

## Particle simulation

Completed in [milestone 7.0](property-system.md#milestone-70--particle-simulation-behavior). Preserve these decisions through the runtime migration.

- [x] Sample burst counts at the scheduled time in each loop.
- [x] Apply Speed Modifier to physical velocity without repeated damping.
- [x] Round fractional burst counts to the nearest integer before applying capacity.
- [x] Keep per-particle random factors stable across lifetime samples and seeded replay.
- [x] Resolve plane contact and advance through the remaining step.
- [x] Emit throughout a centered unit Box along local +Y.
- [x] Derive the collision radius from all three starting size axes.

## Property system follow-up

Track [remaining technical debt after milestone 8.7](property-system.md#remaining-technical-debt) in the migration plan. The [property and particle timing checks](property-benchmarks.md#outstanding-timing-checks) remain open for final performance sign-off.

## Renderer performance follow-up

Safari 26.5.2 measurements used a fixed camera and a 2080 × 1412 viewport at 100% render scale.

- **Point shadows.** Shadow Tests held about 60 viewport FPS with an 18 ms p95 submission interval for zero, two, and four casters. Median GPU frame time was 6.4 ms with zero casters, 6.4–6.6 ms with two cached casters, and 9.2–9.5 ms with four. Moving one light rebuilt only its cubemap (1.1 ms median, 1.8 ms p95), and the other three stayed cached. Keep two slots as the default and four as an opt-in.
- **Bloom.** In Fountains, a temporary half-resolution blur lowered median GPU frame time from 6.6 ms to 5.6 ms. Both modes held about 60 viewport FPS with a 19 ms p95 submission interval. Revisit half-resolution bloom when a heavier glow scene shows a frame-pacing benefit.

## Completed

- [x] **Normalize particle values.** [Milestone 3.6](property-system.md#milestone-36--descriptor-cleanup) migrates scalar descriptors and negative rates in components and prefab overrides.
- [x] **P1. Correct particle curve sampling.** [Milestone 3.5](property-system.md#milestone-35--particle-value-correctness) fixes Lifetime timing and supports editing and sampling two curves for scalar and vector properties.
- [x] **P1. Correct particle burst scheduling.** [Milestone 3.4](property-system.md#milestone-34--burst-correctness) guards against invalid intervals and handles delayed cycles, loop boundaries and seeded probability.
- [x] **P1. Await particle burst emissions.** Burst emissions start concurrently and settle before a failure is reported. (`8d2456a`)
- [x] **P1. Fix token refresh promise handling.** The shared refresh promise clears after success or failure. (`849d0d1`)
- [x] **P1. Await prefab hierarchy creation.** The client waits for the replacement node and reports creation or rebuild failures in a popup. (`dc84b61`)
- [x] **P2. Fix Project rename sequencing.** Renaming waits for the server, keeps the draft on failure, and restores row focus after success. (`9a04dab`)
- [x] **Shader editor undo and redo.** Restore nodes, wires, and default-value edits. Each completed drag or numeric edit is grouped into one step. (`1a651f2`, `fbc144a`)
- [x] **P2. Guard particle renderer drawable loads.** Report failures for the current mesh and disregard stale mesh and material loads. (`da77cef`)
- [x] **P2. Handle failures and stale responses in UI loaders.** Guard the material inspector and model tree against failed loads and responses from previous selections. (`828e156`)
- [x] **Main editor scene graph undo and redo.** Replay node creation, deletion, renaming, and moves, prefab placement, conversion, and overrides, and edits to transforms, lights, and particle systems. Component additions and removals persist through replay, and the toolbar labels the next action. (`b5307b2`, `b3e0c29`, game-server `f807b86`)
- [x] **Inline shader output previews.** Open one inline preview per node with the output eye icons. Multiple nodes can preview at once, and offscreen previews pause rendering. The Main Preview shows the final shader output, and inline selections stay out of saved graphs. (`52613b8`, `52c2ff4`)
