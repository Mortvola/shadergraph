# Rendering design and implementation plan

**Status — Proposed, December 18, 2026.** The milestones below are recommendations from the Music Room study. Implementation has not started.

**Recommendation — Start with physically based rendering (PBR) materials.** The room already has enough geometry to distinguish most objects by silhouette. The clearest remaining problem is how those objects respond to light. Moving the camera past the piano, sofa and music stand should reveal a sharp reflection in the lacquer, a broader highlight on the leather and very little glare on the paper.

## Evidence from the Music Room

The [M6.5 review](mesh-and-geometry.md#m65) records the earlier geometry comparison. The following baseline comes from the later refinement and asset cleanup of **The Music Room — Geometry Study**, local project 14, scene 252. Use the scene and camera names when working with a copy. The local IDs can change.

| Saved scene | Count |
| --- | ---: |
| Renderable objects | 1,159 |
| Triangles across placements before culling | 171,968 |
| Assigned materials | 100 |
| Textures | 101 |
| Shaders | 1 |
| Lights | 19 |
| Perspective cameras | 3 |

The 100 materials each supply a Surface texture. English walnut is the additional shader default. The room uses one opaque lit graph, **Lit • Interior surfaces**, which feeds Surface through Sample Texture into [Display](../src/Renderer/ShaderBuilder/Nodes/Display.ts). The [Blinn–Phong function](../src/Renderer/shaders/functions/blinnPhongFunction.ts) fixes specular strength at 0.5 and shininess at 2. The [deferred lighting pass](../src/Renderer/shaders/deferredCombine.ts) uses an ambient strength of 0.25. Changing the surface color alone cannot control the width of a highlight.

The saved scene uses evening lighting. Real-time shadow casting is off. Offline calculations supplied soft shadows and ambient occlusion baked into several surface textures. Moving the table can leave its shadow on the carpet. The entry mirror uses a fixed photographic image. The morning view used temporary light settings. These choices matter when evaluating new rendering features.

## Visual priorities

The ranking estimates the benefit to this room. Milestone order also accounts for dependencies and implementation cost.

| Rank | Feature | Expected impact | Where to look |
| ---: | --- | --- | --- |
| 1 | Physically based materials | Very high | Lacquer, leather, brass, paper and carpet under the same light |
| 2 | Environment lighting and reflections | Very high | Window reflected in the bench and sofa |
| 3 | Area lights and soft shadows | Very high | Window illumination and shadows behind the piano |
| 4 | Custom geometry | High | Scalloped table outline, curved legs and loose cushions |
| 5 | Normal and displacement maps | High | Leather grain, carved wood and carpet pile |
| 6 | Ambient occlusion | High | Cushion seams, keys, stacked books and furniture feet |
| 7 | Exposure and tone mapping | High | Bright blinds and dark piano in the same frame |
| 8 | Screen-space reflections | Moderate | Nearby objects reflected on polished surfaces |
| 9 | Depth of field | Moderate | Close views of music, keys and ornaments |
| 10 | Color grading | Moderate | Consistent warm evening and cool morning views |

## Proposed milestones

Check off each milestone after its acceptance checks pass. Record the date, decisions, visual comparisons, performance measurements and remaining issues. Preserve the existing shader graph and measure the cost of each feature independently.

### R1 — Material rendering

- [ ] **R1.0 — Establish the baseline.** Capture the three views and a small material test scene. Trace the existing graph output, color conversions, deferred buffers and material update path. Decide how existing lit and unlit graphs retain their appearance and how a graph opts into PBR.
- [ ] **R1.1 — Direct lighting.** Implement a metallic–roughness surface under the existing light types. Start with base color, metallic and roughness. Document valid ranges, defaults, energy conservation and the handling of smooth surfaces.
- [ ] **R1.2 — Shader graph and textures.** Support constants, texture samples and graph expressions on compatible inputs. Distinguish color textures from linear data. Add tangent-space normals, ambient occlusion and emission. Check UV seams, mirrored transforms and imported meshes.
- [ ] **R1.3 — Coated and layered finishes.** Evaluate clear coat on the piano and table. Build a reusable graph combining walnut grain, marquetry, a border, scratches and varnish. Keep each layer independently editable.
- [ ] **R1.4 — Room comparison.** Convert representative materials in a working copy. Verify save and reopen, prefab overrides, animation, live property changes, batching and resource lifetime.

**Acceptance.** Under a single moving light, roughness changes highlight width, brass behaves differently from painted wood, and the paper remains matte. A normal map adds surface detail without changing the silhouette. Existing projects reopen with their prior appearance. Record the GPU memory and frame-time changes before converting the rest of the room.

### R2 — Environment rendering

- [ ] Support HDR environments, diffuse image-based lighting and roughness-dependent specular reflections. Expose environment intensity and rotation independently of the visible background.
- [ ] Evaluate local reflection probes for interiors. Define capture, refresh, influence bounds and fallback behavior.
- [ ] Evaluate optional screen-space reflections against the probe result. Test off-screen objects and screen edges. Evaluate a planar reflection separately for the hall mirror.

**Acceptance.** Moving the camera changes the window reflection on the bench and leather. Rotating the environment moves the highlights. Off-screen geometry has a predictable fallback. Record probe update costs separately from steady playback.

### R3 — Lighting and shadows

- [ ] Model the window with a rectangular area light. Evaluate source radius, shadow filtering and contact-hardening shadows for applicable light types.
- [ ] Compare screen-space ambient occlusion (SSAO) and ground-truth ambient occlusion (GTAO). Evaluate contact shadows separately. Provide quality and cost controls.

**Acceptance.** Test on clean surface colors with the old baked shadows removed. Move the coffee table and verify its shadow follows. Check the contact points under the stand and stool, softness away from the wall, halos around thin parts and stability during camera movement.

### R4 — Camera rendering

- [ ] Define the HDR color pipeline, exposure, tone mapping and white balance with the [camera system](camera-system.md). Decide which settings belong to a camera and which belong to the scene.
- [ ] Evaluate optional depth of field and color grading after exposure is repeatable.

**Acceptance.** Retain detail in the bright blinds and shaded cabinet in the third view. Switching Output cameras and reopening the project restores authored settings. Keep the editor navigation camera independent.

### R5 — Advanced geometry

- [ ] Prioritize editable outline extrusion and profile sweeps for the table top, moulding and braided trim.
- [ ] Evaluate lofts, bending, tapering, twisting, subdivision and mesh deformation for cabriole legs, pillows, the instrument case and foliage. Compare imported meshes for organic shapes.
- [ ] Add UV editing where generated coordinates limit material placement. Evaluate displacement separately from normal mapping when relief needs to change the silhouette.

**Acceptance.** Preserve the table's measured 50 × 28 × 18 inch dimensions and a continuous edge profile. Compare object count, triangles, draw calls and editing effort with the assembled version. Preserve [geometry sharing and caching](mesh-and-geometry.md#m5).

### R6 — Baked lighting

- [ ] Provide an editor bake for static geometry covering indirect light, color bleeding, soft shadows and occlusion. Store lightmaps separately from reusable surface textures.
- [ ] Define lightmap UVs, static and movable participation, invalidation, rebaking and stale-data indicators. Prevent double counting with real-time lighting and occlusion.

**Acceptance.** Two placements can share a material while receiving different baked lighting. Moving a static object identifies affected data. A movable object leaves no permanent shadow. Playback loads the bake without recalculating it.

### R7 — Rendering workflows

- [ ] Add named lighting presets such as Evening, Morning, Afternoon and Lamps Only. Use [stable scene references](scene-object-references.md) for lights. Keep camera selection independent. Preview through runtime properties and restore saved state on exit.
- [ ] Support a camera reference overlay with adjustable opacity and repeatable before-and-after captures.
- [ ] Add a project dependency viewer and **Find Unused Assets**. Trace material assignments, shader defaults, aliases, overrides and cross-project references. Preview cleanup and recheck dependencies at deletion time.

**Acceptance.** Switch lighting without duplicating the room, saving preview values or creating undo entries. Compare a reference from the same camera framing. The asset audit must retain the English walnut default even though no material uses that texture directly.

## Authoring workarounds to retire

| During the study | Proposed replacement |
| --- | --- |
| Combined primitives for curved furniture, trim and soft furnishings | Sweeps, lofts, deformation and imported geometry in R5 |
| Flattened multiple wood finishes and decorative layers into one image | Editable graph layers in R1 and UV controls in R5 |
| Painted highlights and placed extra lights to suggest reflections | Surface response in R1 and reflected surroundings in R2 |
| Calculated shadows externally and embedded them in color textures | Dynamic shadows in R3 and separate static lightmaps in R6 |
| Changed runtime lights manually for the third photograph | Named lighting presets in R7 |
| Compared screenshots externally and manually traced unused assets | Camera comparison and dependency tools in R7 |

## Comparison and performance protocol

1. Preserve the saved room as a control. Capture Output at 1400 × 1050, 4:3, with the original camera transforms and vertical field of view of approximately 52.79°. Record the scene revision, device, browser, render settings and lighting state.
2. Use **Reference Photo** with IMG_6756 for the table, piano and sofa. Use **Reference Photo 2** with IMG_6757 for the drawer side, map and stand. Use **Reference Photo 3** with IMG_6761 for the window, bench and entrance. Record the morning settings separately so lighting changes can be distinguished from camera changes.
3. In a working copy, remove baked highlights, fixed shadows and compensating lights as their replacements become available. Keep a matched control for each comparison. Test both still frames and camera motion.
4. Measure CPU and GPU frame times, median and p95, draw calls, batches, GPU memory and uploads on the same hardware. Record cold loads, steady playback and edits separately. Agree on budgets from the baseline before making optional effects defaults.
5. Follow the [property system](property-system.md). Keep graph compilation, asset resolution and inheritance work out of unchanged frames. Update only dirty GPU data. Runtime animation and preview changes must leave persistence and undo history untouched.

**Next step.** Begin with R1.0. Use identical test shapes with lacquer, leather, brass and paper under one light. This gives a repeatable test of the material model before environment lighting or camera effects complicate the comparison.
