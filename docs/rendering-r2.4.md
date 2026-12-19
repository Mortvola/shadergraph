# R2.4 — Specular image-based lighting

December 18, 2026 · [Rendering plan](rendering-system.md#r2--environment-rendering) · [Environment contract](rendering-r2.0.md) · [Diffuse baseline](rendering-r2.3.md#r234--visual-and-performance-review)

## R2.4.0 — Design and acceptance criteria

R2.4 adds global HDR reflections to opaque Standard PBR and graph PBR surfaces in Scene and Output. The existing scene environment controls both diffuse and specular lighting. No new authoring controls, saved fields, material bindings, G-buffer attachments or database changes are needed. Local room reflections belong to R2.6. The panorama background remains an R2.5 feature.

R2.4.0 supplies the [double-precision CPU reference](../tests/rendering/specular-reference.mjs) and [executable checks](../tests/rendering/specular-reference.test.mjs). Run `npm run test:hdr`. The following sections specify future GPU work. The reference integrates all cube texels for filtered levels and uses the [R1 angular quadrature](../tests/rendering/coat-energy.mjs) for the BRDF. It is intentionally independent of GPU sample ordering.

### R2.4.1 — Filtered radiance

Extend [EnvironmentCube](../src/Environment/EnvironmentCube.ts) to store one linear RGBA16F cube with a full mip chain. Level zero remains the converted panorama. Preserve a level-zero-only view for diffuse preparation, asset previews and future backgrounds. Expose a second cube view spanning all levels for reflections. Bump the combined filter version from 2 to 3. Publish the complete set atomically through the existing lease.

For effective face width S, level i has width max(1, floor(S / 2ⁱ)). The last index M is floor(log₂ S). A one-texel face has only level zero. For each i > 0 set perceptual roughness r = i/M. Use the same GGX slope α = max(r², 0.0025) as [direct lighting](../src/Renderer/shaders/functions/pbr.ts). Level zero deliberately stays sharp even though the BRDF uses the slope floor.

For unit output direction R approximate the lobe with N = V = R. Sample GGX half vectors H with density D(H) × N·H. Reflect −V around H to get incoming direction L. Reject N·L ≤ 0. Accumulate source radiance weighted by N·L and divide by the sum of accepted weights. The CPU integral in light space uses the following equivalent kernel, dropping constant factors.

```text
u = R·L > 0
w = u / ((1 − u) + α² (1 + u))²
P(R,r) = ∫ radiance(L) w dΩ / ∫ w dΩ
```

Start with a deterministic Hammersley sequence and 128 samples per output texel. Measure smaller and larger sequences against the reference before fixing counts per level. Use float32 sums, alpha one and linear cube samples across edges. Read only level zero while writing each disjoint 2D array mip view. Never filter from an already GGX-filtered level. If small bright sources alias, evaluate a temporary downsampled source pyramid within the scratch allowance. Keep yaw, intensity, material parameters and display encoding out of preparation.

#### Allocation and ownership

Count each RGBA16F level as 48 × width² bytes. Include the 32² diffuse cube, shared table and any scratch in the [device ledger](../src/Environment/EnvironmentMemory.ts). Reserve table space once per device before accepting competing cube requests so a preview cannot consume it. Allocate the table lazily on first lighting use.

| Allocation | Bytes |
| --- | ---: |
| 512² full chain including level zero | 16,777,200 |
| 512² chain and diffuse | 16,826,352 |
| 256² chain and diffuse | 4,243,440 |
| One 256² RG16F table | 262,144 |
| Full set, reduced set and table | 21,331,936 |
| Retiring and replacement full sets, table, 2K upload and diffuse bins | 50,888,672 |

Keep the 24 MiB resident and 64 MiB peak limits. The replacement case leaves 16,220,192 bytes for additional work while the old set retires. Two live full sets exceed the resident limit. Share identical pending and ready requests, preserve the current automatic 256 fallback and diagnostic, and fail explicit oversized requests without evicting owners. Account for queued reservations, failure, cancellation, stale completions and device loss. Retire GPU resources after submitted work completes. After final release only a created table may remain resident. Invalidate it with the device.

### R2.4.2 — Shared BRDF table

Generate a single 256 × 256 RG16F texture with a fullscreen render pass, once per device. Share pending creation and retry after failure. Evaluate texel centers at v = (x + 0.5)/256 and r = (y + 0.5)/256. Sample with clamped linear coordinates (v,r), level zero. The first row uses the slope floor. The first column avoids division by zero. Start with 1,024 deterministic GGX samples per texel and measure convergence near grazing.

Use V = (√(1−v²), 0, v), N = +Z and the same half-vector distribution as the prefilter. For each reflected L above the horizon with V·H > 0, use the R1 height-correlated Smith masking term G. Rejected samples contribute zero. Divide by the total sample count, including rejections.

```text
q = (1 − saturate(V·H))⁵
w = G(v, N·L, α) × (V·H) / (v × N·H)
A = mean((1 − q) w)
B = mean(q w)
S(F₀,v,r) = saturate(F₀ × A + B)
```

The CPU reference recovers A and B from independent integrals at F₀ = 1 and 0. Check raw values before saturation. For v = r = 1, A + B = 1 − ln(2). This is single-scattering GGX. Rough surfaces can lose energy. Preserve that behavior and measure it separately from energy gain.

### R2.4.3 — Deferred lighting

Extend the environment bind group with the full cube and table. Use a linear sampler with linear mip interpolation and explicit fractional LOD r × M. Derive M from the actual texture. Keep original perceptual roughness from the ordinary packed W or decoded coated base Y and coat Y. The slope floor loses information near zero, so avoid reconstructing roughness from α².

Use the [R2.3 view vector and inverse yaw](rendering-r2.3.md#r232--deferred-lighting). For v = saturate(N·V) > 0 compute R = 2vN − V in view space. Transform N and R by the inverse view as directions, normalize and apply inverse yaw to both. Sample diffuse at N and specular at R. Apply the following componentwise in linear sRGB after decal blending.

```text
F₀ = mix(0.04, base, metallic)
Fv = F₀ + (1 − F₀) (1 − v)⁵
S  = S(F₀,v,r)
D  = Eπ(N) × base × (1 − metallic) × AO × (1 − max(Fv,S))
U  = D + P(R,r) × S
Sc = S(0.04,v,coatRoughness)
T  = min((32/35) × (1 − coatFresnel(v)), 1 − Sc)
indirect = intensity × mix(U, T × U + P(R,coatRoughness) × Sc, coverage)
output = displayP3(directDiffuse + directSpecular + indirect)
```

The energy limits preserve the R2.3 diffuse and transmission weights wherever the integrated reflection fits. Under unit radiance, diffuse can use at most 1 − S and the covered substrate at most 1 − Sc. This bounds each layer even at grazing angles. Do not clamp radiance. Skip both coat samples for zero coverage. Full AO suppresses only diffuse. Remove the diffuse-only early return from the combined path. Pure metals still reflect. Nonpositive v or zero intensity yields zero indirect light.

Keep the existing direct-only fallback during loading, absence, failure and replacement. Keep direct lights, shadows, legacy shaders, isolated previews, checkerboards and cascade diagnostics unchanged. Preserve the 16-byte settings uniform. No per-frame asset resolution, filtering, pipeline creation or new bindings on static playback.

### R2.4.4 — Acceptance tests

- Compare level zero with R2.3. Check constant black, white and HDR across every face and level within one half-float step. Exercise odd sizes, 1, 256 and 512. Compare directional gradients against the CPU integral within 0.02 absolute per channel on resolved lobes. Check a bright seam patch on faces, edges and corners within 5% of reference peak plus 0.001. Inspect highlights for sparkle and discontinuities across fractional LOD.
- Read back raw A and B at centers including the first and last columns. Target absolute error ≤ 0.005 per coefficient, ≤ 0.015 for v < 0.05. Check bilinear samples separately against interpolated CPU values. Require finite coefficients and A + B ≤ 1.005.
- Measure pre-display linear RGB for black and white environments, colored HDR, chrome, white dielectric, intermediate metals and independent coat roughness at zero, partial and full coverage. Sweep normal to grazing views. Require no negative or nonfinite output, unit furnace ≤ 1.005 per channel and agreement with the composed reference within 0.02 for unit inputs. Verify AO, zero intensity, yaw, camera translation, orthographic views, normal maps, decals and multiple shadowed lights.
- Verify all R2.3 disabled captures and direct-light results. Update diffuse-only readbacks to isolate the diffuse term and separately test the sum. Exercise shared preview and scene ownership in both orders, swaps, retry, cancellation, budget reduction and device replacement. Check table creation, retirement and unchanged uniforms independently of cube uploads.

### R2.4.5 — Visual and performance review

Preserve the original rooms and the [R2.3.4 captures](rendering-r2.3.md#r234--visual-and-performance-review). Compare direct, diffuse and combined lighting in an independent study with identical settings, geometry and camera order reversed on the second run. Use IMG_6756, IMG_6757 and **IMG_6763** for framing and warm lighting. Use IMG_6762 for close inspection of leather and tabletop highlights. Keep IMG_6761 for alternate daylight only. Assess brass, piano finish and highlight width separately from missing room reflections, leather folds and material detail.

Repeat the [R2.0 checks](rendering-r2.0.md#proposed-performance-checks-for-r28) at the first integrated shader and again at review. R2.3.4 reached 16.06 ms GPU frame p95 at 1400 × 1050 on M1, leaving 0.61 ms at 60 Hz. Measure plain and coated costs separately. Investigate repeated p95 above 16.67 ms GPU, 5 ms host or 17 ms callback, or over 1% of intervals above 25 ms. Record queue drain, first compilation, table generation, each filter stage, peak and retained bytes, draws, writes and pipeline counts. Confirm zero preparation on unchanged frames and at most one uniform write per changed frame for combined intensity and yaw edits.
