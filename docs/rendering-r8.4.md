# R8.4 — Material reflections and highlights

**December 22, 2026.** [Compare the three views](rendering-comparisons/reflection/index.html) · [Measurements](../tests/performance/rendering-r8.4.json) · [R8 plan](rendering-r8.md)

**Carry the table probe into R8.5 as an optional variant.** It improves the walnut and drawer without disturbing the calibrated diffuse patches. Retain the R8.3 furniture materials. The piano remains too dark and the sofa lacks the photographed creases. The room-wide probe improved the piano but changed the bench color beyond tolerance.

## Working setup

All tests used isolated copies of project 21, scene 260 at revision `c035654a`, the [R8.3 finishes and lights](rendering-r8.3.md), Manual +0.5 EV, 3000 K, zero tint, Reinhard Shoulder, no environment illumination and no bounce. The window and hallway stayed dark. Each trial used one fresh browser profile and a GET-only editor proxy. The saved project has no assigned probe. The test binds a fresh renderer probe, so the capture metadata should report a bound reflection with no authored probe reference.

- Use one box-projected probe at (0, 1.10, 0.55) m, size (2.20, 2.20, 2.60) m, fade .25 m and intensity 2. Center and dimensions are in world space. Capture once at rest. Reuse the result across all cameras and refresh after editing reflected objects.
- Assign independent copies to the two ceiling panels named Ceiling return and Ceiling above door (material 734, texture 617), the frosted bowl (736, 619) and the hardware in Entrance ceiling fixture (766, 650). Retain the images and UVs. Use graph 52 with Gain 1, BaseRoughness .95, ClearCoat 0 and CoatRoughness .95. This is a rough dielectric approximation for the overhead surfaces, including the hardware. The IDs 100734, 100736 and 100766 in the archive are temporary. Remap only those placements when creating the persistent copy. Other objects share the source assets.
- The [calibration runner](../tests/performance/reflection.mjs) decodes the existing veneer texture as sRGB through graph 52. Roughness, coat weight and coat roughness are scalar inputs. There is no roughness image to reinterpret or normal map supplying fine wrinkles. Reflections follow mesh normals. The experiment adds no painted highlights. With the table probe off, the selected copies reproduce all three R8.3 PNG and WebP hashes exactly.

## Which changes helped

The original room probe reflected intense orange light across wood, cushions and the instrument case. The [36 box trials](../tests/performance/reflection.mjs) on the original finishes varied height and horizontal bounds. Even the least red tabletop sample had R/G above 2.0 against 1.408 in IMG_6763. Changing the reflected surroundings mattered more than increasing polish.

| Trial with reflections | Table Y | Table R/G | Table peak | Drawer Y | Piano Y | Sofa Y |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| R8.3, reflections off | .121 | 1.428 | .218 | .047 | .004 | .030 |
| Original room probe | .417 | 2.782 | .550 | .064 | .009 | .034 |
| Polished wood and coated leather | .377 | 3.226 | .440 | .066 | .009 | .065 |
| Fixture copies, small box | .204 | 1.911 | .323 | .059 | .004 | .030 |
| Fixture and ceiling copies, room probe | .199 | 1.580 | .336 | .061 | .009 | .031 |
| Small box, gain 1.5 | .168 | 1.478 | .280 | .063 | .004 | .030 |
| Small box, smoother table | .156 | 1.492 | .281 | .064 | .004 | .030 |
| Small box, gain 3.5 | .229 | 1.514 | .363 | .085 | .004 | .030 |
| **Wider table box, gain 2** | **.216** | **1.574** | **.365** | **.070** | **.004** | **.030** |
| Night photographs | .250 | 1.408 | .487 | .071 | .016 | .116 |

The small box measures 1.7 × 2.2 × 1.7 m. The room probe uses the original [room bounds](../tests/performance/environment-room.mjs). Comparing the two room probes isolates the combined effect of the overhead material changes. The small-box fixture-only and ceiling trials also differ in gain. The small box at 3.5 brightened the apron and legs excessively. The wider box came closer to the drawer target, preserved more local contrast and retained the texture of the top. The tabletop remains warmer than the reference.

