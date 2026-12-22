# R8.5 — The Music Room — Calibrated Night

**December 22, 2026** · [Compare all three cameras](rendering-comparisons/calibrated/index.html) · [Capture metadata and fingerprints](../tests/performance/rendering-r8.5.json) · [R8 plan](rendering-r8.md)

Open **The Music Room — Calibrated Night** in the local editor (project 22, scene 261, folder 1992, root node 2094185098). Switch to **Output** for Reference Photo. To see the optional reflections, stop playback and click **Refresh** beside **Coffee table reflections** in the scene panel. Wait for **Ready**. The assignment persists, but each fresh open starts at **Needs capture**. One refresh covers all cameras.

## Matched views

The [viewer](rendering-comparisons/calibrated/index.html) shows the original finishes, neutral direct lighting or neutral Full bake on the left. On the right, switch between the saved scene as opened and after refresh. Choose **As opened** on the left to isolate the probe. All images use the same poses and lenses at 1400 × 1050. The [controls](rendering-r8.0.md) use 0 EV and the new project uses +0.5 EV. The comparison with the controls includes changes in exposure, materials and lighting.

| Camera and saved node | Region | Original | Neutral direct | Neutral Full | As opened | Refreshed |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Reference Photo · 1941509206 · 52.3° | Score | .305 | .305 | .305 | .465 | .465 |
| Reference Photo 2 · 2006870624 · 52.2° | Drawer | .031 | .031 | .047 | .047 | .070 |
| Reference Photo 3 · 333014544 · 54° | Mirror wall | .397 | .408 | .408 | .434 | .434 |
| Reference Photo 3 | Table highlights | .082 | .082 | .093 | .121 | .216 |

Values are mean linear Display P3 luminance in the fixed sample regions. The score retains detail, though the piano is still very dark. Refreshing brings the drawer close to its .071 photo target. The map remains too dark. At the entrance, mirror-wall R/G drops from 2.83 to 1.06 against 1.12 in the photograph. The mirror remains a static image. The sofa lacks crease detail and the alternate tabletop highlight remains approximate.

## Saved settings

- All three cameras use Linear HDR, Manual +0.5 EV, 3000 K, zero tint and Reinhard Shoulder. Reference Photo is the default.
- The entrance fixture uses 1,800 lm at 3000 K with a 5 cm source radius. The only other enabled lights approximate adjoining-room spill. Upper point RGB is (.970, .700, .320) and passage spot RGB is (.620, .470, .240). Window and hallway lighting stay off. Environment 8 has zero intensity. Two point shadow slots remain available.
- No bake is bound. Output reported **Missing** on both opens. Full bounce still produces [localized bright spots](rendering-r8.3.md). The detailed images and existing painted shading remain where neutral replacements were diagnostic only.
- The [table probe](rendering-r8.4.md) is node 1674643536, centered at (0, 1.10, .55) m in world space with a 2.20 × 2.20 × 2.60 m box, .25 m fade and intensity 2.

## Material changes

The copy retains the original UVs and texture bytes. Graphs 51, 52 and 53 became 54, 55 and 56 respectively. The first six changes use [graph 56](rendering-r8.3.md) with metallic 0 and roughness .95. The final three use graph 55 with base and coat roughness .95 and clear coat 0. Those three are additional materials so other uses of the original finishes stay intact.

| Finish | Source material | New material | Gain |
| --- | ---: | ---: | ---: |
| Mirror image | 767 | 899 | 1.30 |
| Window wall | 775 | 907 | 1.80 |
| Ash trim | 776 | 908 | 1.30 |
| Hall plaster | 827 | 959 | 2.00 |
| Paneled door | 830 | 962 | 1.95 |
| Door relief | 831 | 963 | 1.95 |
| Ceiling return and Ceiling above door | 734 | 998 | 1 |
| Frosted bowl | 736 | 999 | 1 |
| Fixture hardware, ten placements | 766 | 1000 | 1 |

## Verification

The copy was created in the local database from project 21, scene 260 at editor revision `24a06f6f`. The [read-only audit](../tests/performance/calibrated-audit.mjs) resolves references inside each project, compares the complete hierarchy and checks every material assignment. The copy contains 1,302 nodes, 2,533 components, 1,205 drawable placements, 135 materials, three graphs, 101 PNGs and one HDR. The source and copy have independent IDs and 204 distinct physical asset filenames. The seven earlier Music Room project fingerprints matched their pre-copy values, including the unassigned assets and file contents.

Two fresh browser profiles loaded the saved project through a GET-only proxy. The default camera was verified before temporarily selecting each view. Both runs matched exactly, including metadata and sampled regions. All six Output PNGs and WebPs matched the accepted R8.3 direct and R8.4 wider results byte for byte. The viewer reuses those verified WebPs.

Run `npm run test:calibration` for the offline checks. To repeat the live audit on the original machine with the unchanged local projects, editor API and Chrome WebGPU, use a fresh output path.

```sh
node tests/performance/room-copy.mjs --calibrated 21 22
D=$(mktemp -d)
node tests/performance/run-calibrated-room.mjs "$D/captures.json"
node tests/performance/calibrated-results.mjs "$D/captures.json"
```

R8.6 will measure loading, refresh and playback performance separately.
