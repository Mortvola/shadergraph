import { indirectShader } from '../Indirect/ReceiverShader';
import { finiteColor, legacyColor } from './functions/color';
import { environmentLighting, environmentResources, probeLighting } from './functions/environmentLighting';
import { decodeCoat } from './functions/coat';
import { octFold, pbrLighting } from './functions/pbr';
import { common } from './common';
import { fullscreen } from './vertex/fullscreen';
import { outsideShadowRangeColor, shadowCascadeColors, shadowCascadeCount } from '../DirectionalShadowCascades';
import { pointShadowMapBindings, pointShadowNear, pointShadowResolution } from '../PointShadowSettings';
import { blinnPhongFunction } from './functions/blinnPhongFunction';

export const physicalFalloff = /*wgsl*/`
fn inverseSquare(distance: f32, radiusSquared: f32) -> f32 {
  return 1.0 / max(distance * distance, radiusSquared);
}

fn spotFalloff(distance: f32, range: f32, radiusSquared: f32) -> f32 {
  if (radiusSquared > 0.0) {
    return inverseSquare(distance, radiusSquared) * (1.0 - smoothstep(0.9 * range, range, distance));
  }
  return 1.0 - smoothstep(0.0, range, distance);
}
`;

// Select the model once per pixel. Generate both loops from one source so
// attenuation, cone tests and shadow sampling stay in sync.
export function lightLoops(pbr: boolean) {
  const evaluate = (color: string, weight: string) => {
    const args = `viewDir, normal, lightDirection, ${color}, ${weight}`;
    return pbr ? `directLight(surface, ${args})` : `blinnPhong(${args})`;
  };
  return /*wgsl*/`
  var lighting: Lighting;
  lighting.diffuse = vec3f(0.0);
  lighting.specular = vec3f(0.0);

  for (var i: u32; i < lights.numDirectional; i++) {
    var light = lights.directional[i];

    var lightColor = light.color.rgb;
    var lightDirection = normalize(light.direction.xyz);

    var visibility = 1.0;
    if (i32(i) == lights.shadowDirectionalIndex) {
      visibility = directionalVisibility(position);
    }
    var result = ${evaluate('lightColor', 'visibility')};

    lighting.diffuse += result.diffuse;
    lighting.specular += result.specular;
  }

  for (var i: u32 = 0; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    let offset = position - pointLight.position.xyz;
    if (all(offset == vec3f(0))) { continue; }
    let lightDirection = normalize(-offset);
    // Both models contribute zero behind the horizon.
    if (dot(normal, lightDirection) <= 0.0) {
      continue;
    }

    let lightColor = pointLight.color.rgb;
    let distance = length(offset);
    let falloff = pointLight.attConstant + pointLight.attLinear * distance
      + pointLight.attQuadratic * distance * distance;
    var attenuation: f32;
    if (pointLight.radiusSquared > 0.0) {
      attenuation = inverseSquare(distance, pointLight.radiusSquared);
    } else {
      attenuation = 1.0 / ${pbr ? 'max(falloff, 1e-8)' : 'falloff'};
    }

    var shadow = 1.0;
    if (pointLight.shadowSlot >= 0) {
      shadow = pointVisibility(offset, normal, distance, pointLight.shadowSlot, pointLight.shadowDistance);
    }
    let result = ${evaluate('lightColor', 'attenuation * shadow')};

    lighting.diffuse += result.diffuse;
    lighting.specular += result.specular;
  }

  for (var i: u32 = 0; i < lights.numSpotLights; i++) {
    let spotLight = lights.spotLights[i];
    let toLight = spotLight.position.xyz - position;
    let distance = length(toLight);
    if (distance <= 0.0 || distance >= spotLight.range) {
      continue;
    }

    let lightDirection = toLight / distance;
    let coneCosine = dot(lightDirection, spotLight.directionToLight.xyz);
    if (coneCosine < spotLight.outerCosine || dot(normal, lightDirection) <= 0.0) {
      continue;
    }

    var cone = 1.0;
    if (spotLight.innerCosine > spotLight.outerCosine) {
      cone = smoothstep(spotLight.outerCosine, spotLight.innerCosine, coneCosine);
    }
    let distanceFade = spotFalloff(distance, spotLight.range, spotLight.radiusSquared);
    var visibility = 1.0;
    if (i32(i) == lights.shadowSpotIndex) {
      visibility = spotVisibility(position);
    }
    let result = ${evaluate('spotLight.color.rgb', 'cone * distanceFade * visibility')};
    lighting.diffuse += result.diffuse;
    lighting.specular += result.specular;
  }
`;
}

