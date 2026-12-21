import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { check } from '../inspector/input.mjs';

// Shared by the isolated room pipelines and the synthetic depth discontinuity scan.
// Positions are in view space. An off-screen or missing sample represents open space.
const sampling = `
const reach = 0.16;
const bias = 0.003;
fn screenPixel(p: vec3f) -> vec2i {
  let clip = projectionMatrix * vec4f(p, 1);
  if (clip.w <= 0.0 || clip.z < 0.0 || clip.z > clip.w) { return vec2i(-1); }
  let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
  return vec2i(floor(uv * vec2f(textureDimensions(positionTexture))));
}
fn samplePosition(q: vec2i) -> vec3f {
  if (any(q < vec2i(0)) || any(q >= vec2i(textureDimensions(positionTexture)))) { return vec3f(0); }
  return textureLoad(positionTexture, q, 0).xyz;
}
fn screenRadius(p: vec3f) -> f32 {
  let height = f32(textureDimensions(positionTexture).y);
  return clamp(reach * 0.5 * height * abs(projectionMatrix[1].y) / max(-p.z, 0.001), 1.0, 64.0);
}
`;

function ssao(count) {
  return `
fn visibilityAO(p: vec3f, n: vec3f) -> f32 {
  let center = screenPixel(p);
  let radius = screenRadius(p);
  var obscured = 0.0;
  for (var i = 0u; i < ${count}u; i++) {
    let angle = 2.39996323 * f32(i);
    let r = (f32(i) + 0.5) / ${count}.0;
    let s = samplePosition(center + vec2i(round(vec2f(cos(angle), sin(angle)) * r * radius)));
    let d = s - p;
    let len = length(d);
    if (s.z < 0.0 && len > bias && len < reach) {
      obscured += max(0.0, dot(n, d) - bias) / len * (1.0 - len / reach);
    }
  }
  return saturate(1.0 - 2.0 * obscured / ${count}.0);
}`;
}

function gtao(slices, steps) {
  return `
// Integral of (nv*cos(a) + nt*sin(a))*sin(a) from the eye ray to the horizon.
fn arc(nv: f32, nt: f32, a: f32) -> f32 {
  let s = sin(a);
  return 0.5 * (nv*s*s + nt*(a - s*cos(a)));
}
fn visibilityAO(p: vec3f, n: vec3f) -> f32 {
  let v = normalize(-p);
  let nv = dot(v, n);
  if (nv <= 0.0) { return 1.0; }
  let center = screenPixel(p);
  let radius = screenRadius(p);
  let right = normalize(cross(vec3f(0,1,0), v));
  let up = cross(v, right);
  var visible = 0.0;
  var openArc = 0.0;
  for (var i = 0u; i < ${slices * 2}u; i++) {
    let angle = f32(i) * 3.14159265 / ${slices}.0;
    let t = right * cos(angle) + up * sin(angle);
    let nt = dot(n, t);
    let limit = 1.57079633 + atan2(nt, nv);
    // Project this view-aligned slice into the screen, including foreshortening.
    let delta = (t.xy - p.xy * (t.z / p.z)) * vec2f(1,-1);
    let axis = normalize(delta);
    var horizon = limit;
    for (var j = 1u; j <= ${steps}u; j++) {
      let r = f32(j) / ${steps}.0;
      let s = samplePosition(center + vec2i(round(axis * (radius * r * r))));
      let d = s - p;
      let len = length(d);
      if (s.z < 0.0 && len > bias && len < reach && dot(n,d) > bias && dot(t,d) > 0.0) {
        let a = atan2(dot(t,d), dot(v,d) - bias);
        horizon = min(horizon, mix(a, limit, len / reach));
      }
    }
    visible += arc(nv, nt, horizon);
    openArc += arc(nv, nt, limit);
  }
  return saturate(visible / max(openArc, 1e-6));
}`;
}

function contact(steps) {
  return `
fn contactVisibility(p: vec3f, n: vec3f, l: vec3f, distanceToLight: f32) -> f32 {
  let extent = min(0.12, distanceToLight);
  let origin = p + n * bias;
  for (var i = 1u; i <= ${steps}u; i++) {
    let ratio = f32(i) / ${steps}.0;
    let ray = origin + l * (extent * ratio);
    let s = samplePosition(screenPixel(ray));
    let gap = s.z - ray.z;
    if (s.z < 0.0 && gap > bias && gap < 0.025 && dot(n, s - p) > bias) {
      return smoothstep(0.6, 1.0, ratio);
    }
  }
  return 1.0;
}`;
}

export function functions(mode) {
  if (mode === 'contact') return sampling + contact(8);
  if (mode === 'ssao') return sampling + ssao(12);
  if (mode === 'gtao') return sampling + gtao(3, 2);
  if (mode === 'dense') return sampling + gtao(4, 3);
  throw new Error('Unknown occlusion mode ' + mode);
}

export function candidate(mode) {
  const control = deferredCombineShader(true);
  let code = control;
  if (mode === 'contact') {
    const marker = 'shadow = pointVisibility(offset, normal, distance, '
      + 'pointLight.shadowSlot, pointLight.shadowDistance);';
    check(code.split(marker).length === 3, 'Expected Lit and PBR point loops');
    code = code.replaceAll(marker, marker + `
      if (pointLight.radiusSquared > 0.0 && shadow > 0.0) {
        shadow = min(shadow, contactVisibility(position, normal, lightDirection, distance));
      }`);
  } else {
    // Keep authored AO, specular and direct light separate. Avoid multiplying
    // two occlusion estimates of the same contact into the diffuse term.
    const ambient = 'vec3f(0.25) + lighting.diffuse';
    const diffuse = 'indirectLighting(surface, normal, viewDir, ao, roughness)';
    check(code.includes(ambient) && code.includes(diffuse), 'Ambient lighting changed');
    code = code.replace(ambient, 'vec3f(0.25 * visibilityAO(position, normal)) + lighting.diffuse')
      .replace(diffuse, 'indirectLighting(surface, normal, viewDir, min(ao, screenAO), roughness)')
      .replace('let direct = lighting.diffuse', `var screenAO = 1.0;
  if (environmentSettings.x > 0.0) { screenAO = visibilityAO(position, normal); }
  let direct = lighting.diffuse`);
  }
  return code + functions(mode);
}
