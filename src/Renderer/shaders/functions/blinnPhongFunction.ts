export const blinnPhongFunction = /*wgsl*/`
struct Lighting {
  diffuse: vec3f,
  specular: vec3f,
}

fn blinnPhong(
  viewDirection: vec3f, // assumed to be normalied
  normal: vec3f, // assumed to be normalized
  lightDirection: vec3f,  // assumed to be normalized
  lightColor: vec3f,
  attenuation: f32,
) -> Lighting
{
  var output: Lighting;

  var specularStrength = 0.5;
  var shininess = 2.0;

  // Skip diffuse and specular lighting when the light is at or behind the surface horizon.
  let NdotL = dot(normal, lightDirection);
  if (NdotL <= 0.0) {
    return Lighting(vec3f(0.0), vec3f(0.0));
  }
  output.diffuse = NdotL * lightColor * attenuation;

  let halfway = viewDirection + lightDirection;
  let halfwayDir = halfway * inverseSqrt(max(dot(halfway, halfway), 1e-8));
  let NdotH = max(dot(normal, halfwayDir), 0.0);
  // Weight specular by the incident cosine so grazing faces fade to zero instead of flickering.
  output.specular = NdotL * specularStrength * pow(NdotH, shininess) * lightColor * attenuation;

  return output;
}
`
