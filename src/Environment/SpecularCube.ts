import { cubeDirection } from './DiffuseCube';

// Each mip reads the original radiance. With N = V the reflected samples
// depend only on roughness in tangent space, so share them across an 8x8 tile.
const code = /* wgsl */`
${cubeDirection}
@group(0) @binding(0) var source: texture_cube<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var result: texture_storage_2d_array<rgba16float, write>;
var<workgroup> rays: array<vec3f, 64>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size = textureDimensions(result);
  // Each mip halves the width with integer truncation, even for odd faces.
  let last = firstLeadingBit(textureDimensions(source, 0).x);
  let level = last - firstLeadingBit(size.x);
  let r = f32(level) / f32(last);
  let a = max(r * r, 0.0025);
  // Spend more samples on the small, broad lobes. Each count is a whole
  // number of tiles so every invocation reaches both barriers.
  let count = select(select(64u, 128u, r > 1.0 / 3.0), 512u, r > 0.5);
  let p = (vec2f(id.xy) + 0.5) * 2.0 / vec2f(size) - 1.0;
  let n = normalize(direction(id.z, p));
  let up = select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.999);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  var sum = vec4f(0);
  for (var start = 0u; start < count; start += 64u) {
    // Hammersley points, with the GGX radial CDF sampled at interval centers.
    let i = start + lane;
    let phi = 6.28318530718 * f32(reverseBits(i)) * 2.32830643654e-10;
    let u = (f32(i) + 0.5) / f32(count);
    let h2 = (1.0 - u) / (1.0 - u + a * a * u);
    let z = 2.0 * h2 - 1.0;
    rays[lane] = vec3f(vec2f(cos(phi), sin(phi)) * sqrt(max(0.0, 1.0 - z*z)), z);
    workgroupBarrier();
    if (all(id.xy < size)) {
      for (var j = 0u; j < 64u; j++) {
        let ray = rays[j];
        if (ray.z <= 0.0) { break; }
        let d = t * ray.x + b * ray.y + n * ray.z;
        sum += vec4f(textureSampleLevel(source, linearSampler, d, 0.0).rgb, 1) * ray.z;
      }
    }
    workgroupBarrier();
  }
  if (all(id.xy < size)) {
    textureStore(result, id.xy, id.z, vec4f(clamp(sum.rgb / sum.a, vec3f(0), vec3f(65504)), 1));
  }
}
`;

const pipelines = new WeakMap<GPUDevice, Promise<GPUComputePipeline>>();

export function specularPipeline(device: GPUDevice) {
  let pending = pipelines.get(device);
  if (!pending) {
    const label = 'Specular environment';
    pending = device.createComputePipelineAsync({
      label, layout: 'auto',
      compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' },
    });
    pipelines.set(device, pending);
    void pending.catch(() => pipelines.delete(device));
  }
  return pending;
}

export function encodeSpecular(device: GPUDevice, encoder: GPUCommandEncoder, pipeline: GPUComputePipeline,
  cube: GPUTexture, source: GPUTextureView, sampler: GPUSampler) {
  const pass = encoder.beginComputePass({ label: pipeline.label });
  pass.setPipeline(pipeline);
  for (let level = 1; level < cube.mipLevelCount; level++) {
    const output = cube.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 });
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: source },
        { binding: 1, resource: sampler },
        { binding: 2, resource: output },
      ],
    }));
    const groups = Math.ceil((cube.width >> level) / 8);
    pass.dispatchWorkgroups(groups, groups, 6);
  }
  pass.end();
}
