# R2.6.8 — Music Room interior lighting audit

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Probe review](rendering-r2.6.md#r267--music-room-visual-and-performance-review)

**Status — Reference record complete.** The scene audit, working copy and lighting comparisons are pending. The aim is to explain the nighttime photographs with one lighting setup across all three cameras and identify what the renderer needs next.

## Photographic references

The photographer confirmed that **no light enters through the window at night**. The hall lights were on. The blinds can reflect indoor light. The source of the broad tabletop highlight is still unresolved. Keep original HEIC files outside the repository.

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
| Hallway | The lights were on during the night photographs. Isolate spill through the 42-inch opening. Hall output and color temperature are unknown. |
| Window and environment | Keep incoming window light off. Preserve the closed blinds. Compare the generic Lebombo panorama separately to detect outdoor light or color leaking into indoor surfaces. |

## Work and acceptance criteria

- [x] **R2.6.8.0 — Reference record.** Consolidate measurements, derived values, lighting conditions and uncertainties.
- [ ] **R2.6.8.1 — Inventory and independent copy.** Read the R2.6.7 study (local project 18, scene 257). Inventory lights by name, placement, type, color, intensity, attenuation, shadows and intended role. Trace ambient terms, environment settings, fixed reflections, baked shading, material gains and legacy surfaces. Compare the saved architecture with the measurements. Create a separate project with independent assets before editing. Record its IDs, verify ownership and compare all three Output views to the control after reopening.
- [ ] **R2.6.8.2 — Geometry.** Fit the vault, partition, openings and fixture in the copy. Model enough surrounding geometry to block implausible light paths. Record residual measurement errors and uncertain dimensions. Keep the cameras and initial lighting fixed for geometry comparisons. Reassess the earlier 2.444 m tall probe box against the vault and open boundaries.
- [ ] **R2.6.8.3 — Lighting baseline.** Preserve the initial control. Disable compensating lights in groups and isolate baked contributions where possible. Capture fixture only, then add adjoining-room and hall spill individually and together. Record proxy lights and all intensity assumptions. Keep exposure and materials fixed during light comparisons. Check global fallback, then manually refresh one fitted probe after relevant edits. Compare PBR leather and bench finishes separately.
- [ ] **R2.6.8.4 — Findings and priorities.** Publish matched views and motion observations for the piano, leather, bench, table, blinds and contact shadows. Distinguish geometry and material errors from direct-light, bounce, reflection and exposure limitations. Record costs, unresolved assumptions and recommended R3 experiments. Verify that all existing room projects remain unchanged.

Follow the [comparison protocol](rendering-system.md#comparison-and-performance-protocol) at 1400 × 1050 with saved camera poses. Keep renders and source photos outside Git. Record reproducible settings, comparison results and performance measurements in the review. Track the [R2.6.7 timing issues](rendering-r2.6.md#playback-results) separately from visual accuracy.
