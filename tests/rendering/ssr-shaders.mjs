import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { common } from '../../src/Renderer/shaders/common';
import { fullscreen } from '../../src/Renderer/shaders/vertex/fullscreen';
import { decodeCoat } from '../../src/Renderer/shaders/functions/coat';
import { octFold, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';

// Use the renderer's capture decoder, light loops, shadow tests and legacy
// conversion. Fail loudly when the generated shader no longer matches.
export function sourceShader(environment) {
  let code = deferredCombineShader(environment, true);
  function replace(pattern, replacement) {
    if (code.split(pattern).length !== 2) throw new Error('Expected one source hook ' + pattern);
    code = code.replace(pattern, replacement);
  }
  replace(/\/\/ Cube layers[^]*?input\.texcoord\.x;/, `
  var vertexOut = input;
  let size = textureDimensions(positionTexture);
  let pixel = min(vec2u(input.position.xy) * 2u + 1u, size - 1u);
  vertexOut.position = vec4f(vec2f(pixel) + 0.5, 0, 1);
  vertexOut.texcoord = vertexOut.position.xy / vec2f(size);`);
  replace(/if \(all\(packed == vec4f\(0, 0, 0, 1\)\)\) \{[^]*?\n {2}\}/, `
  if (all(packed == vec4f(0, 0, 0, 1)) || !(position.z < 0.0) ||
      any((bitcast<vec3u>(position.xyz) & vec3u(0x7fffffffu)) >= vec3u(0x7f800000u))) {
    return vec4f(0);
  }`);
  if (environment) {
    // Preserve diffuse AO, energy partition and coat transmission, but take
    // neither lobe's incoming specular from the environment.
    replace(/let reflected = textureSampleLevel\(specularCube[^;]+;/, 'let reflected = vec3f(0);');
    replace(/let coatLight = textureSampleLevel\(specularCube[^;]+;/, 'let coatLight = vec3f(0);');
  }
  return code;
}

export const traceShader = /* wgsl */`
${common}
${fullscreen}
${octFold}
${decodeCoat}
${blinnPhongFunction}
${pbrLighting}
@group(1) @binding(1) var albedo: texture_2d<f32>;
@group(1) @binding(2) var positions: texture_2d<f32>;
@group(1) @binding(3) var normals: texture_2d<f32>;
@group(2) @binding(0) var source: texture_2d<f32>;
@group(2) @binding(1) var<uniform> settings: vec4f;

const limit = 6.0;
const strideCount = 24;
const refinements = 4;
struct Hit {
  color: vec3f,
  confidence: f32,
  distance: f32,
  steps: i32,
}

fn valid(p: vec3f) -> bool {
  return p.z < 0 && all((bitcast<vec3u>(p) & vec3u(0x7fffffffu)) < vec3u(0x7f800000u));
}

fn normalAt(pixel: vec2i) -> vec3f {
  let n = textureLoad(normals, pixel, 0);
  if (isCoated(n.w) || n.w <= -1) { return unpackNormal(n.xy); }
  return n.xyz;
}

// The biased start must lie inside WebGPU's homogeneous clip volume.
// Intersect the ray with all six half-spaces before doing the divide.
fn clippedLength(a: vec4f, d: vec4f) -> f32 {
  let inside = array(a.w+a.x, a.w-a.x, a.w+a.y, a.w-a.y, a.z, a.w-a.z);
  let slope = array(d.w+d.x, d.w-d.x, d.w+d.y, d.w-d.y, d.z, d.w-d.z);
  var end = limit;
  for (var i = 0; i < 6; i++) {
    if (inside[i] < 0) { return 0; }
    if (slope[i] < 0) { end = min(end, -inside[i] / slope[i]); }
  }
  return end;
}

fn screen(clip: vec4f, size: vec2f) -> vec2f {
  return (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * size;
}

fn trace(receiver: vec2i, p: vec3f, n: vec3f, dir: vec3f) -> Hit {
  var hit: Hit;
  let origin = p + 0.005 * n;
  let a = projectionMatrix * vec4f(origin, 1);
  let d = projectionMatrix * vec4f(dir, 0);
  let lengthM = clippedLength(a, d);
  let b = a + lengthM * d;
  if (lengthM <= 0.01 || min(a.w, b.w) <= 0) { return hit; }
  let size = vec2f(textureDimensions(positions));
  let start = screen(a, size);
  let finish = screen(b, size);
  let span = max(abs(finish.x - start.x), abs(finish.y - start.y));
  if (span < 1) { return hit; }
  let count = min(strideCount, i32(ceil(span)));
  let invW = 1.0 / vec2f(a.w, b.w);
  let depth = -vec2f(origin.z, origin.z + lengthM * dir.z) * invW;
  let thickness = settings.x;
  var previous = 0.0;
  for (var i = 1; i <= count; i++) {
    hit.steps = i;
    var lo = previous;
    var hi = f32(i) / f32(count);
    previous = hi;
    // A clear interval may precede a thin silhouette. Bisect only when
    // the coarse sample is behind geometry, then enforce a finite slab.
    var candidate = false;
    var pixel = vec2i(0);
    var gap = 0.0;
    for (var j = 0; j <= refinements; j++) {
      let t = select((lo + hi) * 0.5, hi, j == 0);
      let xy = mix(start, finish, t);
      if (any(xy < vec2f(0)) || any(xy >= size)) { return hit; }
      let q = vec2i(xy);
      let sampleP = textureLoad(positions, q, 0).xyz;
      let rayDepth = mix(depth.x, depth.y, t) / mix(invW.x, invW.y, t);
      let delta = rayDepth + sampleP.z;
      if (valid(sampleP) && any(q != receiver) && delta >= 0 &&
          dot(sampleP - p, n) > 0.005) {
        candidate = true;
        hi = t;
        pixel = q;
        gap = delta;
      } else {
        if (j == 0) { break; }
        lo = t;
      }
    }
    if (!candidate || gap >= thickness || dot(dir, normalAt(pixel)) >= -0.001) { continue; }
    let halfPixel = pixel / 2;
    let mapped = min(halfPixel * 2 + 1, vec2i(size) - 1);
    let radiance = textureLoad(source, halfPixel, 0);
    let surface = textureLoad(positions, mapped, 0).xyz;
    if (radiance.a == 0 || !valid(surface) || dot(dir, normalAt(mapped)) >= -0.001 ||
        abs(surface.z - textureLoad(positions, pixel, 0).z) > thickness) { continue; }
    hit.color = radiance.rgb;
    hit.confidence = 1.0 - gap / thickness;
    hit.distance = lengthM * hi * invW.y / mix(invW.x, invW.y, hi);
    return hit;
  }
  return hit;
}

@fragment fn fs(input: VertexOut) -> @location(0) vec4f {
  let pixel = vec2i(input.position.xy);
  let packed = textureLoad(normals, pixel, 0);
  let p = textureLoad(positions, pixel, 0).xyz;
  let black = vec4f(0, 0, 0, 1);
  if (!valid(p) || (!isCoated(packed.w) && packed.w > -1)) { return black; }
  let fields = decodeCoat(vec3f(packed.zw, textureLoad(albedo, pixel, 0).a));
  if (fields.base.y > 0.2) { return black; }
  let n = unpackNormal(packed.xy);
  let incident = select(normalize(p), vec3f(0, 0, -1), projectionMatrix[3][3] == 1);
  if (dot(incident, n) >= 0) { return black; }
  let result = trace(pixel, p, n, reflect(incident, n));
  switch i32(settings.y) {
    case 1: { return vec4f(vec3f(result.confidence), 1); }
    case 2: { return vec4f(vec3f(result.distance / limit), 1); }
    case 3: { return vec4f(vec3f(f32(result.steps) / f32(strideCount)), 1); }
    default: { return vec4f(displayP3(result.color), 1); }
  }
}
`;
