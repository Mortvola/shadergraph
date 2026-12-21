import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { pointShadowMapBindings, pointShadowNear, pointShadowResolution } from '../../src/Renderer/PointShadowSettings';
import { check } from '../inspector/input.mjs';

// Comparison only. Preserve the production light loops, projection, center
// comparison, range fade, cascade blend and shadow resources.
const pattern = `
const taps = array(vec2f(0), vec2f(1,0), vec2f(-1,0), vec2f(0,1), vec2f(0,-1),
  vec2f(.4,.4), vec2f(-.4,-.4), vec2f(.4,-.4), vec2f(-.4,.4));

fn linearDepth(z: f32, near: f32, far: f32) -> f32 {
  return near / max(1.0 - z * (1.0 - near / far), 1e-8);
}

// World-space penumbra radius on a plane parallel to the light.
fn penumbra(source: f32, receiver: f32, blocker: f32) -> f32 {
  return source * max(receiver - blocker, 0.0) / max(blocker, 1e-6);
}

fn cubeDepth(ray: vec3f, slot: i32, far: f32) -> f32 {
  let a = abs(ray);
  let scale = length(ray) / max(a.x, max(a.y, a.z));
  switch slot {
${pointShadowMapBindings.map((_, i) => `    case ${i}: {
      let z = textureSampleLevel(pointShadowDepth${i}, textureSampler, ray, 0);
      return linearDepth(z, ${pointShadowNear}, far) * scale;
    }`).join('\n')}
    default: { return far; }
  }
}
`;

function cube(fixed, source) {
  return `
  let planeDistance = dot(normal, offset);
  let texel = 2.0 / ${pointShadowResolution}.0;
  ${fixed ? 'let width = 3.0 * radius;' : `
  var sum = 0.0;
  var count = 0.0;
  for (var j = 0u; j < 5u; j++) {
    let ray = direction + 4.0 * radius * (tangent * taps[j].x + bitangent * taps[j].y);
    let blocker = cubeDepth(ray, slot, far);
    let receiverDepth = length(ray) * planeDistance / dot(normal, ray);
    if (blocker < receiverDepth - texelSize) {
      sum += blocker;
      count += 1.0;
    }
  }
  let d = length(offset);
  let spread = penumbra(${source}, d, sum / max(count, 1.0)) / d;
  let width = radius * select(1.0, clamp(spread / texel, 1.0, 4.0), count > 0.0);`}
  var total = center;
  for (var j = 1u; j < 9u; j++) {
    let ray = direction + width * (tangent * taps[j].x + bitangent * taps[j].y);
    total += samplePointShadowOnPlane(ray, normal, planeDistance, slot, far);
  }
  let visibility = total / 9.0;
  `;
}

// Derive texel size from the active projection. For perspective maps the
// gradient of projected depth is linear in UV on a planar receiver.
function planar(spot, fixed, source) {
  const texture = spot ? 'spotShadowDepth' : 'shadowDepth';
  const layer = spot ? '' : ', cascade';
  const bias = spot ? '0.000002' : '0.0002';
  return `
  let rows = transpose(${spot ? 'spotShadowMatrix' : 'shadows.matrices[cascade]'});
  let n = normalize((inverseViewMatrix * vec4f(viewNormal, 0)).xyz);
  let size = vec2f(textureDimensions(${texture}));
  let unit = vec2f(2,-2) / length(rows[0].xyz);
  let slope = vec2f(dot(normalize(rows[0].xyz), n), dot(normalize(rows[1].xyz), n));
  ${spot ? `
  let near = min(0.05, far * 0.01);
  let d = clip.w;
  let plane = dot(n, (inverseViewMatrix * vec4f(viewOffset, 0)).xyz);
  let gradient = -unit * slope * (near * far / (far - near)) / min(plane, -0.00001);
  let pixel = unit.x * d / size.x;
  let facing = abs(plane) / length(viewOffset);` : `
  let scale = length(rows[2].xyz);
  let facing = abs(dot(n, normalize(rows[2].xyz)));
  let gradient = unit * slope * scale / max(facing, 0.00001);
  let pixel = unit.x / size.x;`}
  let center = textureSampleCompareLevel(${texture}, shadowSampler, uv${layer}, projected.z - ${bias});
  if (facing <= 0.02) { return center; }
  let stepUV = smoothstep(0.02, 0.1, facing) / size;
  ${fixed ? 'let width = 3.0;' : `
  var sum = 0.0;
  var count = 0.0;
  for (var j = 0u; j < 5u; j++) {
    let coord = uv + taps[j] * stepUV * 4.0;
    if (any(coord < vec2f(0)) || any(coord >= vec2f(1))) { continue; }
    let pos = vec2i(coord * size);
    let z = textureLoad(${texture}, pos${layer}, 0);
    let reference = projected.z + dot((vec2f(pos) + 0.5) / size - uv, gradient);
    if (z < reference - ${bias}) {
      sum += ${spot ? 'linearDepth(z, near, far)' : '(reference - z) / scale'};
      count += 1.0;
    }
  }
  if (count == 0.0) { return center; }
  let spread = ${spot ? `penumbra(${source}, d, sum / count)` : '0.00465 * sum / count'};
  let width = min(spread / pixel, 4.0);`}
  var total = center;
  var weight = 1.0;
  for (var j = 1u; j < 9u; j++) {
    let delta = taps[j] * stepUV * width;
    let coord = uv + delta;
    if (any(coord < vec2f(0)) || any(coord >= vec2f(1))) { continue; }
    let reference = projected.z + dot(delta, gradient) - ${bias};
    total += textureSampleCompareLevel(${texture}, shadowSampler, coord${layer}, reference);
    weight += 1.0;
  }
  return total / weight;`;
}

export function softShader(mode) {
  const fixed = mode === 'fixed';
  const source = mode === 'small' ? 0.05 : 0.1651;
  let code = deferredCombineShader(true);
  function replace(marker, value) {
    const next = code.replaceAll(marker, value);
    check(code !== next, 'Shadow shader changed at ' + marker);
    code = next;
  }
  if (mode !== 'spot') {
    const start = code.indexOf('let planeDistance = dot(normal, offset);');
    const end = code.indexOf('return mix(visibility, 1.0, fade);', start);
    check(start >= 0 && end > start, 'Point shadow layout changed');
    code = code.slice(0, start) + cube(fixed, source) + code.slice(end);
  }
  if (mode !== 'point') {
    replace('spotVisibility(position: vec3f)',
      'spotVisibility(position: vec3f, viewNormal: vec3f, viewOffset: vec3f, far: f32)');
    replace('spotVisibility(position)', 'spotVisibility(position, normal, -toLight, spotLight.range)');
    replace('return textureSampleCompareLevel(spotShadowDepth, shadowSampler, uv, projected.z - 0.000002);',
      planar(true, fixed, source));
  }
  replace('directionalVisibility(position: vec3f)', 'directionalVisibility(position: vec3f, viewNormal: vec3f)');
  replace('directionalVisibility(position)', 'directionalVisibility(position, normal)');
  replace('sampleCascade(worldPosition: vec4f, cascade: u32)',
    'sampleCascade(worldPosition: vec4f, cascade: u32, viewNormal: vec3f)');
  for (const index of ['cascade', 'cascade + 1u']) {
    replace(`sampleCascade(worldPosition, ${index})`, `sampleCascade(worldPosition, ${index}, viewNormal)`);
  }
  replace('return textureSampleCompareLevel(shadowDepth, shadowSampler, uv, cascade, projected.z - 0.0002);',
    planar(false, fixed, source));
  return code + pattern;
}
