// Both cube views store linear radiance, with irradiance / pi in the diffuse view.
export const environmentResources = /* wgsl */`
@group(2) @binding(0) var diffuseCube: texture_cube<f32>;
@group(2) @binding(1) var environmentSampler: sampler;
@group(2) @binding(2) var<uniform> environmentSettings: vec4f;
@group(2) @binding(3) var specularCube: texture_cube<f32>;
@group(2) @binding(4) var brdfTable: texture_2d<f32>;

fn environmentDirection(view: vec3f) -> vec3f {
  let d = normalize((inverseViewMatrix * vec4f(view, 0)).xyz);
  let c = environmentSettings.y;
  let s = environmentSettings.z;
  return vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

fn environmentBackground(uv: vec2f) -> vec4f {
  // Orthographic rays are parallel. Perspective lenses are symmetric about -Z.
  var ray = vec3f(0, 0, -1);
  if (projectionMatrix[3][3] != 1.0) {
    let ndc = uv * vec2f(2, -2) + vec2f(-1, 1);
    ray = vec3f(ndc / vec2f(projectionMatrix[0][0], projectionMatrix[1][1]), -1);
  }
  let direction = environmentDirection(ray);
  let radiance = textureSampleLevel(specularCube, environmentSampler, direction, 0.0).rgb;
  // Keep even 65504 * intensity finite before conversion to display space.
  return vec4f(displayP3(radiance * min(environmentSettings.w, 5.0e33)), 1);
}
`;

export const environmentLighting = /* wgsl */`
fn indirectLighting(surface: Surface, normal: vec3f, viewDir: vec3f, ao: f32, roughness: vec2f) -> vec3f {
  let intensity = environmentSettings.x;
  let nv = saturate(dot(normal, viewDir));
  if (intensity == 0.0 || nv == 0.0) { return vec3f(0); }

  let n = environmentDirection(normal);
  let r = environmentDirection(reflect(-viewDir, normal));
  let last = f32(textureNumLevels(specularCube) - 1u);
  let light = textureSampleLevel(diffuseCube, environmentSampler, n, 0.0).rgb;
  let reflected = textureSampleLevel(specularCube, environmentSampler, r, roughness.x * last).rgb;
  let lut = textureSampleLevel(brdfTable, environmentSampler, vec2f(nv, roughness.x), 0.0).rg;
  let specular = saturate(surface.f0 * lut.x + lut.y);
  let fresnel = surface.f0 + (1.0 - surface.f0) * pow(1.0 - nv, 5.0);
  // Reserve enough energy for integrated reflection. AO applies only to diffuse.
  let diffuse = light * surface.diffuse * (1.0 - max(fresnel, specular)) * saturate(ao);
  var indirect = diffuse + reflected * specular;
  if (enableCoat && surface.coverage > 0.0) {
    let coatLight = textureSampleLevel(specularCube, environmentSampler, r, roughness.y * last).rgb;
    let coatLut = textureSampleLevel(brdfTable, environmentSampler, vec2f(nv, roughness.y), 0.0).rg;
    let coat = saturate(0.04 * coatLut.x + coatLut.y);
    let transmission = min((32.0 / 35.0) * (1.0 - coatFresnel(nv)), 1.0 - coat);
    indirect = mix(indirect, transmission * indirect + coatLight * coat, surface.coverage);
  }
  // A half-float source can reach 65504. Avoid overflowing the product
  // even at the maximum allowed scene intensity.
  if (intensity > 5.0e33) {
    // Scale by a power of two before multiplying. Dividing by the original
    // intensity can flush its reciprocal to zero on some adapters.
    let scaled = indirect * (intensity * (1.0 / 65536.0));
    return min(scaled, vec3f(5.0e33)) * 65536.0;
  }
  return indirect * intensity;
}
`;
