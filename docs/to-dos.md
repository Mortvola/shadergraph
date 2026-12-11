# Shadergraph2 and Game Server To Dos

The remaining P2 correctness fixes come first, followed by the ranked features. The network investigation depends on capturing the recurring traffic.

## P2 client async fixes

- [ ] **1. Guard particle renderer drawable loads.** Handle failures and apply a completed mesh load only if it still matches the current selection. (`Renderer/ParticleSystem/Renderer.ts`)

- [ ] **2. Handle failures and stale responses in UI loaders.** Start with the material inspector and model tree, where a slower previous request can replace the current selection’s data. (`Inspector/Material.tsx`, `ModelTree.tsx`)

## Ranked feature backlog

- [ ] **3. Main editor scene graph undo and redo.** Undo actions such as reparenting, deleting nodes, editing transforms, and applying prefab overrides. Keep the visible graph and saved scene in sync.

- [ ] **4. Inline shader output previews.** Use the eye icons to open one inline port preview per graph. Clicking the active eye closes it. Keep the Main Preview on its final shader output and keep the eye selection out of saved graphs.

- [ ] **5. Combine the editor and server repositories.** Preserve both Git histories, keep Vite and AdonisJS as separate packages, and add a root development command. Keep the current deployment process for the initial migration.

- [ ] **6. Preview playback controls.** Add pause, restart, and scrubbing. Use the same preview time for inline and main previews.

- [ ] **7. Quad and editable text previews.** Add a front-facing quad first, then editable sample text at several sizes for testing font shaders.

- [ ] **8. Synchronized side-by-side preview.** Compare a selected port with the final shader using the same camera, mesh, and time.

- [ ] **9. Help for value and property nodes.** Add short descriptions for Float, Vector, and Property using the existing node help UI.

- [ ] **10. Scene revision history.** Start with project-level snapshots and restore. Evaluate branching once the restore workflow is in use.

## Conditional network investigation

- [ ] Capture a recurring request’s URL, status, and initiator alongside the browser and Vite logs. Prioritize a retry cooldown if the capture confirms repeated failed texture requests. If source modules are repeatedly requested, use the Vite logs to identify what triggers hot updates or full reloads.

## Unranked proposals

- Vertex-stage authoring for shader graphs, starting with mesh displacement and normals.
- Port the Waves ocean simulation and water shader to WebGPU.

## Completed

- [x] **P1. Await particle burst emissions.** Burst emissions start concurrently and settle before a failure is reported. (`8d2456a`)
- [x] **P1. Fix token refresh promise handling.** The shared refresh promise clears after success or failure. (`849d0d1`)
- [x] **P1. Await prefab hierarchy creation.** The client waits for the replacement node and reports creation or rebuild failures in a popup. (`dc84b61`)
- [x] **P2. Fix Project rename sequencing.** Renaming waits for the server, keeps the draft on failure, and restores row focus after success. (`9a04dab`)
- [x] **Shader editor undo and redo.** Restore nodes, wires, and default-value edits. Each completed drag or numeric edit is grouped into one step. (`1a651f2`, `fbc144a`)
