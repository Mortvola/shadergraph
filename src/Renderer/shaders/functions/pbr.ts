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

struct Surface {
  diffuse: vec3f,
  f0: vec3f,
  alpha2: f32,
}

fn pbrSurface(base: vec3f, metallic: f32, roughness: f32) -> Surface {
  // Keep the GGX peak finite even for perfectly aligned mirror highlights.
  let alpha = max(roughness * roughness, 0.0025);
  return Surface(base * (1.0 - metallic), mix(vec3f(0.04), base, metallic), alpha * alpha);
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
  let a2 = surface.alpha2;
  let invPi = 0.31830988618;

  // GGX distribution and height-correlated Smith visibility (G / 4 N.L N.V).
  let d = (1.0 - nh * nh) + a2 * nh * nh;
  let distribution = invPi * a2 / (d * d);
  let gv = nl * sqrt(a2 + (1.0 - a2) * nv * nv);
  let gl = nv * sqrt(a2 + (1.0 - a2) * nl * nl);
  let visibility = 0.5 / max(gv + gl, 1e-8);
  let fresnel = surface.f0 + (1.0 - surface.f0) * pow(1.0 - vh, 5.0);
  let irradiance = color * (nl * weight);
  return Lighting(irradiance * (1.0 - fresnel) * surface.diffuse * invPi,
                  irradiance * fresnel * (distribution * visibility));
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
