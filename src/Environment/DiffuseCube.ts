import type { EnvironmentBuild } from './EnvironmentMemory';

export const cubeDirection = /* wgsl */`
// WebGPU cube layer order. Face coordinates increase right and down.
fn direction(face: u32, p: vec2f) -> vec3f {
  switch face {
    case 0u: { return vec3f( 1, -p.y, -p.x); }
    case 1u: { return vec3f(-1, -p.y,  p.x); }
    case 2u: { return vec3f( p.x,  1,  p.y); }
    case 3u: { return vec3f( p.x, -1, -p.y); }
    case 4u: { return vec3f( p.x, -p.y,  1); }
    default: { return vec3f(-p.x, -p.y, -1); }
  }
}
`;

export const diffuseSize = 32;
const code = /* wgsl */`
${cubeDirection}
struct Bin {
  flux: vec4f,
  axis: vec4f,
}

@group(0) @binding(0) var<storage, read_write> bins: array<Bin>;
@group(0) @binding(1) var source: texture_2d_array<f32>;
@group(0) @binding(2) var result: texture_storage_2d_array<rgba16float, write>;

fn area(p: vec2f) -> f32 {
  return atan2(p.x * p.y, sqrt(1.0 + dot(p, p)));
}

// Each radiance texel belongs to exactly one bin, even on odd-sized faces.
@compute @workgroup_size(8, 8)
fn reduce(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(source, 0).x;
  let count = min(size, ${diffuseSize}u);
  if (any(id.xy >= vec2u(count))) { return; }
  let lo = id.xy * size / count;
  let hi = (id.xy + 1u) * size / count;
  let step = 2.0 / f32(size);
  var flux = vec4f(0);
  var axis = vec3f(0);
  for (var y = lo.y; y < hi.y; y++) {
    for (var x = lo.x; x < hi.x; x++) {
      let p = (vec2f(f32(x), f32(y)) + 0.5) * step - 1.0;
      let d = direction(id.z, p);
      let inv = inverseSqrt(dot(d, d));
      // The common step² cancels on normalization. Exact corner differences
      // improve small cubes but lose precision at high resolutions.
      var omega = inv * inv * inv;
      if (size < 32u) {
        let a = p - 0.5 * step;
        let b = p + 0.5 * step;
        omega = area(b) - area(vec2f(a.x, b.y)) - area(vec2f(b.x, a.y)) + area(a);
      }
      flux += vec4f(textureLoad(source, vec2u(x, y), id.z, 0).rgb, 1) * omega;
      axis += d * (inv * omega);
    }
  }
  bins[(id.z * count + id.y) * count + id.x] = Bin(flux, vec4f(normalize(axis), 0));
}

@compute @workgroup_size(8, 8)
fn convolve(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec2f(id.xy) + 0.5) * (2.0 / ${diffuseSize}.0) - 1.0;
  let n = direction(id.z, p);
  var sum = vec4f(0);
  let length = arrayLength(&bins);
  for (var i = 0u; i < length; i++) {
    let bin = bins[i];
    sum += bin.flux * max(dot(n, bin.axis.xyz), 0.0);
  }
  // Divide by the integrated cosine weight (π), including the same discrete
  // sampling error as the numerator so a constant panorama stays constant.
  textureStore(result, id.xy, id.z, vec4f(clamp(sum.rgb / sum.a, vec3f(0), vec3f(65504)), 1));
}
`;

const pipelines = new WeakMap<GPUDevice, Promise<GPUComputePipeline[]>>();

export function diffusePipelines(device: GPUDevice) {
  let pending = pipelines.get(device);
  if (!pending) {
    const module = device.createShaderModule({ label: 'Diffuse environment', code });
    pending = Promise.all(['reduce', 'convolve'].map(entryPoint => device.createComputePipelineAsync({
      label: 'Diffuse environment ' + entryPoint, layout: 'auto', compute: { module, entryPoint },
    })));
    pipelines.set(device, pending);
    void pending.catch(() => pipelines.delete(device));
  }
  return pending;
}

export function diffuseScratchBytes(width: number) {
  return Math.min(width, diffuseSize) ** 2 * 6 * 32;
}

export function createDiffuse(build: EnvironmentBuild, cube: GPUTexture, [reduce, convolve]: GPUComputePipeline[]) {
  const { device } = build;
  const count = Math.min(cube.width, diffuseSize);
  const size = diffuseScratchBytes(cube.width);
  const buffer = build.allocate(size, 'temporary', () => device.createBuffer({
    label: 'Environment diffuse bins', size, usage: GPUBufferUsage.STORAGE,
  }));
  const texture = build.allocate(diffuseSize ** 2 * 6 * 8, 'resident', () => device.createTexture({
    label: 'Environment diffuse', size: [diffuseSize, diffuseSize, 6], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
  }));

  function dispatch(encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, binding: number,
    faces: GPUTexture, width: number) {
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer } },
        { binding, resource: faces.createView({ dimension: '2d-array', mipLevelCount: 1 }) },
      ],
    });
    const pass = encoder.beginComputePass({ label: pipeline.label });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(width / 8), 6);
    pass.end();
  }

  return {
    view: texture.createView({ dimension: 'cube' }),
    encode(encoder: GPUCommandEncoder) {
      dispatch(encoder, reduce, 1, cube, count);
      dispatch(encoder, convolve, 2, texture, diffuseSize);
    },
  };
}