The polish trial kept the wood images and linear gains. It set base roughness, coat and coat roughness to (.35, .95, .12) on nine lacquer materials and (.38, 1, .17) on three walnut materials. It also tested the four seat and back textures with gain 5 and (.42, .45, .28) on the coated graph. The seat backs produced broad bands. The original sofa diffuse region changed beyond tolerance even with the probe off. The smoother table-only trial used (.45, .95, .23). Neither trial justified replacing the existing finishes. Future work should test fine-scale leather normals and deeper crest and seam geometry. The current geometry and scalar roughness cannot resolve individual creases in these trials.

## Movement and texture

Use the [R8.0 regions](../tests/performance/calibration-metrics.mjs) and linear Display P3 luminance. Peak is the 99th percentile. Above the midpoint of median and peak, weight each pixel by its excess luminance capped at the peak. Report its weighted center and twice the weighted horizontal standard deviation in pixels. This measures the bright area in the crop, including any bright texture or geometry. Compare positions within each framing. Render and photo rectangles are independently marked.

- In camera 3 the table width moved from 25.3 px to 28.6 px against 31.0 px in IMG_6763. The selected center was (998.6, 688.0) in the render and (948.7, 731.4) in the photo. Horizontal mean absolute adjacent-pixel luminance difference rose from .00239 to .00284 against .01010 in the photo. This is a contrast check, including noise in the photograph. No table channel clipped.
- Move the camera ±3.5 cm along its right vector. Table center x changed from 1001.4 through 998.6 to 992.3 px. To check for movement relative to the surface, reproject the 11,781 patch pixels onto the measured 18-inch tabletop plane at each pose. Subtract probe-off from probe-on scene luminance at each position. The mean absolute difference between endpoints was .00919 relative to mean reflected luminance .06986 at center. Plane registration is approximate near edges and props. The probe binding stayed fixed.
- The matched photo has .76% of table pixels above Y .5. The render has none. The offset IMG_6762 view has 76.9% above .5 and peak .963. Its broad white highlight remains unmatched. The short translation is a motion test and does not reproduce that fourth camera. The sofa's peak reached only .055 versus .550 in IMG_6763. The selected probe mainly affects the table.
- The [offline checks](../tests/performance/finish-results.mjs) compare every R8.0 region outside the four finish targets against R8.3 with the original metric floors and boundary variation. No selected diffuse metric exceeded its limit. The room-wide cases exceeded at least one bench tolerance.

## Cost and reproduction

The selected probe retained 4,194,320 additional GPU bytes. Refresh took 113.7 ms through queue completion and 202.5 ms on a fresh repeat. All 14 selected PNG hashes and the motion measurements reproduced exactly. Across 15 timed frames per state in camera 3, GPU median changed from 5.505 to 6.226 ms and p95 from 14.811 to 13.894 ms. This short off-then-on check cannot establish a p95 speedup. R8.6 should measure both orders, host costs, motion and late frames before a default changes.

Run `npm run test:calibration` offline. To reproduce locally use Chrome with WebGPU, the editor API on port 3000 and the four reference photos. Conversion and profile measurements stay local. Only derived measurements and render previews belong in the repository.

```sh
D=$(mktemp -d)
for n in 6756 6757 6762 6763; do
  sips -s format jpeg "$HOME/Downloads/IMG_$n.HEIC" --out "$D/$n.jpg"
done
node tests/performance/run-reflection-references.mjs "$D"
for trial in control polish scoped adjusted focused wider room smooth sweep; do
  node tests/performance/run-reflection.mjs "$D/$trial.json" "$trial" || exit 1
done
node tests/performance/run-reflection.mjs "$D/repeat.json" wider
node tests/performance/finish-results.mjs "$D" "$D"
```

The collector checks pose, camera processing, lights, bake state, source fingerprints and original image hashes before accepting measurements. Timing varies between runs. The comparison viewer uses the R8.3 direct images and the two probe variants for all three cameras.
