// Each scalar occupies the ten fraction bits of a normal, finite half. Sign and
// exponent carry one digit of the two-byte coat payload, in radices 56, 56, 21.
export const encodeCoat = /* wgsl */`
fn coatLane(value: f32, digit: u32, bias: u32) -> f32 {
  let fraction = u32(round(saturate(value) * 1023.0));
  let bits = ((digit & 1u) << 15u) | (((digit >> 1u) + bias) << 10u) | fraction;
  return unpack2x16float(bits).x;
}

fn encodeCoat(metal: f32, rough: f32, ao: f32, coat: f32, finish: f32) -> vec3f {
  let amount = u32(round(saturate(coat) * 255.0));
  if (amount == 0u) { return vec3f(saturate(metal), -1.0 - saturate(rough), saturate(ao)); }
  let payload = amount | (u32(round(saturate(finish) * 255.0)) << 8u);
  return vec3f(
    coatLane(metal, payload % 56u, 1u),
    coatLane(rough, payload / 3136u, 17u),
    coatLane(ao, (payload / 56u) % 56u, 1u)
  );
}
`;

export const decodeCoat = /* wgsl */`
fn isCoated(tag: f32) -> bool {
  return abs(tag) >= 4.0;
}

fn coatDigit(bits: u32, bias: u32) -> u32 {
  return (((bits >> 10u) & 31u) - bias) * 2u + (bits >> 15u);
}

// Base is metallic, roughness, occlusion. Coat is coverage, perceptual roughness.
struct CoatFields { base: vec3f, coat: vec2f }

fn decodeCoat(v: vec3f) -> CoatFields {
  if (!isCoated(v.y)) { return CoatFields(vec3f(v.x, -v.y - 1.0, v.z), vec2f(0)); }
  let zw = pack2x16float(v.xy);
  let z = zw & 65535u;
  let w = zw >> 16u;
  let a = pack2x16float(vec2f(v.z, 0));
  let payload = coatDigit(z, 1u) + 56u * coatDigit(a, 1u) + 3136u * coatDigit(w, 17u);
  return CoatFields(
    vec3f(vec3u(z, w, a) & vec3u(1023u)) / 1023.0,
    vec2f(f32(payload & 255u), f32(payload >> 8u)) / 255.0
  );
}
`;
