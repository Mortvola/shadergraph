import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { meshInstances } from '../../src/Renderer/shaders/meshInstances';
import { check } from '../inspector/input.mjs';

// Match meshVertex's multiplication order for depth equality. The extra stream
// models a chart UV and the instance stream selects a tile and atlas layer.
export const receiver = /* wgsl */`
@group(0) @binding(0) var<uniform> projectionMatrix: mat4x4f;
@group(0) @binding(1) var<uniform> viewMatrix: mat4x4f;
${meshInstances}
@group(2) @binding(0) var atlas: texture_2d_array<f32>;
@group(2) @binding(1) var filtering: sampler;

struct Receiver {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) layer: u32,
}

@vertex fn vs(@builtin(instance_index) instanceIndex: u32, @location(0) position: vec4f,
              @location(1) uv: vec2f, @location(2) tile: vec4f) -> Receiver {
  var r: Receiver;
  r.position = projectionMatrix * viewMatrix * modelMatrix[instanceIndex] * position;
  r.uv = tile.xy + uv * tile.z;
  r.layer = u32(tile.w);
  return r;
}

@fragment fn fs(r: Receiver) -> @location(0) vec4f {
  return vec4f(textureSample(atlas, filtering, r.uv, r.layer).rgb, 1);
}
`;

// Pack RGB first-order coefficients into three adjacent volumes, clamping
// each lookup to texel centers so filtering never mixes color channels.
export function combineShader(hybrid) {
  const extra = /* wgsl */`
@group(2) @binding(7) var field: texture_3d<f32>;
${hybrid ? '@group(2) @binding(8) var coverage: texture_2d<f32>; var<private> pixel: vec2i;' : ''}

fn receive(position: vec3f, normal: vec3f) -> vec3f {
  ${hybrid ? 'let stored = textureLoad(coverage, pixel, 0); if stored.a > 0.0 { return stored.rgb; }' : ''}
  let world = (inverseViewMatrix * vec4f(position, 1)).xyz;
  let n = normalize((inverseViewMatrix * vec4f(normal, 0)).xyz);
  let basis = vec4f(1., n);
  let unit = saturate((world - probe.center) / (2.0 * probe.extent) + 0.5);
  let size = vec3f(textureDimensions(field));
  let dz = vec3f(0., 0., 1./3.);
  let uv = (unit * (size * vec3f(1., 1., 1./3.) - 1.) + 0.5) / size;
  return max(vec3f(0), vec3f(
    dot(basis, textureSampleLevel(field, environmentSampler, uv, 0.)),
    dot(basis, textureSampleLevel(field, environmentSampler, uv + dz, 0.)),
    dot(basis, textureSampleLevel(field, environmentSampler, uv + 2.*dz, 0.))));
}
`;
  let code = deferredCombineShader(true, false, true);
  function insert(anchor, line) {
    check(code.split(anchor).length === 2, 'Deferred shader changed near ' + anchor);
    code = code.replace(anchor, line + '\n  ' + anchor);
  }
  insert('fn indirectLighting(', extra);
  if (hybrid) insert('var position = textureLoad(positionTexture', 'pixel = vec2i(vertexOut.position.xy);');
  // Synthetic local source independent of the night scene's zero global intensity.
  insert('let diffuse = light *', 'let bounce = receive(position, normal);');
  return code.replace('let diffuse = light *', 'let diffuse = (light + bounce) *');
}
