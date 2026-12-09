# Shadergraph2 and Game Server To Dos

Fix the P1 client async issues first. The feature backlog is listed in its previously agreed order, starting with undo and redo.

## P1 client async fixes

- [ ] Await particle burst emissions. Make `burst()` wait for `emitOne()` as continuous emission does, and verify a failed material reaches the renderer’s error handler. (`ParticleSystem.ts`)

- [ ] Fix token refresh promise handling. Replace the async `new Promise` executor with a shared async operation, clear it after settlement, and test network and JSON parsing failures. (`Http.ts`)

- [ ] Await prefab hierarchy creation and handle errors at the Project drop handler. Verify that a successful server create followed by a failed tree rebuild produces a clear error. (`Scene.ts`, `ProjectFolder.tsx`)

## P2 client async fixes

- [ ] Fix project rename sequencing. Run the request from the Enter handler, check `response.ok`, and keep the edit available with an error if the save fails. (`ProjectItem.tsx`, `Project/Types/ProjectItem.ts`)

- [ ] Guard particle renderer drawable loads. Handle failures and apply a completed mesh load only if it still matches the current selection. (`Renderer/ParticleSystem/Renderer.ts`)

- [ ] Handle failures and stale responses in UI loaders. Start with the material inspector and model tree, where a slower previous request can replace the current selection’s data. (`Inspector/Material.tsx`, `ModelTree.tsx`)

## Ranked feature backlog

- [ ] **1. Shader editor undo and redo.** Restore deleted nodes and their wires, replaced connections, and default-value edits. Group each completed drag or numeric edit into one undo step.

- [ ] **2. Main editor scene graph undo and redo.** Undo actions such as reparenting, deleting nodes, editing transforms, and applying prefab overrides. Keep the visible graph and saved scene in sync.

- [ ] **3. Inline output previews.** Use the eye icons to open one inline port preview per graph. Clicking the active eye closes it. Keep the Main Preview on its normal output and keep the eye selection out of saved graphs.

- [ ] **4. Combine the editor and server repositories.** Preserve both Git histories, keep Vite and AdonisJS as separate packages, and add a root development command. Keep the current deployment process for the initial migration.

- [ ] **5. Preview playback controls.** Add pause, restart, and scrubbing. Use the same preview time for inline and main previews.

- [ ] **6. Quad and editable text previews.** Add a front-facing quad first, then editable sample text at several sizes for testing font shaders.

- [ ] **7. Synchronized side-by-side preview.** Compare a selected port with the final shader using the same camera, mesh, and time.

- [ ] **8. Help for value and property nodes.** Add short descriptions for Float, Vector, and Property using the existing node help UI.

- [ ] **9. Scene revision history.** Start with project-level snapshots and restore. Evaluate branching once the restore workflow is in use.

## Conditional network investigation

- [ ] If recurring traffic returns, capture a repeated request’s URL, status, and initiator. Prioritize a retry cooldown if the capture confirms repeated failed texture requests. If source modules are repeatedly requested, use the Vite logs to identify what triggers hot updates or full reloads.
