# R1.4.6 — Material map regression and performance

December 18, 2026 · [Rendering plan](rendering-system.md) · [R1.3 reference](../tests/performance/rendering-r1.3.json) · [Compatibility measurements](../tests/performance/rendering-r1.4.json) · [Map measurements](../tests/performance/rendering-r1.4-maps.json)

## What changed visually

The four Standard PBR spheres share one set of 512 × 512 RGBA8 images. Each scalar occupies red in a separate map or its corresponding channel in ORM. Both layouts use the same sRGB base color and optional linear normal map. The images below use a synthetic pattern to expose differences in sampling and shading. The two gray cards remain on the legacy shaders.

| Key light | No maps | Base color and scalar maps | Plus normal map |
| --- | --- | --- | --- |
| Left | ![Plain left](rendering-comparisons/pbr-left.webp) | ![Mapped left](rendering-comparisons/orm-left.webp) | ![Normal mapped left](rendering-comparisons/orm-normal-left.webp) |
| Right | ![Plain right](rendering-comparisons/pbr-right.webp) | ![Mapped right](rendering-comparisons/orm-right.webp) | ![Normal mapped right](rendering-comparisons/orm-normal-right.webp) |

Separate and packed WebP captures were byte-identical in all four comparisons, so each pair shares one file here. The [pixel tests](../tests/rendering/standard-pbr-maps.mjs) also check occlusion in the G-buffer because the direct lighting pass does not use it.

## Compatibility

Both 41-frame runs matched the six R1.3 lab hashes and the three saved Music Room views ([first](rendering-comparisons/room-1.webp), [second](rendering-comparisons/room-2.webp), [third](rendering-comparisons/room-3.webp)). Reopening project 14, scene 252 through the GET-only proxy reproduced its input digest and camera records. The room retained 1,159 placements, 100 materials, 230 mesh draws, 1,192,120 geometry bytes, 102,681,840 sampled texture bytes and 692 buffer writes totaling 191,604 bytes per steady frame.

Each pair gives median / p95 milliseconds. GPU timestamps were collected separately from continuous host submission and queue completion. The host series includes transform updates. A sampled GPU frame and a continuous completed frame can have different power and scheduling conditions.

| Scene | R1.3 GPU | First run GPU | Repeat GPU | Repeat host | Repeat completed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Legacy | 9.306 / 11.469 | 9.437 / 12.190 | 8.782 / 10.945 | 0.2 / 0.4 | 4.2 / 6.8 |
| Custom PBR | 9.896 / 11.862 | 9.634 / 13.173 | 9.372 / 11.010 | 0.3 / 0.4 | 4.7 / 6.9 |
| Standard PBR | 9.699 / 11.207 | 9.437 / 13.238 | 8.520 / 11.338 | 0.2 / 0.4 | 4.2 / 7.6 |
| Music Room | 8.978 / 14.156 | 9.241 / 13.107 | 8.585 / 14.680 | 1.4 / 2.1 | 7.8 / 10.8 |

The first Standard PBR GPU p95 increase did not persist on repeat. Room host submission stayed at 1.4 ms median. Queue completion p95 varied across runs, so these results support compatibility without establishing a speedup. The compatibility JSON records the repeat.

## Cost of maps

The [mapped lab](../tests/performance/material-maps.mjs) counts generated WGSL texture samples per swatch fragment and checks the bound views. Active bytes count each distinct bound map once across the four swatches. All six source textures remain resident for switching, totaling 6 MiB. The 1 × 1 legacy control image is separate. These byte counts exclude driver overhead.

| Standard PBR | Samples | Active MiB | Host ms | Completed ms | GPU ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| No maps | 0 | 0 | 0.2 / 0.3 | 4.1 / 6.5 | 8.716 / 10.748 |
| Separate | 4 | 4 | 0.1 / 0.3 | 4.1 / 6.4 | 8.847 / 11.469 |
| Packed ORM | 2 | 2 | 0.1 / 0.3 | 4.0 / 6.4 | 8.978 / 10.945 |
| Separate with normals | 5 | 5 | 0.2 / 0.2 | 4.3 / 6.4 | 9.503 / 10.945 |
| Packed ORM with normals | 3 | 3 | 0.2 / 0.3 | 4.4 / 7.1 | 8.454 / 11.665 |

Packing saves two samples and 2 MiB of active maps at this resolution. The GPU timing order changed between runs. Choose packing for shared UVs and lower texture demand. Keep separate maps when individual assets need independent editing.

### Allocation and switching

- The four spheres shared one geometry resource. The first tangent request took 22.2 ms including lazy module loading, CPU preparation and buffer creation. It added 34,288 bytes to 110,560 geometry bytes. The cached tangent buffer survived switching back to plain shading. All tracked mesh and instance buffers were released at teardown.
- Each layout kept six mesh draws and 20 steady writes totaling 7,124 bytes. An initial runtime override of Roughness or Normal Strength wrote its material buffer once. The next unchanged frame issued zero writes to that buffer. Subsequent scalar edits reused the private binding. The probe observed no further material binding, uniform buffer, texture or pipeline allocations during steady draws or those subsequent edits.
- The first run took 561.5 ms to switch to separate maps with normals and 165.9 ms for packed maps with normals. On repeat these fell to 21.5 and 15.3 ms respectively. These measurements cover four material refreshes and one completed frame, with textures uploaded and tangents prepared beforehand. The repeat recorded overlapping forward and mirrored pipeline requests of 6.5 ms each for separate maps with normals and 3.7 ms each for packed maps with normals. The first spike remains unexplained. Profile cold caches on target hardware before deciding whether to precompile.
- Five layouts shared one pipeline per layout across the four materials. Over 25 additional switches, median / p95 switch time was 6.3 / 9.1 ms. No new pipelines, textures, geometry or instance buffers were created. Switching replaced 100 material bind groups and 100 uniform buffers totaling 3,200 bytes. Those are cumulative allocations. WebGPU does not expose a reclamation timeline for unreachable bindings. Inspect retired uniform buffer lifetime before using layout switches for animation.

## Reproduce

Measurements used Chrome 159.0.8154.108 on an Apple M1 with 8 GiB, Metal 3, a 1400 × 1050 viewport and 41 samples per series. Run the two commands sequentially. The first requires the local editor server and the original Music Room project. The second runs entirely in an isolated browser.

```sh
npm run bench:rendering -- --verify 14 252
npm run bench:rendering -- --maps --verify
```

Use `--capture /tmp/rendering` to write WebP files. Omit `--verify` on different graphics hardware or browser versions where exact reference hashes may vary. The internal equivalence, binding and resource checks still run. The regular `npm run test:rendering` suite includes a three-frame smoke run for each lab. Use the full series for timing comparisons.
