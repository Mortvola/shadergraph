# R6.8 — Music Room review

December 21, 2026 · [Interactive comparison](rendering-comparisons/bounce/index.html) · [Measurements](../tests/performance/rendering-r6.8.json) · [R6 plan](rendering-r6.md)

**Keep the bake optional.** The clearest improvement is the separation of furniture from the floor. The strong orange entrance, blue blinds and dark seating remain. The scene needs a material and lighting calibration pass before adopting baked lighting as its default.

## Controls

The read-only study uses project 21, scene 260. It keeps the three nighttime cameras, 1400 × 1050 Output, Manual 0 EV, 3000 K white balance, zero tint and Reinhard Shoulder. The entrance fixture uses 1,800 lm at 3000 K. The hall and window stay dark. Environment intensity is zero and local reflections are disabled. The photographs are IMG_6756, IMG_6757 and IMG_6763.

1. **R6.0 original.** The new baseline reproduced the archived hashes, signed scene-linear samples and display samples for all three cameras.
2. **Direct only.** In a temporary browser profile, replace the five [wall, plaster and carpet textures](../tests/performance/clean-surfaces.mjs) with uniform sRGB gray. This removes painted lighting along with color and surface detail. Only the fixture and two live adjoining-room lights are active. The latter approximate incoming spill [above the partition and through the passage](rendering-r2.6.8.md). They remain movable and excluded from transport.
3. **Full bake.** Keep the direct control unchanged and add one bounce from the fixture. Mark 1,083 mesh placements static and leave the 122 table placements movable. Use [R6.7 Full](rendering-r6.7.md), close and reopen the scene, then measure the restored result. Compare columns two and three to isolate bounce.

| Night view | R6.0 original | Direct only | Full bake |
| --- | --- | --- | --- |
| Piano | [Original](rendering-comparisons/table/original-1.webp) | [Direct](rendering-comparisons/bounce/direct-1.webp) | [Baked](rendering-comparisons/bounce/baked-1.webp) |
| Map | [Original](rendering-comparisons/table/original-2.webp) | [Direct](rendering-comparisons/bounce/direct-2.webp) | [Baked](rendering-comparisons/bounce/baked-2.webp) |
| Entrance | [Original](rendering-comparisons/table/original-3.webp) | [Direct](rendering-comparisons/bounce/direct-3.webp) | [Baked](rendering-comparisons/bounce/baked-3.webp) |

## What changed

Display values are means of the three 8-bit channels in fixed rectangles before image compression. The labels locate patches, which can include background and foreground. Dashes indicate additional measurements outside the R6.0 sample set.

| View and patch | Original | Direct only | Full bake |
| --- | ---: | ---: | ---: |
| 1 · piano side and wall | 86.0 | 75.0 | 75.0 |
| 1 · music stand feet | 49.7 | 46.6 | 56.2 |
| 1 · score | 150.9 | 150.9 | 150.9 |
| 2 · ceiling | — | 158.8 | 158.8 |
| 2 · stool | 23.3 | 24.1 | 25.8 |
| 2 · table foot | 41.3 | 51.2 | 60.7 |
| 3 · blinds | 121.9 | 121.9 | 121.9 |
| 3 · leather | — | 41.4 | 41.4 |
| 3 · tabletop | — | 85.4 | 90.6 |
| 3 · under table | 13.5 | 45.0 | 56.5 |
| 3 · mirror wall | 154.4 | 166.5 | 166.5 |

- **Piano.** The carpet around the stand brightens, but the projected stand shadow remains hard. The instrument case is nearly black. The reference shows warm wood and cream paper. The piano front, keys and score still look cool and the leaves behind the lamp are difficult to distinguish. The bright patch near the right table foot warrants a separate shadow and visibility check.
- **Map.** The table apron and carved feet gain definition. The stool legs remain difficult to separate from the case. The strip of vaulted ceiling is visibly brighter than the wall, with a hard boundary at the partition. The photo has a gentler transition. Replacing the carpet with gray removed its pattern, making the straight shadow boundaries more conspicuous.
- **Entrance.** Look at the near left corner of the table. The direct-only apron is almost black. Bounce reveals its wood and softens the darkness under the tabletop. The sofa lacks the photograph's broad leather highlights. The blinds are blue even with no window illumination. The door and mirror remain intensely orange. In the mirror-wall patch the original linear RGB was (9.230, 1.344, −0.066). Neutralizing the textures changed it to (3.509, 0.655, 0.047) before baking. The bake left that value unchanged. Investigate the original material and direct light response before adjusting exposure.

### Why several surfaces barely changed

An untimed diagnostic frame reads the packed normal attachment before postprocessing reuses it. The [deferred shader](../src/Renderer/shaders/deferredCombine.ts) applies bounce only to pixels tagged as PBR, including coated surfaces. PBR pixels covered **38.9%, 33.4% and 37.5%** of the three frames. This is an upper bound on reception. Some eligible pixels may have no valid lighting sample.

The ceiling strip, blinds, entrance-view leather and mirror-wall patches had **zero PBR pixels**. Only 84 of 11,880 score pixels and 497 of 37,200 piano-side pixels were tagged PBR. In contrast, every pixel in the table-foot and under-table rectangles was eligible. An atlas tile alone cannot make a legacy shader display bounce.

### Adjoining room

With the bake installed, switch off one live proxy at a time and restore it before the next measurement. The table counts pixels with a maximum absolute RGB channel change of at least 8 out of 255. Each frame has 1,470,000 pixels.

