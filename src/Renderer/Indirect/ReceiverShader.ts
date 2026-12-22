import { subdivisions } from './Probes';

export const receiverShader = /* wgsl */`
@group(0) @binding(0) var<uniform> projectionMatrix: mat4x4f;
@group(0) @binding(1) var<uniform> viewMatrix: mat4x4f;
@group(1) @binding(0) var atlas: texture_2d<f32>;
@group(1) @binding(1) var filtering: sampler;
@group(1) @binding(2) var<storage, read> transforms: array<mat4x4f>;
@group(1) @binding(3) var<storage, read> tiles: array<vec4f>;

struct Receiver {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn vs(@builtin(instance_index) id: u32, @location(0) p: vec4f, @location(1) uv: vec2f,
              @location(2) chart: u32, @location(3) first: u32) -> Receiver {
  let tile = tiles[first+chart];
  var r: Receiver;
  // Match meshVertex's multiplication order for depth equality. Every vertex
  // of a fallback triangle belongs to the same chart and clips together.
  r.position = projectionMatrix * viewMatrix * transforms[id] * p;
  if (tile.x == 0.) { r.position = vec4f(2., 2., 2., 1.); }
  r.uv = uv*tile.xy + tile.zw;
  return r;
}

@fragment fn fs(r: Receiver) -> @location(0) vec4f {
  return textureSample(atlas, filtering, r.uv);
}
`;

export function fieldShader(group: number) {
  return /* wgsl */`
struct Volume {
  low: vec3f, hasAtlas: u32,
  high: vec3f, replaceSky: u32,
  size: vec3u, count: u32,
}
@group(${group}) @binding(0) var<uniform> volume: Volume;
@group(${group}) @binding(1) var<storage, read> coefficients: array<vec4f>;
@group(${group}) @binding(2) var<storage, read> masks: array<u32>;

fn sampleField(world: vec3f, normal: vec3f) -> vec4f {
  if (volume.count == 0u || any(world < volume.low) || any(world > volume.high)) { return vec4f(0); }
  let size = volume.size;
  let cells = size - 1u;
  let coord = (world-volume.low)/(volume.high-volume.low)*vec3f(cells);
  let base = min(vec3u(coord), cells-1u);
  let f = clamp(coord-vec3f(base), vec3f(0), vec3f(1));
  let cell = base.x + cells.x*(base.y + cells.y*base.z);
  let n = ${subdivisions}u;
  let sub = min(vec3u(f*f32(n)), vec3u(n-1u));
  let i = cell*n*n*n + sub.x + n*(sub.y+n*sub.z);
  let mask = (masks[i>>2u] >> ((i&3u)*8u)) & 255u;
  let basis = vec4f(1., normal);
  var sum = vec4f(0);
  for (var corner = 0u; corner < 8u; corner++) {
    if ((mask & (1u<<corner)) == 0u) { continue; }
    let bits = vec3u(corner,corner>>1u,corner>>2u) & vec3u(1u);
    let p = base+bits;
    let id = p.x+size.x*(p.y+size.y*p.z);
    let w = select(vec3f(1)-f, f, bits != vec3u(0));
    let rgb = vec3f(dot(coefficients[id],basis), dot(coefficients[id+volume.count],basis),
      dot(coefficients[id+2u*volume.count],basis));
    sum += vec4f(rgb,1.)*(w.x*w.y*w.z);
  }
  if (sum.w <= 0.) { return vec4f(0); }
  return vec4f(max(vec3f(0), sum.rgb/sum.w),1.);
}
`;
}

export function indirectShader(group: number) {
  return /* wgsl */`
${fieldShader(group)}
@group(${group}) @binding(3) var coverage: texture_2d<f32>;
var<private> baked: vec4f;
fn receiveDiffuse(pixel: vec2i, world: vec3f, viewNormal: vec3f) -> vec4f {
  if (volume.hasAtlas != 0u) {
    let tile = textureLoad(coverage, pixel, 0);
    if (tile.a > 0.5) { return tile; }
  }
  return sampleField(world, normalize((inverseViewMatrix*vec4f(viewNormal,0.)).xyz));
}

fn bakedResponse(surface: Surface, normal: vec3f, viewDir: vec3f) -> vec3f {
  let nv = saturate(dot(normal,viewDir));
  let fresnel = surface.f0 + (1. - surface.f0)*pow(1.-nv,5.);
  let transmission = min((32./35.)*(1.-coatFresnel(nv)),1.);
  return baked.rgb * surface.diffuse * (1.-fresnel) * mix(1.,transmission,surface.coverage);
}
`;
}
