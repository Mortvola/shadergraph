// Fold the lower hemisphere using a nonzero sign at the poles and seams.
export const octFold = /*wgsl*/`
fn octFold(p: vec2f) -> vec2f {
  return (1.0 - abs(p.yx)) * select(vec2f(-1), vec2f(1), p >= vec2f(0));
}
`;

export const packSurface = /*wgsl*/`
fn packNormal(normal: vec3f, front: bool) -> vec2f {
  let n = select(-normal, normal, front);
  let xy = n.xy / max(dot(abs(n), vec3f(1)), 1e-12);
  return select(xy, octFold(xy), n.z < 0.0);
}

fn packSurface(normal: vec3f, front: bool, metallic: f32, roughness: f32) -> vec4f {
  // Negative W distinguishes PBR from legacy normals (±0) and the clear value (1).
  return vec4f(packNormal(normal, front), saturate(metallic), -1.0 - saturate(roughness));
}
`;

export const pbrLighting = /*wgsl*/`
fn unpackNormal(xy: vec2f) -> vec3f {
  let z = 1.0 - abs(xy.x) - abs(xy.y);
  return normalize(vec3f(select(xy, octFold(xy), z < 0.0), z));
}

override enableCoat: bool = false;

struct Surface {
  diffuse: vec3f,
  f0: vec3f,
  alpha2: f32,
  coverage: f32,
  coatAlpha2: f32,
}

fn ggxAlpha2(roughness: f32) -> f32 {
  // Keep the GGX peak finite even for perfectly aligned mirror highlights.
  let alpha = max(roughness * roughness, 0.0025);
  return alpha * alpha;
}

fn pbrSurface(base: vec3f, metallic: f32, roughness: f32) -> Surface {
  return Surface(base * (1.0 - metallic), mix(vec3f(0.04), base, metallic), ggxAlpha2(roughness), 0, 0);
}

fn withCoat(base: Surface, coat: vec2f) -> Surface {
  return Surface(base.diffuse, base.f0, base.alpha2, coat.x, ggxAlpha2(coat.y));
}

const invPi = 0.31830988618;

fn ggx(a2: f32, nh: f32, nv: f32, nl: f32) -> f32 {
  // GGX distribution and height-correlated Smith visibility (G / 4 N.L N.V).
  let d = (1.0 - nh * nh) + a2 * nh * nh;
  let distribution = invPi * a2 / (d * d);
  let gv = nl * sqrt(a2 + (1.0 - a2) * nv * nv);
  let gl = nv * sqrt(a2 + (1.0 - a2) * nl * nl);
  let visibility = 0.5 / max(gv + gl, 1e-8);
  return distribution * visibility;
}

fn coatFresnel(cosine: f32) -> f32 {
  return 0.04 + 0.96 * pow(1.0 - cosine, 5.0);
}

fn directLight(surface: Surface, v: vec3f, n: vec3f, l: vec3f, color: vec3f, weight: f32) -> Lighting {
  let nv = saturate(dot(n, v));
  let nl = saturate(dot(n, l));
  if (nv <= 0.0 || nl <= 0.0) {
    return Lighting(vec3f(0), vec3f(0));
  }

  let halfVector = v + l;
  let h = halfVector * inverseSqrt(max(dot(halfVector, halfVector), 1e-12));
  let nh = saturate(dot(n, h));
  let vh = saturate(dot(v, h));
  let fresnel = surface.f0 + (1.0 - surface.f0) * pow(1.0 - vh, 5.0);
  let irradiance = color * (nl * weight);
  let diffuse = irradiance * (1.0 - fresnel) * surface.diffuse * invPi;
  let specular = irradiance * fresnel * ggx(surface.alpha2, nh, nv, nl);
  if (enableCoat && surface.coverage > 0.0) {
    // Light crosses the covered fraction twice on its way to and from the base.
    let transmission = (1.0 - coatFresnel(nl)) * (1.0 - coatFresnel(nv));
    let baseWeight = mix(1.0, transmission, surface.coverage);
    let coat = coatFresnel(vh) * ggx(surface.coatAlpha2, nh, nv, nl);
    return Lighting(diffuse * baseWeight, specular * baseWeight + irradiance * (surface.coverage * coat));
  }
  return Lighting(diffuse, specular);
}

// The existing composite expects display-encoded P3. Convert only PBR pixels.
fn displayP3(linear: vec3f) -> vec3f {
  let p3 = mat3x3f(vec3f(0.822462, 0.033194, 0.017083),
                   vec3f(0.177538, 0.966806, 0.072397),
                   vec3f(0.0, 0.0, 0.910520)) * linear;
  let c = saturate(p3);
  return select(12.92 * c, 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c > vec3f(0.0031308));
}
`;
