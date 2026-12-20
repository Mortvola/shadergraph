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

## Remaining review

1. **R2.8.1 — Visual review.** Compare all three views and camera sweeps against the night references. Check moving highlights, rotation with positive intensity, local probe coverage, off-screen fallback, the fixed mirror and fixture exit.
2. **R2.8.2 — Performance review.** Apply the [R2.0 protocol](rendering-r2.0.md#proposed-performance-checks-for-r28). Separate cold preparation, probe refresh, edits, playback, uploads and disposal. Include the no-asset path and active previews.
3. **R2.8.3 — Final assessment.** Record regressions, recommended defaults, remaining technical debt and priorities for R3. Verify the original rooms again.
