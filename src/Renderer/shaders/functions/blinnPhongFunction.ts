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

  var halfwayDir = normalize(viewDirection + lightDirection);
  var NdotH = dot(normal, halfwayDir);
  output.specular = specularStrength * pow(max(NdotH, 0), shininess) * lightColor * attenuation;

  return output;
}
`
