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

- **Spot lights.** Add a cone-shaped light with configurable inner and outer angles, range, and shadow casting. Use the scene node’s transform to aim it.
- **Light-emitting particles.** Let selected particles carry real-time point lights that illuminate nearby surfaces. Configure the fraction of particles that carry lights and cap the number of active lights per emitter.
- **Reusable shader subgraphs.** Define a group of shader nodes with named, typed inputs and outputs, then use it as a node in other shader graphs. Start with shared subgraph assets and detect circular references.
- Vertex-stage authoring for shader graphs, starting with mesh displacement and normals.
- Port the Waves ocean simulation and water shader to WebGPU.

## Particle simulation

Investigate these behaviors in [ParticleSystem](../src/Renderer/ParticleSystem/ParticleSystem.ts) before the [milestone 7 performance work](property-system.md#migration-milestones). Use seeded replay to capture the expected results once the behavior is agreed.

- [ ] **P1. Sample burst count curves at the scheduled time.** `burst` passes zero to `count.getValue` for every cycle. Verify that a rising curve produces different counts early and late in the same period, including when one update spans both bursts. Check that the curve restarts on the next loop.
- [ ] **P1. Verify Speed Modifier behavior.** `updateParticle` multiplies the current velocity every step, so a constant 0.5 halves it repeatedly. Define whether the control scales speed or applies damping. With gravity and collisions disabled, compare velocities at the same elapsed time using different step sizes. Cover constant and animated values.
- [ ] **P2. Define fractional burst counts.** The loop emits three particles for a count of 2.1 when capacity permits. Choose an explicit rounding rule and test fractional, zero and integer counts from constants, curves and random ranges. Verify that the particle limit still holds.
- [ ] **P2. Check random values over a particle’s lifetime.** Repeated sampling can introduce jitter in size, rotation and speed. Decide which properties should keep a per-particle random factor as their curves evolve. Check successive frames, variation between particles and reproducibility after seeking backward.
- [ ] **P2. Verify collision timing and motion after impact.** `collided` estimates the remaining step from the distance traveled before contact. Test a known mid-step impact against a plane and compare the final position and velocity with a step split at the exact impact time. Include grazing contact and a particle already touching the plane.
- [ ] **P2. Implement Box emission.** The [shape selector](../src/Inspector/ParticleSystem/Shapes/ShapeTypeSelector.tsx) offers Box, but [Shape](../src/Renderer/ParticleSystem/Shapes/Shape.ts) falls through to a zero position and direction. Verify sampled positions lie within the box, directions follow the chosen emission behavior and seeded replay is repeatable.
- [ ] **P2. Account for all three size axes in particle collisions.** [ParticleSystem.collided](../src/Renderer/ParticleSystem/ParticleSystem.ts) uses only half the starting X size as the collision radius. Define how nonuniform sizes affect contact and test particles elongated along each axis alongside a uniformly sized particle.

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
