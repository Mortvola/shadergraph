# R2.8 — Music Room environment review

December 19–20, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Nighttime study](rendering-r2.6.8.md) · [Reflection decisions](rendering-r2.7.md#r276--integration-decision)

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

## R2.8.2 — Performance review

### Reproduce the measurements

Run on an idle WebGPU machine with the local editor API on port 3000. Use a fresh directory outside Git. Run the two browser studies sequentially. The [playback runner](../tests/performance/run-environment-playback.mjs) accepts `--resume` after an interruption with unchanged inputs and code. Both runners use the GET-only proxy and compare project fingerprints before and after.

```sh
node tests/performance/run-environment-playback.mjs /tmp/r282
node tests/performance/run-environment-lifetime.mjs /tmp/r282
node tests/performance/environment-performance-results.mjs /tmp/r282
```

Run `node tests/performance/environment-performance-results.mjs` without the directory to verify the [playback archive](../tests/performance/rendering-r2.8.2-playback.json) and [lifetime archive](../tests/performance/rendering-r2.8.2-lifetime.json) offline.

### Controls

| Pair | Control | Enabled | Question |
| --- | --- | --- | --- |
| Global | Direct, binding detached | HDR at 0.12 and 45° | What does global lighting cost once the asset is ready? |
| Probe | Saved, assigned HDR at zero | Same night lighting with the R2.8.1 local probe | What does sampling the prepared probe add? |

The global pair keeps the panorama resident. A separate [lifetime run](../tests/performance/environment-lifetime.mjs) opens scene 259 with the asset reference removed from both API responses in memory. This isolates the default path before any environment loads. The instrumented run checks numeric edits, assignments, repeated probe captures and release. A separate [Inspector run](../tests/performance/environments.jsx) alternates between the independent, byte-identical HDR assets in projects 20 and 19.

Each pair uses fresh Chrome sessions in both orders at 180 and 360 intervals, reversing camera order too. The three stationary Output views use the saved 1400 × 1050 framing. Playback resets live settings, so the HDR trial reapplies its test intensity after Play starts. The runner checks the rendered image during playback against the pre-play capture and verifies the capture against R2.8.1. It samples 21 GPU frames per condition separately from overlapping playback. Each playback measurement follows 30 warmups, with a single queue drain at the end. Upload counters wrap a separate steady frame. No R2.7 prototype runs here.

Times are in milliseconds. GPU frame and pass arrays contain median and p95. Metal pass intervals can overlap. Use whole-frame timestamps for budgeting. Callback intervals measure scheduling in headless Chrome. They cannot establish physical presentation or input latency. The [R2.0 thresholds](rendering-r2.0.md#proposed-performance-checks-for-r28) guide investigation.

### Playback results

Chrome 159.0.8154.108 on Metal 3, December 20, 2026. Eight sessions covered 48 conditions, 1,008 timestamp samples and 12,960 measured playback intervals. Each group of four runs includes both orders at both durations. Each GPU column gives the median of four frame p95 values. The change column uses the median of the four within-run differences. The last column counts enabled trials over 16.67 ms.

| Pair | View | Control | Enabled | Paired change | Worst enabled | Over budget |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Global | Piano | 13.24 | 16.06 | +2.65 | 16.91 | 2/4 |
| Global | Map | 12.58 | 15.01 | +2.52 | 15.53 | 0/4 |
| Global | Entrance | 14.84 | 13.53 | +0.49 | 18.48 | 1/4 |
| Probe | Piano | 13.24 | 18.94 | +4.69 | 23.86 | 3/4 |
| Probe | Map | 15.24 | 13.76 | −0.23 | 15.47 | 0/4 |
| Probe | Entrance | 14.48 | 13.53 | −0.30 | 15.53 | 0/4 |

**Investigate the piano view first.** Each probe pair added over 2 ms there. The slowest frame p95 coincided with 21.69 ms deferred lighting p95, compared with 7.86 ms for the paired control. No static shadow rebuilds occurred. The global pair exceeded the 2 ms allowance in three of four runs at both the piano and map. The entrance HDR difference changed sign with order. The saved map control itself hit 17.96 ms once. Treat small negative differences as variability. Repeat the piano test with a fixed camera and isolate the combine pass before attributing the full difference to sampling.

| Mode | Worst host p95 | Worst callback p95 | Intervals over 25 ms per 3,240 | Max drain at 180 / 360 |
| --- | ---: | ---: | ---: | ---: |
| Direct | 4.0 | 16.8 | 0 | 24.6 / 34.2 |
| HDR | 5.4 | 16.8 | 2 | 22.4 / 22.5 |
| Saved | 4.9 | 16.8 | 0 | 33.0 / 21.1 |
| Local | 4.8 | 16.8 | 0 | 30.9 / 26.8 |

The reversed 180-interval HDR map run exceeded both the 5 ms host limit and 1% late threshold (2/180). Neither repeated in the longer runs. All callback p95 values met the 17 ms target. Drains did not rise consistently with duration. Two durations cannot rule out longer-term backlog.

All 48 conditions matched the R2.8.1 reference captures. Each had 251 batches, 253 draws, 755 steady buffer writes totaling 198,964 bytes and no texture writes. The HDR remained resident at 17,088,496 bytes even with its binding detached. The probe added 4,194,320 bytes. Capture and refresh were outside the measured intervals.

### Preparation and refresh

These are first uses in fresh browser sessions on this machine. Driver and operating system caches may already be warm. The timing hooks run only in test builds.

| Operation | First | Repeat |
| --- | ---: | ---: |
| Room assignment to ready binding | 285.8 | 168.1, 194.3 |
| First room draw through queue completion | 48.3 | 31.1, 48.3 |
| Probe capture through all six faces and queue completion | 54.0 | 26.9–33.2 |
| Probe filtering and publication | 40.1 | 13.4–20.8 |
| Entire manual probe refresh | 94.1 | 40.3–49.3 |

The room assignment test removes and reassigns the same map in memory. Each assignment downloaded and uploaded it once. The first async pipeline waits were 10.9 ms for conversion, 10.5 and 10.4 ms for diffuse reduction and convolution, 10.4 ms for specular and 5.1 ms for the BRDF table. The compute requests overlap. The synchronous deferred pipeline call measured below timer resolution. Compilation can still affect the first draw. The first probe capture included 16.7 ms preparing the capture variant, and filtering included 15.9 ms waiting on pipelines and the table. An extra test-only fence separates those phases. Keep refresh manual and outside continuous playback.

The Inspector alternated the two 2048 × 1024 panoramas six times each. The first project 20 preview took 325.4 ms. Download and source preparation before decode took 108.1 ms, decoding 111.0 ms, the upload call 6.2 ms and conversion through queue completion 45.4 ms. GPU timestamps measured 0.39 ms conversion, 0.66 ms reduction, 1.77 ms convolution and 16.58 ms specular filtering within that preparation. The first switch to project 19 took 334.7 ms. Median repeat previews were 220.7 and 196.3 ms respectively. Decode alone still took 99.9 and 96.5 ms. Investigate decode scheduling and first-frame delays separately from steady rendering.

### Edits and lifetime

The separate counter run used the entrance view with 180 measured intervals per condition. The unassigned path matched all three R2.8.0 direct PNGs, batches and uploads. It incurred zero environment lookups, downloads, uploads, lighting pipelines or texture allocations. No preview or room assignment preceded this check.

- Static playback with no asset, saved lighting, positive HDR or a local probe issued zero scene environment uniform writes, asset lookups, requests or filter dispatches. Rotation and intensity edits each produced exactly 180 writes to the 16-byte scene uniform in 180 intervals, with no rebinding, filtering or asset work. Their host p95 values were 2.7 and 2.6 ms. The scene revision and undo/redo labels were unchanged.
- The room peaked at 34,062,320 logical bytes. With a probe, resident usage was 21,282,816 bytes and total allocation was 24,175,000 bytes immediately after capture, including retiring resources. Both the 24 MiB steady and 64 MiB peak limits held. Clearing the probe returned allocation to 17,088,496 bytes.
- A preview lease held the same cube through scene closure. All three scene uniforms were destroyed. Releasing the last lease left the device-owned 262,144-byte BRDF table. The separate Inspector-only run peaked at 33,800,176 bytes, submitted zero idle frames, destroyed all 60 tracked buffers and textures, and ended at zero bytes. These are logical resource counts. Driver overhead and physical memory reclamation are outside this measurement.

All six room fingerprints matched before and after each study. No saved settings changed.

## R2.8.3 — Final assessment

**Complete the R2 review and proceed to R3 with the current defaults.** The environment system preserves the unassigned rendering path and supports optional indoor reflections. Visual acceptance is partial, and the piano view still misses the 60 Hz GPU target. Keep the review projects unchanged so later lighting experiments have a stable reference.

### Acceptance and regressions

| Check | Finding | Decision |
| --- | --- | --- |
| Existing scenes | All three unassigned PNGs matched the direct controls. The 42 saved and probe captures matched the earlier night study. Batches and steady uploads were unchanged. | No rendering or submission regression detected in these controls. |
| Camera movement and rotation | The temporary PBR leather showed a moving band. Bench motion remained inconclusive. Positive HDR rotation moved highlights on the piano and changed both PBR patches. The saved Lit seat and leather patches showed no response. | [Partial acceptance](#bench-and-leather). Keep the original finishes. Require visible motion on the bench before closing this item. |
| Off-screen reflections | The [probe response persisted](#fixture-exit-and-fallback) when the fixture left the screen. Disabling the probe restored all three saved views. | Retain [box fade and global fallback](rendering-r2.6.md#r264--box-projection-influence-and-fallback). The fixed mirror still lacks parallax. |
| Steady playback | The probe added a median 4.69 ms to piano GPU frame p95. Three of four runs exceeded 16.67 ms. Positive HDR exceeded the target twice at the piano and once at the entrance. | The [frame budget](#playback-results) remains open. Callback cadence alone cannot establish smooth presentation. |
| Preparation and lifetime | The first probe refresh took 94.1 ms and repeats took 40.3–49.3 ms with a diagnostic fence. Static playback did no environment preparation. Allocation and release checks passed. | Keep refresh manual. The extra fence and different sampling controls prevent a direct regression claim against R2.6.8.4. |

On December 20 the [read-only fingerprint check](../tests/performance/room-fingerprints.mjs) matched projects 12, 14, 17, 18, 19 and 20 individually against the [R2.8.0 archive](../tests/performance/rendering-r2.8.0.json), including their asset files and scene trees. The offline visual, playback, lifetime and R2.7 reflection checks also passed. This assessment uses the recorded trials on one Metal 3 device.

### Recommended defaults

- **New scenes.** Keep the [schema defaults](../src/Properties/SceneEnvironment.ts) of no HDR asset, intensity 1, yaw 0°, Default background and background intensity 1. Leave local probes unassigned until explicitly added. An unassigned scene avoids the 17,088,496 resident bytes observed with the study panorama at zero intensity.
- **Night reference.** Preserve the assigned Lebombo map at zero intensity and 45° yaw, Default background, no active probe, original materials and photographic mirror. Keep the 3000 K fixture and both adjoining-room contributions. The window and hallway remain dark. Treat positive HDR and PBR upholstery as diagnostics.
- **Optional reflections.** Use one manually refreshed box probe where the visual benefit warrants its cost. Keep the [R2.7 decisions](rendering-r2.7.md#r276--integration-decision) in force. Revise planar capture in isolation if resumed and defer screen-space reflections.

### Outstanding work

1. **Frame cost.** Isolate deferred lighting at the piano with the same camera and warmed resources. Repeat both orders and durations, including the saved map and HDR entrance outliers. Check a visible editor session as well. Retain the [R2.0 thresholds](rendering-r2.0.md#proposed-performance-checks-for-r28) and report misses per view.
2. **Startup and refresh.** Profile decode scheduling and pipeline preparation independently. First assignment took 285.8 ms to become ready and the first preview took 325.4 ms. Check UI responsiveness during loading and manual capture. Preserve shared ownership and the [release checks](#edits-and-lifetime).
3. **Materials and coverage.** Test leather normals and spatial roughness, then inspect the bench under a calibrated finite light. Hold exposure and camera motion fixed. Extend the probe sweep through the partition opening before making claims about coverage beyond the room.

### R3 priorities

Start with the [interior lighting audit](rendering-r2.6.8.md#r3-experiments-in-priority-order) on a separate copy. Keep the three reference cameras fixed and remove baked lighting from test surface colors.

1. Calibrate the direct fixture at 3000 K with recorded white balance and exposure. Treat the two bulbs’ combined 3,000 lm rating as input before fixture losses. Compare the bowl, mirror wall, score and piano with adjoining-room spill isolated.
2. Bound shadow update cost before increasing sample counts. The [moving-table study](rendering-r2.6.8.md#performance-and-integrity) raised draws from 253 to 3,594. Count invalidated shadow faces and uploads during the same 15 cm move. Verify the old shadow disappears and the new one follows the table.
3. Compare a point source and finite emitter at equal total power using the 13-inch bowl as a size reference. Check the piano shadow, stand and stool contacts, thin edges and blinds during motion.
4. Compare contact shading with AO off, SSAO and GTAO. Evaluate ceiling bounce and adjoining-room spill independently. Leave authored exposure and tone mapping to R4 and residual indirect lighting to the R6 bake study.
