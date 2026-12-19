// Frozen R2.3.4 WGSL (add4b2db), adapted to the current indirectLighting signature.
// The filtered cube stores irradiance / pi in linear sRGB. The surface
// already includes the diffuse nonmetal fraction and the mixed F0.
export const diffuseEnvironment = /* wgsl */`
@group(2) @binding(0) var diffuseCube: texture_cube<f32>;
@group(2) @binding(1) var diffuseSampler: sampler;
@group(2) @binding(2) var<uniform> environmentSettings: vec4f;

fn indirectLighting(surface: Surface, normal: vec3f, viewDir: vec3f, ao: f32, roughness: vec2f) -> vec3f {
  let intensity = environmentSettings.x;
  let nv = saturate(dot(normal, viewDir));
  if (intensity == 0.0 || nv == 0.0 || ao <= 0.0) { return vec3f(0); }

  // Inverse environment yaw in world space. Translation has no effect.
  let n = normalize((inverseViewMatrix * vec4f(normal, 0)).xyz);
  let c = environmentSettings.y;
  let s = environmentSettings.z;
  let direction = vec3f(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
  let light = textureSampleLevel(diffuseCube, diffuseSampler, direction, 0.0).rgb;
  let fresnel = surface.f0 + (1.0 - surface.f0) * pow(1.0 - nv, 5.0);
  var diffuse = light * surface.diffuse * (1.0 - fresnel) * saturate(ao);
  if (enableCoat && surface.coverage > 0.0) {
    // Mean incoming coat transmission under cosine-weighted illumination.
    let transmission = (32.0 / 35.0) * (1.0 - coatFresnel(nv));
    diffuse *= mix(1.0, transmission, surface.coverage);
  }
  // A half-float source can reach 65504. Avoid overflowing the product
  // even at the maximum allowed scene intensity.
  if (intensity > 5.0e33) {
    // Scale by a power of two before multiplying. Dividing by the original
    // intensity can flush its reciprocal to zero on some adapters.
    let scaled = diffuse * (intensity * (1.0 / 65536.0));
    return min(scaled, vec3f(5.0e33)) * 65536.0;
  }
  return diffuse * intensity;
}
`;
