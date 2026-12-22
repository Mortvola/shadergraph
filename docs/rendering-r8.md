# R8 — Lighting and material calibration

**R8.6 review complete, December 22, 2026.** [Rendering plan](rendering-system.md#r8--lighting-and-material-calibration) · [R7.7 review](rendering-r7.7.md) · [Matched views](rendering-comparisons/calibrated/index.html)

The goal is one nighttime lighting and material setup that holds up from all three Music Room cameras. First establish where the color and brightness errors enter the image. Use that evidence to decide whether to correct the renderer, change authored assets or document a limitation.

## Starting evidence

- **Orange entrance.** In [R6.8](rendering-r6.8.md#what-changed), replacing five surface textures with gray changed the mirror-wall patch's scene-linear RGB from (9.230, 1.344, −0.066) to (3.509, 0.655, 0.047). Full bounce left the latter value unchanged. Check how texture decoding, direct light and camera processing each affect the result.
- **Cool shadows.** The blinds look blue with the window dark. The [receiver audit](rendering-r6.8.md#why-several-surfaces-barely-changed) found no PBR pixels in the sampled blinds, ceiling, entrance leather or mirror wall. Those pixels cannot receive the current diffuse bake. The region beneath the table did brighten. Use it as a positive control.
- **Missing highlights.** The tabletop lacks the broad highlight in IMG_6762 and the sofa lacks the creases visible in IMG_6763. Check what the surfaces can reflect before changing their roughness.

## Fixed controls

Preserve **The Music Room — Lighting Calibration** (local project 21, scene 260) and the [R7.7 archive](../tests/performance/rendering-r7.7.json). Use isolated copies for experiments. Keep the Geometry Study and original projects untouched. Record the working copy, source revision, asset fingerprints, camera references and settings with each comparison.

| Camera | Node | Vertical FOV | Night reference | Regions to inspect |
| --- | ---: | ---: | --- | --- |
| Reference Photo | 403978098 | 52.3° | IMG_6756 | Piano, score, sofa, table and floor contact |
| Reference Photo 2 | 158554910 | 52.2° | IMG_6757 | Map, music stand, table drawer side and partition |
| Reference Photo 3 | 1506094774 | 54° | IMG_6763 | Door, mirror wall, blinds, bench, sofa and tabletop |

Use IMG_6762 for a second highlight check. Its framing differs. Reserve IMG_6761 for daylight. Keep photographs local and publish the render pairs, region definitions and derived observations.

- Preserve the saved poses and lenses. Capture stopped Output at 1400 × 1050, 1×, Linear HDR, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder. Keep environment intensity zero and local reflections off for the baseline.
- Keep the window and hallway dark. Use the entrance fixture at 3000 K and 1,800 lm. This is the working estimate after fixture losses. The two bulbs have a combined 3,000 lm rating. Keep the [measured room and fixture geometry](rendering-r2.6.8.md) fixed.
- Preserve the two live adjoining-room lights above the partition and through the passage. They approximate spill from the adjoining 3000 K room. Record their actual legacy RGB values separately from the physical fixture settings.
- Reproduce the original finishes, the [five neutral texture substitutions](../tests/performance/clean-surfaces.mjs) with direct lighting, and the same neutral setup with Full bounce. Compare one variable at a time. Rebuild stale lighting before evaluating a bake. Keep bounce optional.

## Milestones

### R8.0 — Establish the comparison method

**Completed December 22, 2026.** See the [R8.0 measurements, tolerances and reproduction steps](rendering-r8.0.md). Run `npm run test:calibration` for offline verification. The mirror-wall and blinds samples stayed unchanged across the direct and Full renders. The under-table sample responded to bounce.

Start with `npm run test:workflow-review` and [repeat the live captures](rendering-r7.7.md#reproduction). Build a small test scene with a known neutral diffuse surface, a gray ramp and matched legacy and PBR surfaces. Use one physical light at known distances and angles. Include a dark frame and a neutral light control.

Record signed scene-linear RGB before display processing and display values after tone mapping. Preserve negative and out-of-range samples for diagnosis. Convert tagged captures and photographs to a common color space before comparing them. Record the conversion, crop and orientation. Mark corresponding surface regions separately in each photograph and render. Exclude edges, occlusions and specular highlights from diffuse samples.

Measure relative luminance, red/green and blue/green ratios on sufficiently bright patches, clipping and highlight area. Record the dark-sample cutoff. Repeat unchanged captures and vary patch boundaries slightly to estimate uncertainty. Set tolerances for each metric before tuning. Phone processing and unknown exposure limit the photographs to relative comparisons. Use the controlled scene for numerical correctness.

**Exit criteria.** Publish the fixture, region coordinates, baseline measurements, tolerances and repeatable commands. Reject mismatched render poses or settings. Demonstrate that a known exposure change and a known color change register independently.

### R8.1 — Isolate the orange entrance

**Completed December 22, 2026.** The [entrance trace and controlled reproduction](rendering-r8.1.md) isolate amplification of warm physical light in legacy Lit materials. The camera neutralized the matched PBR control.

With bounce off, compare all lights off, fixture alone, spill alone and the full night setup. Repeat with original and neutral finishes. Trace the door, mirror wall and score through texture input, material output, direct lighting, white balance and tone mapping. Compare the controlled surface at two distances against the expected attenuation outside the source radius. Check the temperature conversion and camera adaptation independently.

**Exit criteria.** Identify the first stage showing an unexpected red bias or negative channel, or bound the remaining uncertainty. Show whether the effect follows the material, light, camera or a combination. Preserve a reproduction for any renderer defect.

### R8.2 — Isolate cool shaded surfaces

**Completed December 22, 2026.** The [light isolation and receiver measurements](rendering-r8.2.md) show how the spill colors and legacy ambient term interact with 3000 K white balance. The under-table control responded to bounce. Investigate the bench's missing PBR coverage in the bake separately.

Use the same fixed camera settings. Disable each adjoining-room light separately. Inspect the blinds, leather, score, partition and under-table control. Record shader path, PBR coverage, direct contribution and valid bake coverage per region. Compare equivalent neutral PBR and legacy materials under identical lighting. Check texture color space, authored ambient terms and shadow visibility before changing global color balance.

**Exit criteria.** Report which source or material path contributes the blue bias in each region. Distinguish missing receiver support from a valid receiver getting little light. Confirm the under-table control responds to bounce and the hallway and window remain dark.

### R8.3 — Calibrate diffuse lighting and camera response

**Completed December 22, 2026.** Freeze the [direct calibration](rendering-r8.3.md) at +0.5 EV and 3000 K for R8.4. [Compare the original, direct and Full views](rendering-comparisons/diffuse/index.html). Investigate localized bright spots in the Full bake before enabling it.

Use the R8.1 and R8.2 findings together. Correct confirmed calculation errors with focused regression tests. For authoring issues, tune the working copy. Establish fixture response first, then the two spill contributions, then optional bounce. Check exposure and white balance last against the gray ramp and room samples. Keep a fixed 0 EV and 3000 K comparison for every candidate. Record the reason for deviations from the baseline.

**Exit criteria.** One shared setup improves both entrance and shaded-region measurements beyond R8.0 uncertainty without losing score detail, clipping the doorway or flattening floor contact. Report unresolved tradeoffs if no candidate passes. Keep the prior control available.

### R8.4 — Calibrate material reflections and highlights

**Completed December 22, 2026.** [Compare the probe variants](rendering-comparisons/reflection/index.html) and see the [R8.4 measurements and placement settings](rendering-r8.4.md). Keep the table probe optional. The piano, leather and alternate tabletop highlight remain limited.

Freeze diffuse lighting. Check the reflected surroundings, material model, roughness map encoding, normal detail and coat on the wood, piano and leather. Compare local reflections off and on separately. Inspect highlight position, width, peak and movement through a short camera translation. Use IMG_6762 as a visual cross-check. Record any geometry limitation separately.

**Exit criteria.** Highlights respond to view changes, preserve surface texture and improve the reference match without painted highlights or extra compensating lights. Verify diffuse regions remain within tolerance and report the cost of any optional reflections.

### R8.5 — Apply the calibration to the Music Room

**Completed December 22, 2026.** [The Music Room — Calibrated Night](rendering-r8.5.md) is saved as project 22, scene 261. [Compare all three cameras](rendering-comparisons/calibrated/index.html) before and after refreshing the optional table probe.

Create a named, reviewable project copy with independent versions of assets that need editing. Check shared dependencies before changes. Restore detailed finishes and remove embedded lighting only where a tested replacement exists. Apply the accepted settings across all three cameras. Save, reopen and recapture each view. Compare the finished room against the original finishes as well as the neutral diagnostic views.

**Exit criteria.** Publish the copy's project and scene identifiers, changed assets, saved settings and three matched comparisons. Verify camera references, material assignments, lighting and bake status after reopening. Confirm the source project and shared assets are unchanged.

### R8.6 — Final visual and performance review

**Completed December 22, 2026.** The [final review](rendering-r8.6.md) compares the original and saved copy in both orders. Keep direct lighting as saved, table reflections on demand and Full bounce experimental. The GPU and host targets remain open.

Repeat the [performance protocol](rendering-system.md#comparison-and-performance-protocol) on the same hardware in forward and reverse order. Compare the unchanged control and calibrated copy. Separate cold loading, bake, probe refresh, edits and capture from warmed still, moving-table and moving-camera playback. Report median and p95 host, GPU and frame intervals, late frames, draws, batches, uploads, resident GPU resources and sampled peak memory.

Retain the 16.67 ms GPU and 5 ms host p95 targets. Investigate repeatable regressions separately from existing misses. [R7.7](rendering-r7.7.md#performance) measured 16.712 ms GPU p95 in one reverse moving-table Full run. Keep the [camera timing investigation](rendering-r4.md#timing-investigation-and-remaining-work) open. Avoid per-frame diagnostic readbacks, property traversal or asset resolution during ordinary playback.

**Exit criteria.** Publish the measurements, visual findings, regression tests and remaining limitations. Give a recommendation for each optional effect based on visual benefit and cost. Verify preview and playback leave saved data and undo history unchanged.

## Decision rules

A renderer change needs a controlled reproduction and a test that also protects unaffected materials and existing scenes. Keep room-specific adjustments in the working copy. If an experiment is inconclusive, document the missing evidence before tuning another variable. New camera effects, automatic photo matching and changes to global defaults require a separate decision.