| View | Above partition | Through passage | Fixture bounce alone added to direct |
| --- | ---: | ---: | ---: |
| Piano | 1,058,531 | 537,464 | 392,103 |
| Map | 627,190 | 420,467 | 332,575 |
| Entrance | 1,281,489 | 602,909 | 335,840 |

Both paths have a visible effect. The upper point light affects a particularly large area in the entrance view. Their contributions overlap. These fitted sources cannot establish the true intensity of light from the adjoining room or prove there are no leaks. Check the high contrast at the partition and the line across the carpet against a closed-opening control before retuning them.

## Acceptance checks

- **Shared material.** Grout bed and Ceiling above door use the same material object (734) with distinct placement keys. Mean incident RGB divided by π across their level-zero tile interiors was 0.00008 and 0.01035 respectively. These samples include extended edge texels and demonstrate separate atlas data independently of final material shading.
- **Movable table.** Bake once at rest and once translated 15 cm. The complete saved checksums match. All 122 table placements were excluded from the atlas. At each pose the [shadow test](../tests/performance/lighting-review.mjs) toggled only the 118 table casters, keeping visible geometry fixed. The visible shadow center moved from x = 995 to 935 px. 27,769 pixels left the mask and 8,483 entered it.
- **Saved playback.** Reopening the scene restored the same Output image. The renderer retained the same uploaded result across all cameras, playback and the table movement. The restored result stayed Ready, the final frame matched the starting view, and measured frames submitted no texture writes.
- **Staleness.** Translating West wall 10 cm switched the panel to Stale and detached the GPU result. The stored checksum was unchanged. Clearing and restoring the wall reproduced the direct control.

## Performance

The first trial measured direct then baked, the second baked then direct. Each case used camera 3, 21 GPU samples and 180 playback intervals after 30 warmups. The table moved 15 cm out and back over 60 frames. All times are milliseconds. Paired columns follow trial order.

| Mode | Table | GPU median | GPU p95 | Host p95 | Queue drain | Draws |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Archived R6.0 | Fixed | 10.355 | 12.517 | 1.9 | 10.1 | 253 |
| Fresh R6.0 | Fixed | 13.042 | 23.593 | 2.5 | 11.9 | 253 |
| Direct | Fixed | 14.090 / 15.794 | 22.479 / 24.510 | 2.7 / 2.5 | 19.0 / 20.3 | 253 |
| Baked | Fixed | 16.450 / 17.760 | 25.428 / 24.510 | 3.2 / 2.1 | 10.8 / 21.0 | 259 |
| Archived R6.0 | Moving | 11.338 | 12.911 | 2.6 | 8.5 | 1,166 |
| Fresh R6.0 | Moving | 15.925 | 21.561 | 3.8 | 21.0 | 1,166 |
| Direct | Moving | 19.268 / 16.908 | 25.756 / 24.773 | 3.4 / 2.8 | 20.2 / 12.9 | 373 |
| Baked | Moving | 16.515 / 15.925 | 23.003 / 23.658 | 2.7 / 3.3 | 14.8 / 48.9 | 379 |

The new runs used Chrome 159.0.8154.113. Even the unmodified R6.0 workload exceeded the 16.67 ms GPU p95 target. Stationary median increased by 2.36 and 1.97 ms with reception. Moving medians went down, but the variable tails and 48.9 ms drain preclude claiming a speedup. Host p95 stayed under 5 ms. No playback interval exceeded 25 ms. Frame scheduling alone does not establish GPU headroom.

Static shadow reuse accounts for the moving draw reduction in both paired modes. The lightmap pass adds six draws. All cases retained 755 buffer writes totaling 198,964 bytes and zero texture writes per measured frame. The 16 × 14 × 16 field and 450 mapped charts (483,017 covered texels) used 23,232,276 additional resident bytes including the target, about 22.16 MiB. Full preparation and publication took 66.88 / 62.82 seconds. Restoring from IndexedDB on the already loaded scene took 521 / 399 ms.

## Follow-up

1. In a separate working copy, convert one wall and one representative sofa panel to PBR with measured or plausible base color and roughness. Preserve material texture detail without painted shadows. Compare each change with bounce off and on at fixed exposure. Verify PBR pixel coverage before spending more time on denser bakes.
2. Calibrate the two spill lights against the 3000 K fixture. Check the camera white balance and direct response with a neutral target near the mirror and blinds. A single global grade risks worsening one end of the room.
3. Profile full-frame GPU time and queue drain on an idle machine, including a no-bake control. Keep the 16.67 ms GPU target open. Investigate probe visibility at thin surfaces and the partition before increasing probe density.

## Reproduction

Run `npm run test:indirect` for the controlled browser tests and offline verification of the [archive](../tests/performance/rendering-r6.8.json) and comparison images. To repeat the study, use fresh destinations and the original Music Room API on port 3000. Run these sequentially with WebGPU timestamps. Only GET requests reach the editor server.

```sh
node tests/performance/run-indirect-baseline.mjs /tmp/control.json
node tests/performance/indirect-baseline-results.mjs /tmp/control.json
node tests/performance/run-indirect-review.mjs /tmp/forward
node tests/performance/run-indirect-review.mjs /tmp/reverse --reverse
node tests/performance/run-indirect-review.mjs /tmp/tags --coverage
node tests/performance/indirect-review-results.mjs /tmp/control.json /tmp/forward /tmp/reverse /tmp/tags
```

The [review](../tests/performance/indirect-review.mjs) leaves the server scene untouched. The [checker](../tests/performance/indirect-review-results.mjs) verifies deterministic observations and reports timing flags separately. Exact image hashes assume the reference browser and GPU path.
