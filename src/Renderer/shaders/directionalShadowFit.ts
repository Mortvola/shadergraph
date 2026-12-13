import { shadowCascadeCount } from '../DirectionalShadowCascades';

export const shadowDepthTileSize = 16;

export const directionalShadowFit = /* wgsl */`
struct FitParameters {
  inverseProjection: mat4x4f,
  cameraToLight: mat4x4f,
  lightView: mat4x4f,
  limits: vec4f, // Camera near, maximum receiver distance, map resolution, automatic fitting.
}

struct VisibleDepth {
  nearInverted: atomic<u32>,
  far: atomic<u32>,
}

struct CascadeData {
  matrices: array<mat4x4f, ${shadowCascadeCount}>,
  ends: vec4f,
  blendStarts: vec4f,
  previousRange: vec2f,
}

@group(0) @binding(0) var<uniform> fit: FitParameters;
@group(0) @binding(1) var<storage, read_write> visibleDepth: VisibleDepth;
@group(0) @binding(2) var positionTexture: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> cascades: CascadeData;

var<workgroup> tileNearInverted: atomic<u32>;
var<workgroup> tileFar: atomic<u32>;

@compute @workgroup_size(8, 8)
fn reduceVisibleDepth(
  @builtin(global_invocation_id) thread: vec3u,
  @builtin(local_invocation_index) index: u32,
) {
  if (index == 0u) {
    atomicStore(&tileNearInverted, 0u);
    atomicStore(&tileFar, 0u);
  }
  workgroupBarrier();

  let size = textureDimensions(positionTexture);
  let origin = thread.xy * 2u;
  var nearest = 0u;
  var farthest = 0u;

  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let pixel = origin + vec2u(x, y);
      if (all(pixel < size)) {
        // The geometry pass clears its position texture to zero.
        let depth = -textureLoad(positionTexture, vec2i(pixel), 0).z;
        if (depth > 0.0 && depth <= fit.limits.y) {
          let bits = bitcast<u32>(depth);
          nearest = max(nearest, ~bits);
          farthest = max(farthest, bits);
        }
      }
    }
  }

  if (farthest != 0u) {
    atomicMax(&tileNearInverted, nearest);
    atomicMax(&tileFar, farthest);
  }
  workgroupBarrier();

  if (index == 0u && atomicLoad(&tileFar) != 0u) {
    atomicMax(&visibleDepth.nearInverted, atomicLoad(&tileNearInverted));
    atomicMax(&visibleDepth.far, atomicLoad(&tileFar));
  }
}

fn fitRange() -> vec2f {
  let limits = fit.limits.xy;
  let farBits = atomicLoad(&visibleDepth.far);
  if (fit.limits.w == 0.0 || farBits == 0u) {
    cascades.previousRange = vec2f(0.0);
    return limits;
  }

  let visibleNear = bitcast<f32>(~atomicLoad(&visibleDepth.nearInverted));
  let visibleFar = bitcast<f32>(farBits);
  let padding = max(1.0, (visibleFar - visibleNear) * 0.15);
  // Round outward so subpixel changes do not continuously move the cascade boundaries.
  var bounds = vec2f(
    max(limits.x, floor((visibleNear - 0.5) * 2.0) * 0.5),
    min(limits.y, ceil((visibleFar + padding) * 2.0) * 0.5),
  );
  let previous = cascades.previousRange;
  if (previous.y > 0.0) {
    // Expand immediately when geometry enters view. Shrink gradually to limit visible jumps.
    bounds.x = max(limits.x, min(bounds.x, previous.x + 0.25));
    bounds.y = min(limits.y, max(bounds.y, previous.y - 0.5));
  }
  cascades.previousRange = bounds;
  return bounds;
}

fn shadowMatrix(near: f32, far: f32) -> mat4x4f {
  var corners: array<vec3f, 8>;
  var center = vec3f(0.0);

  for (var i = 0u; i < 4u; i++) {
    let xy = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
    let front = fit.inverseProjection * vec4f(xy, 0.0, 1.0);
    let back = fit.inverseProjection * vec4f(xy, 1.0, 1.0);
    let origin = front.xyz / front.w;
    let ray = back.xyz / back.w - origin;
    let nearPoint = origin + ray * ((-near - origin.z) / ray.z);
    let farPoint = origin + ray * ((-far - origin.z) / ray.z);
    corners[i] = (fit.cameraToLight * vec4f(nearPoint, 1.0)).xyz;
    corners[i + 4u] = (fit.cameraToLight * vec4f(farPoint, 1.0)).xyz;
    center += corners[i] + corners[i + 4u];
  }
  center *= 0.125;

  var radius = 0.0;
  for (var i = 0u; i < 8u; i++) {
    radius = max(radius, distance(corners[i], center));
  }
  let extent = ceil(radius * (1.0 + 2.0 / fit.limits.z) * 16.0) / 16.0;
  let texel = 2.0 * extent / fit.limits.z;
  let snapped = round(center.xy / texel) * texel;
  // Always allow upstream casters out to the original maximum shadow distance.
  let depthRange = 2.0 * extent + fit.limits.y;
  let nearZ = center.z + extent + fit.limits.y;
  let projection = mat4x4f(
    vec4f(1.0 / extent, 0.0, 0.0, 0.0),
    vec4f(0.0, 1.0 / extent, 0.0, 0.0),
    vec4f(0.0, 0.0, -1.0 / depthRange, 0.0),
    vec4f(-snapped / extent, nearZ / depthRange, 1.0),
  );
  return projection * fit.lightView;
}

@compute @workgroup_size(1)
fn fitCascades() {
  let bounds = fitRange();
  var previousEnd = bounds.x;
  var start = bounds.x;
  for (var i = 0u; i < ${shadowCascadeCount}u; i++) {
    let fraction = f32(i + 1u) / f32(${shadowCascadeCount});
    let logarithmic = bounds.x * pow(bounds.y / bounds.x, fraction);
    let end = mix(mix(bounds.x, bounds.y, fraction), logarithmic, 0.5);
    let blendStart = end - 0.1 * (end - previousEnd);
    cascades.matrices[i] = shadowMatrix(start, end);
    cascades.ends[i] = end;
    cascades.blendStarts[i] = blendStart;
    previousEnd = end;
    start = blendStart;
  }
}
`;
