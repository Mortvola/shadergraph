# R2.6.8 — Music Room interior lighting audit

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Probe review](rendering-r2.6.md#r267--music-room-visual-and-performance-review)

**Status — Inventory and independent copy verified.** Geometry and lighting changes are pending. The aim is to explain the nighttime photographs with one lighting setup across all three cameras and identify what the renderer needs next.

## Photographic references

The photographer confirmed that **no light enters through the window at night**. The hallway lights were off. No light entered from the hallway. The blinds can reflect indoor light. The source of the broad tabletop highlight is still unresolved. Keep original HEIC files outside the repository.

| File | Conditions | Use |
| --- | --- | --- |
| IMG_6756 | Night | Reference Photo. Piano, table, bench and sofa. |
| IMG_6757 | Night | Reference Photo 2. Map, stand, piano side and table drawers. |
| IMG_6763 | Night | Closest match to Reference Photo 3. Sofa, tabletop, entrance and mirror. |
| IMG_6762 | Night | Additional angle for highlight detail on the tabletop and leather. |
| IMG_6761 | Day | Opposite-corner composition and separate daylight comparison. |
| IMG_6764 | Day | Ceiling fixture shape, mounting and position relative to door and mirror. |
| IMG_6765 | Day | Vault, partition, upper gap, passage to adjoining room and hall opening. |
| IMG_6766 | Bulb packaging | Bulb model, rated output and electrical specifications. The photographer confirmed the installed count and switch setting. |

Daytime architectural views establish geometry only for the night study. Their brightness, color balance and window illumination are unsuitable calibration targets.

## Room measurements

Use finished floor level as vertical zero. The owner supplied the dimensions in inches or feet. Preserve the imperial measurements when checking the model. One inch equals 0.0254 m.

| Feature | Inches | Metres |
| --- | ---: | ---: |
| Ceiling next to entrance door | 96 | 2.4384 |
| Ceiling over partial wall | 126 | 3.2004 |
| Partial wall with California map | 90 | 2.2860 |
| Clear height above partition at measured point, derived | 36 | 0.9144 |
| Ceiling rise between measured points, derived | 30 | 0.7620 |
| Passage left of partition in IMG_6765, width | 48 | 1.2192 |
| Separate hall opening, width × height | 42 × 96 | 1.0668 × 2.4384 |
| Coffee table, length × width × height | 50 × 28 × 18 | 1.2700 × 0.7112 × 0.4572 |

The vault has three known height constraints including the fixture mount below. The ridge location, slope transitions and opening offsets still need to be fitted against the photographs. The 36-inch gap is the difference at the measured location. Check the profile across the wall before assuming constant clearance. Keep the two walk-through openings distinct.

## Entrance fixture

This is the room's only direct fixture according to the owner. IMG_6764 shows a suspended bowl with a bright patch on the ceiling above it. An upward component and a diffusing bowl are plausible. The photograph alone does not establish the light distribution or glass transmission.

| Feature | Inches | Metres |
| --- | ---: | ---: |
| Diameter | 13 | 0.3302 |
| Center to mirror wall | 33 | 0.8382 |
| Center to door wall | 38 | 0.9652 |
| Bottom above floor | 87 | 2.2098 |
| Vertical drop from ceiling to bottom | 17 | 0.4318 |
| Mount above floor, derived from 87 + 17 | 104 | 2.6416 |

Locate the center from the two interior wall faces. The mount is 8 inches (0.2032 m) above the ceiling height measured next to the door. The bottom and mount constrain the fixture geometry. The bulb centers and effective emitting area remain estimates.

Two Feit Electric adjustable white A21 LEDs with E26 bases are set to **3000 K** (Bright White). The package lists 1,500 lumens and 16.5 W per bulb, dimmable, 100 W replacement. Combined ratings are **3,000 lumens and 33 W** at full output. Actual dimmer level, fixture losses and the split between upward and downward light are unknown. Treat the rating as a reference for the total source budget. Record any conversion to editor intensity units and avoid counting the same flux twice.

## Nighttime lighting paths

| Contribution | Evidence and experiment |
| --- | --- |
| Entrance fixture | Start with the bowl and ceiling illumination. Inspect the falloff toward the piano and shadows below the table. |
| Adjoining room | The owner confirmed 3000 K lighting. Test spill over the partition and through the 48-inch passage separately. Reflected light can pick up wall and ceiling color. |
| Hallway | Keep the hallway lights off. Model the 42-inch opening and check for unintended light entering through it, including from the HDR panorama. |
| Window and environment | Keep incoming window light off. Preserve the closed blinds. Compare the generic Lebombo panorama separately to detect outdoor light or color leaking into indoor surfaces. |

## Work and acceptance criteria

- [x] **R2.6.8.0 — Reference record.** Consolidate measurements, derived values, lighting conditions and uncertainties.
- [x] **R2.6.8.1 — Inventory and independent copy.** Read the R2.6.7 study (local project 18, scene 257). Inventory lights by name, placement, type, color, intensity, attenuation, shadows and intended role. Trace ambient terms, environment settings, fixed reflections, baked shading, material gains and legacy surfaces. Compare the saved architecture with the measurements. Create a separate project with independent assets before editing. Record its IDs, verify ownership and compare all three Output views to the control after reopening.
- [ ] **R2.6.8.2 — Geometry.** Fit the vault, partition, openings and fixture in the copy. Model enough surrounding geometry to block implausible light paths. Record residual measurement errors and uncertain dimensions. Keep the cameras and initial lighting fixed for geometry comparisons. Reassess the earlier 2.444 m tall probe box against the vault and open boundaries.
- [ ] **R2.6.8.3 — Lighting baseline.** Preserve the initial control. Disable compensating lights in groups and isolate baked contributions where possible. Capture the entrance fixture alone, then add spill from the adjoining room. Keep the hallway dark in both comparisons. Record proxy lights and all intensity assumptions. Keep exposure and materials fixed during light comparisons. Check global fallback, then manually refresh one fitted probe after relevant edits. Compare PBR leather and bench finishes separately.
- [ ] **R2.6.8.4 — Findings and priorities.** Publish matched views and motion observations for the piano, leather, bench, table, blinds and contact shadows. Distinguish geometry and material errors from direct-light, bounce, reflection and exposure limitations. Record costs, unresolved assumptions and recommended R3 experiments. Verify that all existing room projects remain unchanged.

Follow the [comparison protocol](rendering-system.md#comparison-and-performance-protocol) at 1400 × 1050 with saved camera poses. Keep renders and source photos outside Git. Record reproducible settings, comparison results and performance measurements in the review. Track the [R2.6.7 timing issues](rendering-r2.6.md#playback-results) separately from visual accuracy.

## R2.6.8.1 — Inventory and independent copy

Completed December 19, 2026. Open **The Music Room — Interior Lighting Study** and select Output. The saved camera is Reference Photo. The copy deliberately retains the old architecture, all lights and the original materials so the next comparison can isolate geometry.

| Local record | Diffuse Environment Study · control | Interior Lighting Study · working copy |
| --- | ---: | ---: |
| Project / scene | 18 / 257 | 19 / 258 |
| Root folder / root node | 1020 / 1515241596 | 1263 / 1276922264 |
| Default camera node | 20492386 | 217350773 |
| Environment / scene environment revision | 4 / 2 | 5 / 1 |

The copy was created in a database transaction with fresh IDs and remapped references. Each project owns 243 folder entries including the root, 1,244 nodes and objects, 2,425 components, 132 materials, three shaders, 101 PNG textures and one HDR. The scenes contain no animation clips or active probe. The two projects have 202 distinct texture filenames and two distinct HDR filenames. File contents match. The [audit report](../tests/performance/rendering-r2.6.8.1.json) records the separate input digests, image hashes, full light parameters and material assignments.

### Reopen checks

The [read-only audit](../tests/performance/room-copy.mjs) resolves the camera, hierarchy, components, materials, shader defaults, texture bindings and HDR against each project's own IDs before comparing their contents. Fresh Chrome 159 sessions on Metal 3 rendered each project in both orders at 1400 × 1050. All three environment-enabled WebPs matched the R2.6.7 global controls byte for byte. The three direct-only images matched the earlier disabled controls. The source input digest still matched R2.6.7. These short runs verify identity only.

Run against the local editor API **before editing the copy**. After geometry changes, use the recorded hashes as historical controls and expect the copy comparison to differ.

```sh
node tests/performance/run-diffuse-room.mjs --frames 3 --samples 1 18 257 /tmp/r2681-source
node tests/performance/run-diffuse-room.mjs --frames 3 --samples 1 19 258 /tmp/r2681-copy
node tests/performance/room-copy.mjs --lighting 18 19 /tmp/r2681-source/report.json /tmp/r2681-copy/report.json
```

### Light inventory

All 19 placements are enabled. The [inventory](../tests/performance/room-lighting-audit.mjs) composes parent transforms and reports world positions and ray directions. RGB values below are the authored channel strengths. No independent photometric intensity is stored. The last column interprets the names and placement. Only the entrance fixture is confirmed as an actual direct light in the room.

| Light | Type | World XYZ | RGB | Likely role |
| --- | --- | --- | --- | --- |
| Ceiling bounce | directional | 0, 2.297, 0 | 0.2904, 0.3187, 0.3164 | Broad overhead fill |
| Afternoon key | directional | 2, 3.297, 2.8 | 0.2186, 0.2141, 0.2015 | Daylight-style key |
| Window fill | directional | -2, 1.997, 3 | 0.3003, 0.3143, 0.3292 | Window-side fill |
| Window bounce | directional | 1.8, 1.897, 0.763 | 0.2825, 0.2835, 0.2824 | Low-angle lateral fill |
| Entrance fill | point | 0.876, 2.271, 2.877 | 0.2737, 0.2539, 0.2281 | Approximate entrance fixture |
| Score light | point | -0.06838, 1.28704, -1.28563 | 0.1723, 0.1603, 0.1276 | Banker lamp accent |
| Reading glow | point | 1.4349, 1.01795, -1.061 | 0.168, 0.154, 0.117 | Lamp table accent |
| Sofa glint | point | 0.759, 1.053, -0.201 | 0.0623, 0.0589, 0.0523 | Leather highlight |
| Console sheen | point | -0.492, 1.048, -0.816 | 0.187, 0.193, 0.189 | Piano finish highlight |
| Apron bounce | point | -0.066, 0.408, 1.561 | 0.337, 0.337, 0.335 | Table edge lift |
| Glass reflection | point | 0.42, 1.754, 0.612 | 0.03, 0.025, 0.018 | Small glass highlight |
| Hall wall wash | spot | 0.625, 1.647, 0.072 | 0.7589, 0.7125, 0.6734 | Brighten the entry wall |
| Ceiling reflection | spot | -2.151, 0.62, -1.799 | 0.842, 0.745, 0.665 | Upward rear corner wash |
| Hall ceiling reflection | spot | 2.126, 0.657, 3.739 | 0.768, 0.709, 0.634 | Upward entrance corner wash |
| Music desk fill | spot | 0.088, 1.233, 0.216 | 0.462, 0.456, 0.451 | Illuminate piano score |
| Reading pool | spot | 0.138, 1.074, 0.989 | 0.113, 0.103, 0.097 | Downward table pool |
| Stand fill | spot | -0.622, 1.307, 0.167 | 0.469, 0.453, 0.424 | Illuminate music stand |
| Gallery fill | spot | 0, 1.833, -0.32 | 0.156, 0.176, 0.2 | Highlight piano artwork |
| West print fill | spot | -1.146, 0.887, 0.52 | 0.1226, 0.1259, 0.1267 | Highlight triptych |

The [deferred shader](../src/Renderer/shaders/deferredCombine.ts) uses direction alone for four directional lights. Seven point lights use 1 / (1 + Ld + Qd²). L is 0.1 for Score light and Reading glow, 0.08 otherwise. Q ranges from 1.28 to 13. Eight spots use smooth cone and range fades over 1.38–9 scene units. Their serialized polynomial coefficients do not affect this shader. Exact ranges, angles and coefficients are in the report. All light shadow switches are off, including the default point-light switch. The project reserves two point shadow slots. Of 1,159 drawables, 842 have casting enabled and 317 have it disabled.

For the later lighting baseline, isolate the three daylight-style directionals first. Separate the two upward spots and Ceiling bounce from direct fixture illumination. Test the lamp accents, task fills, artwork lights and finish highlights as compensation. Hall wall wash and Hall ceiling reflection are entry-area effects. Evaluate them separately from the unlit hallway. Retain a control with the full rig.

### Ambient light and surface compensation

- **Global environment.** Lebombo 2K (2048 × 1024) uses intensity 0.12, yaw 45°, Default background and stored background intensity 1. Hiding the panorama leaves PBR diffuse and specular contributions active. The outdoor map can bias the night study. Compare an environment-off control before tuning the fixture.
- **Legacy shading.** 84 assigned Lit • Interior surfaces materials cover 933 placements, including walls, trim, bench and leather. The legacy path adds a fixed 0.25 ambient term and multiplies the lighting result by albedo. Its fixed specular strength is 0.5 with shininess 2. Turning off the lights will leave visible ambient shading.
- **PBR compensation.** 18 Finished wood materials cover 145 placements with gain 2.8–6.2 and coat roughness 0.15–0.32. Fourteen Interior finishes materials cover 81 placements with gain 1.65–5.8. These gains were tuned under the existing rig. Keep them fixed for the geometry pass. Sixteen earlier materials have no direct placement and remain in the copy for comparison.
- **Texture inspection.** Main carpet contains dark furniture footprints and leg shadows. Piano wall, Map wall and Window wall contain dark silhouettes from furniture, pictures and trim. Seat leather 1 already contains bright creases and darker edges. The mirror samples a fixed door and switch image from IMG_6761. These details move with their textures. Test neutral replacements separately before judging contact shadows, indirect illumination or mirror accuracy.

### Architectural differences

The root offsets Y by −0.003 m. The carpet surface is at world Y 0. The room's current inner door and mirror wall planes are approximately X 2.085 and Z 3.690. Verify these planes again if walls move.

| Existing study | Target for R2.6.8.2 |
| --- | --- |
| Two flat ceiling slabs have undersides at world Y 2.441. Their Z spans leave an overhead gap from 0.845 to 2.675. | Fit a vaulted profile through the 2.4384 m door-side, 2.6416 m mount and 3.2004 m partition constraints. The overhead cutaway cannot stand in for the opening over the partition. |
| The map sits against a continuous full-height West wall. Its top is about 0.155 m above the measured partition top. | Fit a 2.286 m partition and a 0.9144 m upper gap at the measured point. Preserve the map, triptych, cabinet and outlet. Check the old texture silhouettes. |
| The continuous wall blocks the adjoining space. The scene has an entry area but lacks the separate hallway opening. | Distinguish the 1.2192 m passage from the 1.0668 × 2.4384 m hall opening. Fit offsets and adjacent surfaces using IMG_6765. |
| Entrance fill is a point at (0.876, 2.271, 2.877). There is no matching suspended bowl. | With current walls, the measured axis is X 1.1198 and Z 2.8518. The point is about 0.245 m off axis. Model a 0.3302 m diameter bowl with bottom Y 2.2098 and mount Y 2.6416. Leave the emitting center unresolved until lighting tests. |
| The previous manual probe experiment assumed a flat 2.444 m box. No capture is saved. | Reassess the box after the vault and partitions exist. Inspect leakage near the upper gap and passages before adopting a new height. |

Keep the saved cameras, lights, materials and environment fixed through the geometry comparison. Flag any unavoidable UV or texture changes. Defer light replacement and surface calibration to R2.6.8.3.
