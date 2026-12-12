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

- **Reusable shader subgraphs.** Define a group of shader nodes with named, typed inputs and outputs, then use it as a node in other shader graphs. Start with shared subgraph assets and detect circular references.
- Vertex-stage authoring for shader graphs, starting with mesh displacement and normals.
- Port the Waves ocean simulation and water shader to WebGPU.

## Completed

- [x] **P1. Await particle burst emissions.** Burst emissions start concurrently and settle before a failure is reported. (`8d2456a`)
- [x] **P1. Fix token refresh promise handling.** The shared refresh promise clears after success or failure. (`849d0d1`)
- [x] **P1. Await prefab hierarchy creation.** The client waits for the replacement node and reports creation or rebuild failures in a popup. (`dc84b61`)
- [x] **P2. Fix Project rename sequencing.** Renaming waits for the server, keeps the draft on failure, and restores row focus after success. (`9a04dab`)
- [x] **Shader editor undo and redo.** Restore nodes, wires, and default-value edits. Each completed drag or numeric edit is grouped into one step. (`1a651f2`, `fbc144a`)
- [x] **P2. Guard particle renderer drawable loads.** Report failures for the current mesh and disregard stale mesh and material loads. (`da77cef`)
- [x] **P2. Handle failures and stale responses in UI loaders.** Guard the material inspector and model tree against failed loads and responses from previous selections. (`828e156`)
- [x] **Main editor scene graph undo and redo.** Replay node creation, deletion, renaming, and moves, prefab placement, conversion, and overrides, and edits to transforms, lights, and particle systems. Component additions and removals persist through replay, and the toolbar labels the next action. (`b5307b2`, `b3e0c29`, game-server `f807b86`)
- [x] **Inline shader output previews.** Open one inline preview per node with the output eye icons. Multiple nodes can preview at once, and offscreen previews pause rendering. The Main Preview shows the final shader output, and inline selections stay out of saved graphs. (`52613b8`, `52c2ff4`)
