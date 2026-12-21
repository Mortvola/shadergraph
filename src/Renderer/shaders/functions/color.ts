// Scene-linear RGB uses sRGB primaries. Only the presentation step clips to display white.
export const displayP3 = /*wgsl*/`
fn displayP3(linear: vec3f) -> vec3f {
  return exposedDisplayP3(linear, 1.0);
}

// A uniform gain commutes with the linear primary conversion. Applying it
// after the matrix preserves the original zero-EV rounding on Metal.
fn exposedDisplayP3(linear: vec3f, gain: f32) -> vec3f {
  let p3 = mat3x3f(vec3f(0.822462, 0.033194, 0.017083),
                   vec3f(0.177538, 0.966806, 0.072397),
                   vec3f(0.0, 0.0, 0.910520)) * linear;
  let c = saturate(p3 * gain);
  return select(12.92 * c, 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c > vec3f(0.0031308));
}
`;

// Half-float attachments can overflow during additive blending. Keep signed
// excursions for wide gamut colors and prevent NaNs spreading through bloom.
export const finiteColor = /*wgsl*/`
fn finiteColor(rgb: vec3f) -> vec3f {
  let valid = (bitcast<vec3u>(rgb) & vec3u(0x7fffffffu)) <= vec3u(0x7f800000u);
  return clamp(select(vec3f(0), rgb, valid), vec3f(-65504), vec3f(65504));
}
`;

// Legacy Lit and unlit graphs produce display-referred P3, including values over white.
export const legacyColor = /*wgsl*/`
fn legacyRadiance(rgb: vec3f) -> vec3f {
  // Extend the Display P3 transfer above white for bright legacy lights.
  let c = clamp(rgb, vec3f(0), vec3f(65504));
  let linear = select(c / 12.92, pow((c + 0.055) / 1.055, vec3f(2.4)), c > vec3f(0.04045));
  return mat3x3f(vec3f(1.22494, -0.042057, -0.019638),
                vec3f(-0.22494, 1.042057, -0.078636),
                vec3f(0, 0, 1.098274)) * linear;
}
`;

export const forwardColor = /*wgsl*/`
${finiteColor}
${legacyColor}
fn forwardColor(color: vec4f) -> vec4f {
  if (cameraFrame.exposureGain == 0.0) { return color; }
  return vec4f(finiteColor(legacyRadiance(color.rgb)), color.a);
}
`;
