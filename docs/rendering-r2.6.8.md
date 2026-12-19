# R2.6.8 — Music Room interior lighting audit

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Probe review](rendering-r2.6.md#r267--music-room-visual-and-performance-review)

**Status — R2.6.8 complete.** See the [nighttime findings and priorities](#r2684--findings-and-priorities). The aim is to explain the nighttime photographs with one lighting setup across all three cameras and identify what the renderer needs next.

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
- [x] **R2.6.8.2 — Geometry.** Fit the vault, partition, openings and fixture in the copy. Model enough surrounding geometry to block implausible light paths. Record residual measurement errors and uncertain dimensions. Keep the cameras and initial lighting fixed for geometry comparisons. Reassess the earlier 2.444 m tall probe box against the vault and open boundaries.
- [x] **R2.6.8.2.1 — Room dimension correction.** Fit the measured piano and partial wall widths. Reposition furnishings without resizing them and recalibrate the three Output views. Preserve opening sizes and fixture offsets.
- [x] **R2.6.8.2.2 — Mirror wall and hallway.** Set the span from the door wall to the near hallway edge to 152″ and preserve the 42″ × 96″ opening.
- [x] **R2.6.8.3 — Lighting baseline.** Preserve the initial control. Disable compensating lights in groups and isolate baked contributions where possible. Capture the entrance fixture alone, then add spill from the adjoining room. Keep the hallway dark in both comparisons. Record proxy lights and all intensity assumptions. Keep exposure and materials fixed during light comparisons. Check global fallback, then manually refresh one fitted probe after relevant edits. Compare PBR leather and bench finishes separately.
- [x] **R2.6.8.4 — Findings and priorities.** Publish matched views and motion observations for the piano, leather, bench, table, blinds and contact shadows. Distinguish geometry and material errors from direct-light, bounce, reflection and exposure limitations. Record costs, unresolved assumptions and recommended R3 experiments. Verify that all existing room projects remain unchanged.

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

## R2.6.8.2 — Architectural geometry

The Music Room — Interior Lighting Study (local project 19, scene 258) now contains 1,298 nodes, 2,525 components and 1,205 drawables. The edit changed nine components on eight existing objects and added 54 nodes, including 46 drawables. All 19 lights, three saved camera poses, the default Reference Photo view and the environment stayed fixed. The scene tree of project 18, scene 257 matched its pre-edit response byte for byte.

### Fit and assumptions

Distances use the finished wall faces and floor Y = 0. The reopened model matched each measured target below within 0.1 mm. This checks the construction arithmetic. The photographs and tape measurements do not establish that precision in the room.

| Feature | Fit in metres | Assumption |
| --- | --- | --- |
| Ceiling | Y 2.4384 at X 2.085, 2.6416 at X 1.1198 and 3.2004 at X −2.085 | Two pitches meet at the fixture to honor all three heights. A single plane through the ends would miss the mount by about 27 mm. The ridge above the partition and the far slope are inferred. |
| Map partition | Top Y 2.286, clear gap 0.9144 above, except at the post | The end at Z 2.4708 leaves a 1.2192 passage to the mirror wall. The post and trim follow IMG_6765 by eye. |
| Hall | Opening 1.0668 wide by 2.4384 high at Z 3.69, X −3.6168 to −2.55 | The lateral position, hall end at Z 6.8 and adjoining room extent to X −5.8 are estimates. Floors, walls, gables and ceiling enclose the surrounding space for light tests. |
| Entrance ceiling fixture | Axis X 1.1198, Z 2.8518, offsets 0.9652 from the door wall and 0.8382 from the mirror wall. Diameter 0.3302, bottom Y 2.2098, drop 0.4318 | The turned bowl, rim, finial, stem, canopy and three supports approximate IMG_6764. Porcelain stands in for frosted glass. The emitting center is still unresolved. |

**Surface exception.** Shortening West wall remapped its baked artwork and furniture shadows onto empty plaster. The resized wall uses the existing Warm ivory (559) in place of Study • Map wall (554). Both material definitions are intact. The map wall appears brighter in view 2. Allow for missing baked shadows and possible seams against older wall textures when comparing the lighting. Existing floor shading remains.

### Verification and probe comparison

With the local editor API running, run `node tests/performance/run-room-architecture.mjs /tmp/room-architecture`. The read-only browser checks world dimensions, renders the three saved Output views at 1400 × 1050 and moves a temporary camera for partition, hall, fixture and vault inspections. All seven reopened WebPs matched the final preview byte for byte. The inspection views show the upper gap, a clear hall opening and the suspended fixture outside most of the saved framing.

Before the width correction, this run captured each Output view with two temporary probes. Both use the R2.6.7 footprint of 4.17 × 5.4 m centered at X 0, Z 0.99, base Y 0, intensity 1 and fade 0.15 m. Each capture originates at its box center.

- The old 2.444 m box misses 0.7564 m at the ridge and extends 0.0056 m above the low end.
- The 2.8194 m midpoint box splits the error evenly at 0.381 m. It projects through the low ceiling and still cuts across the upper gap. Both boxes assume a continuous boundary at the passage.

Differences were small in the saved views. ImageMagick normalized mean absolute differences between the two WebP sets were 0.00178, 0.00162 and 0.00128 in camera order. These views give limited coverage of the open boundaries. Leave the probe unassigned and check for reflection leakage again after isolating the 3000 K fixture and adjoining-room spill in R2.6.8.3. The inherited light rig still includes compensating lights and does not represent the nighttime target.

## R2.6.8.2.1 — Room dimension correction

This revision corrected the main footprint of project 19, scene 258. The two approximate tape measurements are modeled as distances between finished faces. They supersede the earlier estimates.

| Interior span | Previous | Corrected | World coordinates in metres |
| --- | ---: | ---: | --- |
| Piano wall | 164.2″ | 146″ | X −1.8542 to 1.8542 |
| Partial wall | 164.6″ | 142.5″ | Z −1.71 to 1.9095 |
| Piano wall to mirror wall | 212.6″ | 190.5″ | Z −1.71 to 3.1287, including the 48″ passage |

The piano wall stayed centered. Each side moved inward 0.2308 m and the entrance moved toward the piano by 0.5613 m. The vault still passes through the three measured heights. The fixture axis is now X 0.889, Z 2.2905. The 42″ × 96″ hall opening moved with the adjoining room. Door, window and tile positions are estimates. The smaller floor plan retains the furniture dimensions. The sofa, tables, cabinet, stand, stool, basket and case moved to fit. The instrument case leans more upright to clear the partition.

### Camera fit

The three views were fitted visually to the nighttime photos at 4∶3. Positions below are local to the room root, which contributes −0.003 m in Y.

| Output | Target | Position XYZ (m) | Rotation XYZ (rad) | Vertical field of view |
| --- | --- | --- | --- | ---: |
| Reference Photo | IMG_6756 | −0.83, 1.46, 2.45 | −0.286, −0.244, −0.079 | 52.3° |
| Reference Photo 2 | IMG_6757 | 1.158, 1.425, 2.53 | −0.278, 0.584, 0.155 | 52.2° |
| Reference Photo 3 | IMG_6763 | −1.385, 1.48, −1.293 | 0.496, −2.321, 0.367 | 54° |

The stand and map occupy more of view 1, the cabinet is more prominent in view 2 and more piano is visible in view 3 than in the photos. Existing baked shading may no longer line up with the moved furniture. Keep these differences separate from lighting comparisons. All 19 lights retain their previous settings and positions. Reposition the entrance light against the new fixture axis during R2.6.8.3.

### Reopening checks

Run `node tests/performance/run-room-architecture.mjs /tmp/room-architecture` with the editor API available. The new width checks and prior height, opening and fixture checks passed within 0.1 mm of the modeled targets. Both temporary probe boxes now derive their footprint from the walls (3.7084 × 4.8387 m, center X 0 and Z 0.70935). No probe was saved. The three Output views, four inspection angles and six probe comparisons all matched the preview byte for byte after reopening. Project 18's scene tree remained byte-identical to the original control.

## R2.6.8.2.2 — Mirror wall and hallway

Use this revision of project 19, scene 258 for R2.6.8.3. The measured span from the finished door wall to the near edge of the hallway is 152″ (3.8608 m), replacing the 164.3″ estimate. The hallway moved 0.3126 m toward the door. The opening now runs from X −2.0066 to −3.0734 m. Its near edge is 6″ beyond the partition plane. The two wall returns and their baseboards were resized around the opening. The hall depth remains an estimate.

The architecture check measures the span, the 42″ × 96″ opening and alignment of both jambs within 0.1 mm. Inspect `mirror-wall.webp` and `hall.webp` from the reopening command above. All 14 captures matched the preview after saving. The three saved Output views were byte-identical to R2.6.8.2.1 without a local probe. Temporary probe captures changed with the geometry. No camera, light or material settings changed. The project 18 control tree remained unchanged.

## R2.6.8.3 — Nighttime lighting baseline

Project 19, scene 258 opens with the entrance fixture and both adjoining-room proxies enabled. The original 19 light nodes are disabled and retain their authored values. The Lebombo asset remains assigned at intensity zero with the Default background. The hallway has no source and receives only incidental spill and legacy ambient. There is no incoming window light. Cameras, exposure, furnishings and material definitions stayed fixed. Project 18 remains the control.

### Light assumptions

The 3000 K sources share an estimated camera white balance with relative RGB (1, 0.946, 0.883). Multiply each channel by the strength below. The editor has no calibrated lumen or camera exposure scale. Strengths were fitted visually to the three nighttime references. The entrance point represents both bulbs together, with a combined nominal rating of 3,000 lm. Adjoining-room strengths are independent estimates. No dimmer or transmission measurements are available.

| Source | World position in metres | Strength | Shadow and falloff settings |
| --- | --- | ---: | --- |
| Entrance fixture 3000 K | 0.889, 2.08, 2.2905 | 0.96 | Point, 9 m shadow range, quadratic 0.084 |
| Adjoining room above partition | −1.895, 2.73, 0.26 | 0.69 | Point, 9 m shadow range, quadratic 0.22 |
| Adjoining room through passage | −2.145, 1.59, 2.49 | 0.46 | Shadowed spot, rotation XYZ (−0.45, −1, 0) radians, 65° inner and 115° outer angles, 6 m range |

Both points use 1 / (1 + 0.08d + Qd²). The spot uses the renderer's smooth cone and distance fades. The proxies approximate light arriving at the openings. The renderer does not compute diffuse interreflection here.

A light inside the opaque bowl left its underside dark. The effective source is on axis 0.1298 m below the finial. Shadow casting is disabled on the eleven fixture pieces to avoid blocking upward light or projecting enlarged clips. The geometry remains visible. This approximation leaves a bright ceiling patch, a dark band around the bowl and hard shadows. The upper point also produces a visible pool on the adjoining ceiling.

### Comparison sequence

With the local editor API running, execute the following from the repository root. The browser proxy only allows API reads. Use separate directories because comparison modes share view names.

```sh
for mode in baseline plain leather bench
do
  node tests/performance/run-room-night.mjs "/tmp/r2683/$mode" "$mode"
done
```

The table gives mean normalized RGB channel values across each decoded 1400 × 1050 WebP, rounded to three decimals using ImageMagick's mean statistic. These values track display changes and have no photometric units.

| Capture | Active contributions | View 1 | View 2 | View 3 |
| --- | --- | ---: | ---: | ---: |
| control | Previous 19 lights and HDR 0.12 | .430 | .436 | .429 |
| no-hdr | Previous 19 lights | .406 | .415 | .406 |
| no-daylight | Remove Afternoon key, Window fill and Window bounce | .214 | .190 | .307 |
| no-bounce | Also remove Ceiling bounce and both upward reflection spots | .127 | .135 | .202 |
| old-entry | Retain only Entrance fill and Hall wall wash | .100 | .106 | .179 |
| ambient | All lights and HDR off | .091 | .094 | .085 |
| fixture | New entrance point alone | .249 | .300 | .252 |
| upper | Fixture plus upper spill | .322 | .346 | .325 |
| passage | Fixture plus passage spill | .269 | .316 | .278 |
| global | Saved baseline with both paths and no probe | .340 | .360 | .348 |
| panorama | Saved baseline with HDR restored to 0.12 | .369 | .384 | .377 |
| local | Saved baseline with a freshly captured probe | .352 | .370 | .365 |

The fixture alone leaves very dark carpet under the table. Upper spill has the larger effect on the piano and seating. The passage adds a smaller contribution. The previous daylight group supplied substantial brightness. Restoring the outdoor HDR brightens PBR surfaces even with closed blinds. Leave it at zero for the night study.

Each mode captures the global fallback first, then manually refreshes one temporary probe after the edits. Center (0, 1.4097, 0.70935), dimensions (3.7084, 2.8194, 4.8387) m, intensity 1, fade 0.15 m. The probe lifts the tabletop and piano reflections. Its box still crosses the sloped roof and open partition. No probe is saved.

### Surface controls and verification

- **Plain surfaces.** Temporarily replace the piano wall, window wall and main carpet Surface textures with Warm ivory. Leave shader and scalar settings intact. The old furniture silhouettes and carpet texture disappear together. The stand shadow persists with the rig on. The lights-off view retains legacy ambient shading. The replacement changes albedo too, so it cannot quantify baked shadow strength alone.
- **Leather.** Switch the five sofa leather materials to Interior finishes with the same textures, gain 4, metallic 0 and roughness 0.42. View 3 shows darker cushions with global fallback and a broader, lighter reflection with the local probe. Baked creases remain.
- **Bench.** Independently switch only Bench seat with the same settings except roughness 0.28. In view 3 the seat darkens under global fallback and picks up a pale sheen with the probe. Neither finish experiment changes the saved materials.

All 42 baseline captures matched the preview byte for byte on reopening. The three reconstructed control views matched the pre-edit R2.6.8.2.2 renders. The separate material runs produced 21 captures and left the scene tree unchanged. Project 18's tree matched the prior control byte for byte. R2.6.8.4 covers matched motion, performance and priorities.

## R2.6.8.4 — Findings and priorities

**Keep the saved nighttime setup as the comparison baseline.** A local probe helps with the wood, especially viewed from the entrance. It cannot spread the fixture's light across the ceiling or soften a cast shadow. Keep manual refresh and leave the probe unassigned. The largest visible gains should come from controlling the source shape, contact and bounce. The old room-wide daylight fills make it harder to judge those changes.

### Matched views and motion

Use the [comparison viewer](../tests/performance/night-review.html) with the files generated below. The saved views use the corrected R2.6.8.2.1 camera poses and fields of view (52.3°, 52.2°, 54°) at 1400 × 1050. The photograph and render share a framing target. Small registration differences remain. Seven poses per camera translate along world X from −18 to +18 cm in 6 cm steps with fixed rotation. This samples changes in appearance across positions. Playback timings below use a stationary camera.

| View | Evidence | What to test next |
| --- | --- | --- |
| Piano · IMG_6756 | The four frames and keyboard line up closely. The left edge shows extra stand and map. The dark, sharply edged piano silhouette on the wall and the stand's shadow on the floor recede with shadows disabled. The probe lifts the front wood panel as the table crosses it in the foreground. | Keep the camera fixed. Compare an extended fixture against the point source on a clean wall. Check the piano feet independently of the large wall shadow. |
| Map · IMG_6757 | The cabinet takes up more of the left edge, the bench is harder to read and the sofa intrudes farther into the foreground. Camera travel reveals the drawer side and changes the overlap of the table legs with the bench. The plain carpet exposes straight shadow boundaries. Disabling shadows brightens the underside but weakens grounding. | Separate placement and framing from illumination. Remove baked furniture footprints for the contact test. Check small feet and thin stand legs at every offset. |
| Entrance · IMG_6763 | The strongest tabletop highlight moves across the near edge as the camera travels. The probe broadens the light area and raises the apron and leg values. The mirror wall is too bright near the fixture. The blinds show a smoother gradient and less slat detail than the photo. The fixed mirror image does not track the changed viewpoint. | Check the fixture size and white balance before changing roughness. Keep the window dark. Evaluate the mirror separately in R2.7. |

IMG_6762 shows a bright, broad tabletop patch and broken highlights along the creased leather. It is an extra observation from a different position. The precise source of the patch remains uncertain. The rendered bright patch alone does not establish a window contribution. IMG_6761 was excluded from the night match.

**Finish motion.** The separate PBR leather run shows a soft band moving over the upper cushions and arm. Enabling the local probe makes the sofa paler and does little to recover the broken creases in IMG_6762. Test normal and roughness variation before raising reflection strength. In the bench-only run the seat darkens with global fallback. The local probe restores a broad sheen with little change across the seven positions. The moving table highlight is much more conspicuous. At the negative X limit of view 3 the stand enters the lower right edge. That is a framing issue. No abrupt probe boundary was visible on this short path. The path does not establish accuracy at the partition opening.

### Performance and integrity

The [trial report](../tests/performance/rendering-r2.6.8.4.json) records Chrome 159.0.8154.108 on the Metal 3 adapter. Project 19, scene 258 used the three saved night sources, the assigned HDR at zero intensity and the original materials. Four fresh browser runs paired 180 and 360 measured frames with forward and reversed camera and probe order. Each sequence used 30 warmup frames, overlapping submissions and one final queue drain. The 21 GPU timestamp samples per condition were collected separately. All numbers below are the range of per-trial statistics in milliseconds. Shadows off was a separate GPU diagnostic after the playback sequences.

| View | Saved GPU median / p95 | Local probe median / p95 | Shadows off median / p95 |
| --- | --- | --- | --- |
| Piano | 8.72–10.81 / 14.75–15.66 | 8.52–11.53 / 13.30–15.47 | 5.37–6.82 / 8.59–9.50 |
| Map | 8.26–10.75 / 13.50–15.34 | 8.98–10.68 / 14.03–14.94 | 5.77–6.75 / 7.73–9.04 |
| Entrance | 8.72–9.63 / 12.85–14.03 | 8.85–10.36 / 13.70–14.81 | 5.96–7.01 / 7.80–9.24 |

- **Playback.** Host submission medians were 1.5–1.9 ms and p95 was 1.8–2.9 ms. Callback median was 16.7 ms and p95 was 16.7–16.8 ms. None of 6,480 intervals exceeded 25 ms. Drains were 7.2–9.6 ms at 180 frames and 7.2–11.9 ms at 360. Headless Chrome logged display-link warnings. These intervals describe scheduling on this machine. The saved and local GPU ranges overlap. Shadow sampling has a larger, repeatable cost even when the depth maps are cached.
- **Startup and refresh.** Room open through the first completed frame and WebP encoding took 3.18–5.27 s after viewport creation. First probe refresh took 62–85.2 ms. Warm refresh including queue completion took 26.3–35.8 ms, with three of eight above 33 ms. The playback comparison toggled sampling on a resident cube. No camera movement or playback replaced it.
- **Memory.** The environment ledger held 17,088,496 bytes without the probe and 21,282,816 with it. Refresh peaked at 34,062,320 and release returned to the initial value. Separately, two 512² six-face depth32float point maps and one 1024² depth32float spot map represent 16 MiB of depth storage. These are scoped counts and exclude driver overhead.
- **Submission.** All unchanged samples had 251 mesh batches, 251 indexed draws, two other draws and 755 buffer writes totaling 198,964 bytes. Returning the camera to its saved pose added four writes and 2,368 bytes. Moving the table 15 cm produced 3,594 draws including 3,592 indexed, with 768 writes and 199,796 bytes. There were zero queue texture writes in those frames. The extra 3,341 draws are consistent with 257 caster runs over 13 shadow views. These counters came from separate instrumented frames.

**Moving caster.** In the [separate entrance test](../tests/performance/rendering-r2.6.8.4-edits.json) the table traveled 15 cm along X and back every 60 frames, with no local probe. The hard shadow followed the table. The control used the same pose preview at zero displacement. GPU frame median / p95 went from 8.39 / 14.35 to 11.99 / 16.06 ms. Host submission went from 1.4 / 2.0 to 2.2 / 2.9 ms. The final drain rose from 7.5 to 11.3 ms. Both 180-frame sequences kept a 16.7 ms callback p95. This single paired run warrants profiling shadow invalidation before adding more samples.

**Checks.** The three saved and three local center views matched R2.6.8.3 byte for byte. The four runs reproduced all nine center images including the shadows-off diagnostic. An early direct position write rounded camera 2's saved offset to float32 in browser memory and broke the return-image check. That run was discarded. The shared movement helper now releases a temporary transform preview. The center render matched exactly after every tested return. The room, asset and file fingerprints matched for projects 12, 14, 17, 18 and 19.

### R3 experiments in priority order

1. **Establish a direct-light reference.** Use one fixture with a shared flux budget, 3000 K and a recorded camera white balance. Expose intensity units, distance falloff and source radius. Compare the two-bulb rating with a range of fixture losses. Check the bowl, wall near the mirror, piano and white score in the same exposure. The 3000 lm package rating does not give the transmitted flux.
2. **Bound shadow work before increasing quality.** Retain the static cache. Measure a moving table against a fixed room and count invalidated light faces, batches and instance uploads. Test caster filtering and partial invalidation. Verify a vacated shadow disappears as well as a new one appearing. Profile unchanged instance writes separately.
3. **Compare finite emitters and shadow filtering.** Use the 13-inch bowl as a size reference. Hold total power fixed and compare the current point, a finite source approximation and distance-dependent penumbrae. The stand's feet should stay grounded while the piano shadow softens away from the wall. Recheck clipping near the mirror and temporal stability at the blinds.
4. **Separate contact from bounce.** Test clean albedo first. Compare no AO, SSAO and GTAO for contact only. Inspect thin edges, corners and halos during travel. Compare ceiling and adjoining-room bounce independently, retaining the dark window and unlit hallway. Take residual indirect-light needs to the R6 bake investigation.

Keep R4 responsible for authored exposure and tone mapping. R2.7 can evaluate a planar mirror and screen-space reflections separately. Use the moving tabletop highlight and the off-screen entrance fixture as failure cases. Reflections alone cannot repair the dark floor or wall shadows.

### Reproduce the review

Use the local editor API and the unchanged room projects. Keep captures and private photographs outside Git. Place oriented 4∶3 JPEG copies of IMG_6756, IMG_6757 and IMG_6763 in the output directory as `photo-1.jpg`, `photo-2.jpg` and `photo-3.jpg`. Only the local viewer reads them.

```sh
out=/tmp/r2684
mkdir -p "$out"
node tests/performance/run-night-review.mjs "$out"
for mode in baseline plain; do
  node tests/performance/run-room-night.mjs "$out/$mode" "$mode"
done
for mode in leather bench; do
  node tests/performance/run-room-night.mjs "$out/$mode" "$mode" --motion
done
node tests/performance/run-night-edits.mjs "$out"
cp tests/performance/night-review.html "$out/index.html"
```

Open `index.html` locally. The divider compares matching poses. The motion control steps through actual renders. The table test uses the entrance camera. The review runner compares the scene and asset fingerprints before and after all timing trials. The edit runner checks them again against the report. Both use a browser proxy that rejects writes. The benchmark report records capture hashes, camera settings, frame distributions and resource counts. The separate edit report isolates moving-caster cost.