const captureFunctions = /*wgsl*/`
fn probeRadiance(rgb: vec3f) -> vec4f {
  // Exclude NaNs before filtering can spread a bad texel across the cube.
  let valid = (bitcast<vec3u>(rgb) & vec3u(0x7fffffffu)) <= vec3u(0x7f800000u);
  return vec4f(clamp(select(vec3f(0), rgb, valid), vec3f(0), vec3f(65504)), 1);
}
`;

// Keep the direct-only shader independent of environment resources and AO loads.
export function deferredCombineShader(environment: boolean, capture = false, probe = false, baked = false) {
  const indirectEnabled = environment || probe;
  const indirect = probe ? ' + indirectLighting(surface, normal, viewDir, ao, roughness, position)'
    : environment ? ' + indirectLighting(surface, normal, viewDir, ao, roughness)' : '';
  const environmentInputs = indirectEnabled ? ', ao: f32, roughness: vec2f' : '';
  return /*wgsl*/`
${common}

${fullscreen}

${blinnPhongFunction}
${octFold}
${decodeCoat}
${pbrLighting}
${baked ? indirectShader(indirectEnabled ? 3 : 2) : ''}
${physicalFalloff}
${legacyColor}
${capture ? captureFunctions : ''}
${finiteColor}
fn sceneColor(radiance: vec3f) -> vec3f {
  if (cameraFrame.exposureGain != 0.0) { return finiteColor(radiance); }
  return displayP3(radiance);
}
${probe ? probeLighting(environment) : environment ? environmentResources + environmentLighting : ''}

@group(1) @binding(0) var textureSampler: sampler;
@group(1) @binding(1) var albedoTexture: texture_2d<f32>;
@group(1) @binding(2) var positionTexture: texture_2d<f32>;
@group(1) @binding(3) var normalTexture: texture_2d<f32>;
@group(1) @binding(4) var decalTexture: texture_2d<f32>;

struct DirectionalShadows {
  matrices: array<mat4x4f, ${shadowCascadeCount}>,
  ends: vec4f,
  blendStarts: vec4f,
}

@group(1) @binding(5) var<uniform> shadows: DirectionalShadows;
@group(1) @binding(6) var shadowDepth: texture_depth_2d_array;
@group(1) @binding(7) var shadowSampler: sampler_comparison;
${pointShadowMapBindings.map((binding, slot) =>
  `@group(1) @binding(${binding}) var pointShadowDepth${slot}: texture_depth_cube;`).join('\n')}

@group(1) @binding(12) var spotShadowDepth: texture_depth_2d;
@group(1) @binding(13) var<uniform> spotShadowMatrix: mat4x4f;

fn spotVisibility(position: vec3f) -> f32 {
  let worldPosition = inverseViewMatrix * vec4f(position, 1.0);
  let clip = spotShadowMatrix * worldPosition;
  if (clip.w <= 0.0) {
    return 1.0;
  }
  let projected = clip.xyz / clip.w;
  if (any(abs(projected.xy) > vec2f(1.0)) || projected.z < 0.0 || projected.z > 1.0) {
    return 1.0;
  }
  let uv = projected.xy * vec2f(0.5, -0.5) + 0.5;
  return textureSampleCompareLevel(spotShadowDepth, shadowSampler, uv, projected.z - 0.000002);
}

fn samplePointShadow(offset: vec3f, slot: i32, far: f32) -> f32 {
  let near = ${pointShadowNear}f;
  let axes = abs(offset);
  let faceDepth = max(axes.x, max(axes.y, axes.z));
  if (faceDepth <= near) {
    return 1.0;
  }

  let projected = far / (far - near) * (1.0 - near / faceDepth);
  let reference = projected - 0.000002;
  switch slot {
${pointShadowMapBindings.map((_, slot) => `    case ${slot}: {
      return textureSampleCompareLevel(pointShadowDepth${slot}, shadowSampler, offset, reference);
    }`).join('\n')}
    default: { return 1.0; }
  }
}

fn samplePointShadowOnPlane(ray: vec3f, normal: vec3f, planeDistance: f32, slot: i32, far: f32) -> f32 {
  let offset = ray * (planeDistance / dot(normal, ray));
  return samplePointShadow(offset, slot, far);
}

fn pointVisibility(viewOffset: vec3f, viewNormal: vec3f, distanceToLight: f32, slot: i32, far: f32) -> f32 {
  if (distanceToLight <= ${pointShadowNear}f || distanceToLight >= far) {
    return 1.0;
  }

  let receiver = (inverseViewMatrix * vec4f(viewOffset, 0.0)).xyz;
  let normal = normalize((inverseViewMatrix * vec4f(viewNormal, 0.0)).xyz);
  let facing = dot(normal, normalize(-receiver));
  let axes = abs(receiver);
  let faceDepth = max(axes.x, max(axes.y, axes.z));
  let texelSize = 2.0 * faceDepth / f32(${pointShadowResolution});

  // Move the receiver toward the lit side by at most one shadow texel.
  // The offset is strongest at grazing angles, where depth varies across a texel.
  let receiverBias = texelSize * (1.0 - clamp(facing, 0.0, 1.0));
  let offset = receiver + normal * receiverBias;
  let center = samplePointShadow(offset, slot, far);
  let fade = smoothstep(far * 0.9, far, distanceToLight);

  let direction = normalize(offset);
  let incidence = abs(dot(normal, direction));
  // Shrink the kernel near grazing angles, where a small ray offset can move
  // its intersection far along the receiver plane.
  let radius = (2.0 / f32(${pointShadowResolution})) * smoothstep(0.02, 0.1, incidence);
  if (radius == 0.0) {
    return mix(center, 1.0, fade);
  }

  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(direction.y) > 0.99);
  let tangent = normalize(cross(up, direction));
  let bitangent = cross(direction, tangent);

  // Compare each cubemap tap at the depth where its ray reaches the receiver
  // plane. A shared radial distance can put neighboring taps below the surface.
  let planeDistance = dot(normal, offset);
  let visibility = (
    center
    + samplePointShadowOnPlane(direction + radius * tangent, normal, planeDistance, slot, far)
    + samplePointShadowOnPlane(direction - radius * tangent, normal, planeDistance, slot, far)
    + samplePointShadowOnPlane(direction + radius * bitangent, normal, planeDistance, slot, far)
    + samplePointShadowOnPlane(direction - radius * bitangent, normal, planeDistance, slot, far)
  ) * 0.2;
  return mix(visibility, 1.0, fade);
}

fn sampleCascade(worldPosition: vec4f, cascade: u32) -> f32 {
  let projected = shadows.matrices[cascade] * worldPosition;
  let uv = projected.xy * vec2f(0.5, -0.5) + vec2f(0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || projected.z < 0.0 || projected.z > 1.0) {
    return 1.0;
  }
  return textureSampleCompareLevel(shadowDepth, shadowSampler, uv, cascade, projected.z - 0.0002);
}

fn shadowCascadeAtDepth(depth: f32) -> u32 {
  if (depth > 0.0) {
    for (var cascade = 0u; cascade < ${shadowCascadeCount}u; cascade++) {
      if (depth <= shadows.ends[cascade]) {
        return cascade;
      }
    }
  }
  return ${shadowCascadeCount}u;
}

fn cascadeBlend(cascade: u32, depth: f32) -> f32 {
  return smoothstep(shadows.blendStarts[cascade], shadows.ends[cascade], depth);
}

fn directionalVisibility(position: vec3f) -> f32 {
  let depth = -position.z;
  let cascade = shadowCascadeAtDepth(depth);
  if (cascade == ${shadowCascadeCount}u) {
    return 1.0;
  }

  let worldPosition = inverseViewMatrix * vec4f(position, 1.0);
  let visibility = sampleCascade(worldPosition, cascade);
  let blend = cascadeBlend(cascade, depth);
  if (blend <= 0.0) {
    return visibility;
  }
  var nextVisibility = 1.0;
  if (cascade + 1u < ${shadowCascadeCount}u) {
    nextVisibility = sampleCascade(worldPosition, cascade + 1u);
  }
  return mix(visibility, nextVisibility, blend);
}

const cascadeColors = array(
  ${[...shadowCascadeColors, outsideShadowRangeColor].map((rgb) => `vec3f(${rgb.join(', ')})`).join(',\n  ')}
);

fn shadowCascadeColor(depth: f32) -> vec3f {
  let cascade = shadowCascadeAtDepth(depth);
  if (lights.shadowDirectionalIndex < 0 || cascade == ${shadowCascadeCount}u) {
    return cascadeColors[${shadowCascadeCount}u];
  }
  return mix(cascadeColors[cascade], cascadeColors[cascade + 1u], cascadeBlend(cascade, depth));
}

fn lighting(albedo: vec3f, position: vec3f, normal: vec3f) -> vec3f {
  let viewDir = normalize(-position);
  ${lightLoops(false)}
  return (vec3f(0.25) + lighting.diffuse + lighting.specular) * albedo;
}

fn shadePbr(surface: Surface, position: vec3f, normal: vec3f${environmentInputs}) -> vec3f {
  let viewDir = select(normalize(-position), vec3f(0, 0, 1), projectionMatrix[3][3] == 1.0);
  ${lightLoops(true)}
  let direct = lighting.diffuse + lighting.specular${baked ? ' + bakedResponse(surface, normal, viewDir)' : ''};
  return ${capture ? '' : 'sceneColor'}(direct${indirect});
}

fn rangeCircles(wp: vec4f, albedo: vec3f) -> vec3f {
  for (var i: u32 = 0; i < circles.numCircles; i++) {
    var circle = circles.circles[i];

    var d = distance(wp.xz, circle.position.xz);

    if (d >= circle.radius && d < circle.radius + circle.thickness) {
      return circle.color.rgb;
    }
  }

  return albedo;
}

override showCheckerboard: bool = false;
override showShadowCascades: bool = false;

@fragment
fn fs(${capture ? 'input' : 'vertexOut'}: VertexOut) -> @location(0) vec4f
{
  ${capture ? `// Cube layers have the opposite horizontal convention from our camera.
  var vertexOut = input;
  vertexOut.position.x = f32(textureDimensions(positionTexture).x) - input.position.x;
  vertexOut.texcoord.x = 1.0 - input.texcoord.x;` : ''}
  var albedo = textureSample(albedoTexture, textureSampler, vertexOut.texcoord).rgb;
  var position = textureLoad(positionTexture, vec2i(vertexOut.position.xy), 0);
  let packed = textureLoad(normalTexture, vec2i(vertexOut.position.xy), 0);
  // Coated tags may have either sign. Classify before background and cascade tests.
  let coated = enableCoat && isCoated(packed.w);
  let isPbr = coated || packed.w <= -1.0;
  let normalSample = packed.xyz;
  var decal = textureSample(decalTexture, textureSampler, vertexOut.texcoord);

  if (showCheckerboard && !isPbr && all(normalSample == vec3f(0.0)) && decal.a == 0.0) {
    let square = vec2u(vertexOut.position.xy) / 16u;
    let shade = select(0.20, 0.40, ((square.x + square.y) % 2u) == 0u);
    return vec4f(vec3f(shade), 1.0);
  }

  if (showShadowCascades && (isPbr || any(normalSample != vec3f(0.0)))) {
    return vec4f(shadowCascadeColor(-position.z), 1.0);
  }

  ${capture ? `if (all(packed == vec4f(0, 0, 0, 1))) {
    ${environment ? `let ndc = vertexOut.texcoord * vec2f(2, -2) + vec2f(-1, 1);
    let ray = environmentDirection(vec3f(ndc, -1));
    let sky = textureSampleLevel(specularCube, environmentSampler, ray, 0.0).rgb;
    return probeRadiance(sky * min(environmentSettings.x, 5.0e33));` : 'return vec4f(0, 0, 0, 1);'}
  }
  ` : environment ? `// Only the clear value has w = 1. A zero xyz alone can be a PBR surface.
  if (environmentSettings.w >= 0.0 && all(packed == vec4f(0, 0, 0, 1)) && decal.a == 0.0) {
    return environmentBackground(vertexOut.texcoord);
  }
  ` : ''}var id = position.w;
  position.w = 1;

  var wp = inverseViewMatrix * position;

  albedo = mix(albedo, decal.rgb, decal.aaa);

  if (isPbr) {
    var surface: Surface;
    ${indirectEnabled ? 'var ao: f32; var roughness: vec2f;' : ''}
    if (coated) {
      // Alpha contains payload bits. Only the display RGB path may use filtered samples.
      let alpha = textureLoad(albedoTexture, vec2i(vertexOut.position.xy), 0).a;
      let fields = decodeCoat(vec3f(packed.zw, alpha));
      ${indirectEnabled ? 'ao = fields.base.z; roughness = vec2f(fields.base.y, fields.coat.y);' : ''}
      surface = withCoat(pbrSurface(saturate(albedo), fields.base.x, fields.base.y), fields.coat);
    } else {
      surface = pbrSurface(saturate(albedo), packed.z, -packed.w - 1.0);
      ${indirectEnabled ? `ao = textureLoad(albedoTexture, vec2i(vertexOut.position.xy), 0).a;
      roughness = vec2f(-packed.w - 1.0, 0.0);` : ''}
    }
    ${baked ? `baked = receiveDiffuse(vec2i(vertexOut.position.xy), wp.xyz, unpackNormal(packed.xy));
    ${indirectEnabled ? 'if (baked.a > 0. && volume.replaceSky != 0u) { ao = 0.; }' : ''}` : ''}
    albedo = shadePbr(surface, position.xyz, unpackNormal(packed.xy)${indirectEnabled ? ', ao, roughness' : ''});
  } else {
    albedo = lighting(albedo, position.xyz, normalize(normalSample));
    ${capture ? 'albedo = legacyRadiance(albedo);'
    : 'if (cameraFrame.exposureGain != 0.0) { albedo = finiteColor(legacyRadiance(albedo)); }'}
  }

  ${capture ? 'return probeRadiance(albedo);' : `if (id == 0.0) {
    albedo = rangeCircles(wp, albedo);
  }

  return vec4f(albedo, 1.0);`}
}
`
}

export const deferredCombine = deferredCombineShader(false);
