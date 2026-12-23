# R9.4 — Static geometry and shadow rendering

**Completed December 22, 2026.** [Roadmap](rendering-r9.md) · [Results](../tests/performance/rendering-r9.4.json) · [Samples](../tests/performance/rendering-r9.4.samples.json.gz)

Keep static eligibility under explicit author control. All 176 tested outputs matched full redraws. Warm static depth removed 793 shadow draws on the sampled table movement. The timing evidence is inconclusive, and filtering increased draw counts for the highly instanced actor workload. Retain the current renderer and static defaults.

## Sustained table motion

The [R9.0 protocol](rendering-r9.0.md) ran on the Apple M1, 8 GiB, headless Chrome 159.0.8154.113, WebGPU Metal. Project 22, scene 261, camera 3, 1,205 placements, 1400 × 1050. Six rotated and reversed blocks each included plain, unassigned, static, assigned, refreshed and repeat. Each trial used 120 warmups and 600 measured frames. All 21,600 frame intervals and 18,000 instrumented GPU samples passed validation. Static and unassigned both used direct lighting without a probe. Only static marked 1,083 placements outside the coffee table plus the entrance fixture.

Values are medians of six trial p95s in ms. The last two columns are median paired differences (static minus unassigned) split by which ran first. Noise is the largest absolute paired p95 difference between identical controls. The archive also preserves the protocol's rotation grouping.

| Metric | Unassigned | Static | Noise | Unassigned first | Static first |
| --- | ---: | ---: | ---: | ---: | ---: |
| Host | 2.300 | 2.250 | 0.800 | −0.100 | −0.200 |
| Interval | 16.700 | 16.700 | 0.100 | 0 | 0 |
| GPU frame | 11.338 | 10.585 | 1.639 | −0.328 | +0.262 |
| Geometry | 1.442 | 1.573 | 0.524 | +0.131 | +0.328 |
| Deferred lighting | 8.913 | 9.076 | 0.918 | +0.328 | +0.852 |
| Point 0 | 1.442 | 1.605 | 0.787 | +0.131 | +0.131 |
| Point 1 | 1.212 | 1.671 | 0.656 | +0.458 | +0.262 |
| Spot | 1.278 | 1.507 | 0.721 | +0.327 | +0.328 |
| Sum of light ranges | 3.801 | 4.752 | 1.377 | +0.852 | +0.721 |

Both modes rebuilt all three lights every moving frame. Neither missed the host or GPU p95 targets or had intervals above 25 ms. GPU frame differences changed sign with run order. Pass ranges can overlap, and the whole frame includes depth copies. Avoid adding pass percentiles or interpreting fewer draws as a time saving. Deferred lighting warrants the next investigation in R9.5.

## Independent correctness checks

Separate browser profiles rendered the same sequences with normal caching and with all local shadow caches invalidated before every frame. The reference bypassed layer filtering and drew every eligible caster into every active layer. It shared the renderer's caster selection, projection and shading. Tests compare SHA-256 of lossless PNG output at every step, including held and restored poses. This checks visible results in the tested views. It cannot detect differences hidden from the camera or a bug shared by both paths.

The idle room checked 874 caster slots per light and reused all 13 layers. On table movement both modes redrew two faces per point light and the spot, leaving eight faces untouched. Of 874 slots per light, 756 used static identity and world revision checks after marking. The first movement built five static maps and took 942 shadow draws including setup. On the sampled return movement the five copies supported these draws.

| Shadow draws | Point 0 | Point 1 | Spot | Shadow total | Whole frame |
| --- | ---: | ---: | ---: | ---: | ---: |
| Movable | 326 | 326 | 261 | 913 | 1,168 |
| Warm static | 70 | 25 | 25 | 120 | 375 |

Both sampled frames made 51 buffer writes totaling 13,316 bytes. Each edit below began with warm depth, held for a second frame, then reversed and held again. All holds reused every layer. Each reversal restored the original image. The eligibility edit alone preserved the image throughout. Removing all marks released every static map.

| Change | Layers redrawn | On reversal |
| --- | ---: | ---: |
| Move bench caster | 4 | 4 |
| Move bench parent | 4 | 4 |
| Move entrance light | 6 | 6 |
| Hide table | 11 | 11 |
| Disable caster shadows | 3 | 3 |
| Replace box geometry | 3 | 3 |
| Remove static eligibility | 3 | 3 |

The [stress arena](rendering-r9.1.md) held eight lights stationary with one shadow caster light. Five static scenery placements shared one cube batch with 64 actors and 128 projectiles. Ticks 0–120 include launch, impact, disappearance and 128 confirmed hits. Every output matched, including changes to batch membership.

| Work across sequence | Room (55 frames) | Arena (121 frames) |
| --- | ---: | ---: |
| Caster slots visited across lights | 143,496 | 17,565 |
| Projection resets including startup | 5 | 1 |
| Layers marked static-dirty including startup | 103 | 10 |
| Layers redrawn / reused unchanged | 215 / 500 | 331 / 395 |
| Static builds / copies including initial use | 25 / 92 | 6 / 236 |
| Shadow draws cached / reference | 22,425 / 183,235 | 10,490 / 726 |
| Shadow instances cached / reference | 63,438 / 621,816 | 19,103 / 105,390 |
| Peak static depth | 8 MiB | 2 MiB |
| Peak typed caster snapshots | 188,718 B | 14,381 B |

Both fixtures allocated 16 MiB of local depth textures including idle slots, plus static depth under a separate 16 MiB cap. Snapshot counts cover matrices, masks and revision arrays. They exclude JS object overhead, driver overhead and unrelated resources. The test reconciles builds, releases and byte counts and checks zero retained static depth on invalidation.

The arena reference issued one contiguous draw per face. Filtering scattered visible instances into many short runs. As a follow-up, compare contiguous submission and filtered runs on dirty faces with matched timing and identical images before choosing a policy. Preserve non-casting gaps and static splits.

The [diagnostic samples](../tests/performance/rendering-r9.4.samples.json.gz) include per-layer masks, draw counts and GPU pass durations. Readback after each frame isolates this audit from sustained timing. Pass timestamps exclude the preceding texture copy. One room and thirteen arena empty clears returned unusable timestamps. These are null and excluded from pass statistics. Every pass with draws had valid timing.

## Reproduce

Run `npm run test:shadow-study` offline to verify the archive and exercise cache and regression tests. For fresh samples use the local editor API with the same saved assets, WebGPU timestamp support and unused output paths. Run sequentially. The browser fixture permits editor reads only and makes temporary changes in isolated profiles.

```sh
npm run bench:sustained -- /tmp/table.json
npm run bench:shadow-study -- /tmp/shadows.json
node tests/performance/shadow-results.mjs /tmp/table.json /tmp/shadows.json /tmp/r9-shadow
```
