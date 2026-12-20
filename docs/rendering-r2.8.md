# R2.8 — Music Room environment review

December 19, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Nighttime study](rendering-r2.6.8.md) · [Reflection decisions](rendering-r2.7.md#r276--integration-decision)

## R2.8.0 — Working copy and baseline

Open **The Music Room — Environment Review** in the local editor and switch to Output. The saved camera is **Reference Photo**. Use this project for R2.8. Keep the Interior Lighting Study and earlier rooms as controls.

| Local record | Interior Lighting Study | Environment Review |
| --- | ---: | ---: |
| Project / scene | 19 / 258 | 20 / 259 |
| Root folder / root node | 1263 / 1276922264 | 1506 / 353405512 |
| Default camera node | 217350773 | 1126844937 |
| HDR asset / scene environment revision | 5 / 2 | 6 / 1 |

The copy uses fresh database IDs and separate files for the 101 PNG textures and Lebombo 2K HDR. The [copy audit](../tests/performance/room-copy.mjs) resolves local references before comparing hierarchy, components, camera, materials, shaders and texture contents. Each project has 243 folder entries including the root, 1,301 objects, 2,531 components, 1,205 drawable placements, 132 materials, three shaders and no animation clips. The original five projects matched their archived fingerprints.

### Fixed conditions

- Use the saved nighttime lighting. The entrance fixture and the adjoining room above the partition and through the passage are the three active sources. Keep the window and hallway lights off.
- Keep Lebombo 2K assigned at intensity 0, rotation 45°, Default background and background intensity 1. Leave the probe unassigned. Retain the photographic mirror insert. Exclude both R2.7 prototypes.
- Preserve the three camera poses, materials and framing at 1400 × 1050. Reference Photo, Reference Photo 2 and Reference Photo 3 correspond to the piano, map and entrance with vertical fields of view of 52.3°, 52.2° and 54°.
- Label positive HDR, manual probe and PBR material variants separately. Rotation at zero intensity cannot demonstrate highlight movement. The saved bench and leather use legacy Lit materials. Use temporary PBR variants when evaluating their reflection response.

### Reproduction

With the local editor API on port 3000 and WebGPU Chrome available, run from the repository root before editing the copy.

```sh
node tests/performance/room-copy.mjs --review 19 20
node tests/performance/run-environment-baseline.mjs /tmp/r280
```

The standalone audit needs only the API. The [browser runner](../tests/performance/run-environment-baseline.mjs) repeats that audit and checks project fingerprints around the run. Each fresh browser uses a GET-only proxy. Forward and reverse runs swap project order, camera order and the order of saved and direct-only rendering. The direct control temporarily detaches the HDR binding while keeping its textures resident. Keep the six PNGs outside Git. The [baseline report](../tests/performance/rendering-r2.8.0.json) stores the shared results and hashes.

### Baseline results

The saved and detached controls produced byte-identical PNGs for each of the three views. The saved WebPs also matched the [R2.6.8.4 night controls](../tests/performance/rendering-r2.6.8.4.json). Switching back to Reference Photo restored the initial frame. Each steady frame used 251 batches, 253 draws, 755 buffer writes totaling 198,964 bytes and zero texture writes. The assigned environment retained 17,088,496 logical bytes even at zero intensity. These short captures establish identity. Sustained playback and the cost of loading the HDR belong to R2.8.2.

## R2.8.1 — Visual review

**Keep the saved night lighting as the control.** The local probe helps separate the piano and coffee table from their shadows. It does little for the largest discrepancies with the photos. The hard piano shadow, dark carpet, bright entrance wall and smooth upholstery remain. A positive outdoor HDR adds conspicuous cool highlights to the piano.

### Reproduce the comparisons

Run the [visual runner](../tests/performance/run-environment-visuals.mjs) against the unchanged project 20 with the editor API on port 3000. The [offline check](../tests/performance/environment-visual-results.mjs) reads the [archived measurements](../tests/performance/rendering-r2.8.1.json) without the editor. Supplying a fresh output directory also verifies every generated WebP.

```sh
node tests/performance/run-environment-visuals.mjs /tmp/r281
node tests/performance/environment-visual-results.mjs /tmp/r281
node tests/performance/environment-visual-results.mjs
```

Open the generated `index.html`. For the photograph options, place oriented JPEG copies of IMG_6756, IMG_6757 and IMG_6763 alongside it as `photo-1.jpg`, `photo-2.jpg` and `photo-3.jpg`. Keep images outside Git. Use the divider to compare the saved frames. The **Play motion** button cycles through seven camera positions, −18 to +18 cm along world X in 6 cm steps. Only the center pose has a corresponding photograph. The sweeps check continuity, with no claim of continuous playback performance.

### Night references and motion

| View | Comparison |
| --- | --- |
| Piano · IMG_6756 | The four framed prints, sheet music and keyboard align closely. More of the map and stand appear at left. The warmer wall and angular cast shadow behind the piano draw attention away from the instrument. The local capture lifts the front panel as the foreground table moves across it. |
| Map · IMG_6757 | The cabinet and sofa take up more of the frame. The map and carpet are darker. Camera travel reveals the drawer faces and changes the overlap of the table legs with the bench. The probe makes the table edge easier to read but leaves the hard floor shadow. |
| Entrance · IMG_6763 | The bright strip travels along the near table edge and broadens with the probe. The mirror frame moves with the wall while the photographed contents stay fixed within it. The wall above the switch is too bright, the slats are less distinct and the sofa lacks the creased sheen in the photo. A stand enters the lower right at the negative X limit. |

### Lighting controls

The [study](../tests/performance/environment-visuals.mjs) uses the production Output renderer in isolated browsers with a GET-only proxy. Saved lighting and the manually refreshed probe matched all 42 corresponding [R2.6.8.4 captures](../tests/performance/rendering-r2.6.8.4.json) byte for byte. The local box is centered at (0, 1.4097, 0.70935) m with dimensions 3.7084 × 2.8194 × 4.8387 m, intensity 1 and 0.15 m fade. It uses zero global intensity. No abrupt boundary was apparent on these paths. They do not establish coverage in the adjoining room.

The rotation comparison uses Lebombo at intensity 0.12 without a probe. At 45° a cool stripe appears below the piano keys and along the upper moulding. At 135° it recedes and the front panel changes. The bright entrance tabletop edge persists at both angles. At zero intensity, changing rotation left the pixels unchanged in all three center views. Disabling the probe also restored each saved view.

| Center view | Probe versus saved | HDR 45° versus saved | HDR 135° versus 45° |
| --- | ---: | ---: | ---: |
| Piano | 235,376 | 551,092 | 117,091 |
| Map | 176,546 | 476,727 | 68,241 |
| Entrance | 293,387 | 549,654 | 171,378 |

Counts use the saved materials and a maximum absolute RGB channel change of at least eight levels before compression. They measure the extent of a change, independent of whether it improves the match. The [inspection rectangles](../tests/performance/room-pixels.mjs) apply to the center poses only and can include neighboring geometry.

### Fixture exit and fallback

Pitching the entrance camera from −0.20 radians relative to the saved pitch back to zero reduced visible fixture pixels from 4,575 through 3,960, 2,373 and 548 to zero for the last three samples. Temporarily hiding the fixture geometry while retaining the light and the same probe changed no pixels below row 300. The local response persisted off screen. At the saved entrance, 328,115 pixels changed with the probe, all below that row.

A fresh capture omitting only the fixture geometry changed 25,362 entrance pixels, just one by eight or more levels. In the tabletop patch, the maximum change was one level. The probe reflects the lit room even when the fixture leaves the camera. The broad highlight cannot be attributed to the visible fixture geometry from this test. Keep the window and hallway dark.

### Bench and leather

**Partial visual acceptance.** The saved Lit bench seat in the piano view and the leather back in the entrance view showed zero changed pixels in their respective inspection patches for either probe or rotation. A separate browser replaced the bench and five leather finishes with the interior PBR shader. It retained their textures and used gain 4, metallic 0 and roughness 0.28 for the seat and 0.42 for leather. Compare lighting within that variant because the shader change also alters base shading.

| PBR inspection patch | Probe versus zero HDR | HDR 135° versus 45° |
| --- | ---: | ---: |
| Piano view, bench seat | 26.72 | 17.19 |
| Entrance view, leather back | 11.97 | 14.43 |

Values are mean maximum absolute channel differences on a 0–255 scale. Both finishes respond to rotation. With the probe, a broad highlight shifts across the cushion tops during camera travel. The bench gains a fairly uniform sheen. Its highlight motion is too subtle to confirm the desired effect. These differences establish a lighting response but cannot separate diffuse brightness changes from specular movement. The smooth leather still lacks the broken highlights of the reference. Test variations in surface normals and roughness before increasing reflection intensity.

All six project fingerprints were unchanged. The diagnostic materials, HDR rotations and probe were temporary. No saved defaults changed.

## Remaining review

- **R2.8.2 — Performance review.** Apply the [R2.0 protocol](rendering-r2.0.md#proposed-performance-checks-for-r28). Separate cold preparation, probe refresh, edits, playback, uploads and disposal. Include the no-asset path and active previews.
- **R2.8.3 — Final assessment.** Record regressions, recommended defaults, remaining technical debt and priorities for R3. Verify the original rooms again.
