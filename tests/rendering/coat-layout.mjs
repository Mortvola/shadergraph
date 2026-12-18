/* global GPUShaderStage, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { outputFormat, positionFormat } from '../../src/Renderer/RenderSettings';
import { octFold, packSurface } from '../../src/Renderer/shaders/functions/pbr';

// R1.5.0 prototype. Exercise real attachment conversion before adopting this in the renderer.
// Each scalar occupies the ten fraction bits of a normal, finite half. Sign and
// exponent carry one digit of the two-byte coat payload, in radices 56, 56, 21.
const codec = /* wgsl */`
fn lane(value: f32, digit: u32, bias: u32) -> f32 {
  let fraction = u32(round(saturate(value) * 1023.0));
  let bits = ((digit & 1u) << 15u) | (((digit >> 1u) + bias) << 10u) | fraction;
  return unpack2x16float(bits).x;
}

fn encode(metal: f32, rough: f32, ao: f32, coat: f32, finish: f32) -> vec3f {
  let amount = u32(round(saturate(coat) * 255.0));
  if (amount == 0u) { return vec3f(saturate(metal), -1.0 - saturate(rough), saturate(ao)); }
  let payload = amount | (u32(round(saturate(finish) * 255.0)) << 8u);
  return vec3f(lane(metal, payload % 56u, 1u),
               lane(rough, payload / 3136u, 17u),
               lane(ao, (payload / 56u) % 56u, 1u));
}

fn digit(bits: u32, bias: u32) -> u32 {
  return (((bits >> 10u) & 31u) - bias) * 2u + (bits >> 15u);
}

struct Fields { base: vec3f, coat: vec2f }

fn decode(v: vec3f) -> Fields {
  if (abs(v.y) < 4.0) { return Fields(vec3f(v.x, -v.y - 1.0, v.z), vec2f(0)); }
  let zw = pack2x16float(v.xy);
  let z = zw & 65535u;
  let w = zw >> 16u;
  let a = pack2x16float(vec2f(v.z, 0));
  let payload = digit(z, 1u) + 56u * digit(a, 1u) + 3136u * digit(w, 17u);
  return Fields(vec3f(vec3u(z, w, a) & vec3u(1023u)) / 1023.0,
                vec2f(f32(payload & 255u), f32(payload >> 8u)) / 255.0);
}
`;

export async function verifyCoatLayout(device, check) {
  const formats = [outputFormat, positionFormat, outputFormat];
  check(formats.join() === 'rgba16float,rgba32float,rgba16float' &&
    device.limits.maxColorAttachmentBytesPerSample >= 32, 'Unexpected deferred formats');
  const side = 256;
  const module = device.createShaderModule({ code: `
    ${octFold}
    ${packSurface}
    ${codec}
    @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0, 1);
    }
    struct Output {
      @location(0) color: vec4f,
      @location(1) position: vec4f,
      @location(2) normal: vec4f,
    }
    @fragment fn fs(@builtin(position) p: vec4f) -> Output {
      let i = u32(p.x) + 256u * (u32(p.y) % 256u);
      let base = vec3f(f32(i), f32(65535u - i), f32((i * 73u) % 65536u)) / 65535.0;
      let v = encode(base.x, base.y, base.z, floor(p.x) / 255.0, floor(p.y) / 255.0);
      let n = packSurface(vec3f(1, 1, 2), (i & 1u) == 0u, base.x, base.y);
      // The lower half is an independent R1.4 reference with the same inputs.
      if (p.y >= 256.0) {
        return Output(vec4f(0.25, 0.5, 1, base.z), vec4f(p.xy, -1000, f32(i)), n);
      }
      return Output(vec4f(0.25, 0.5, 1, v.z), vec4f(p.xy, -1000, f32(i)),
                    vec4f(n.xy, v.xy));
    }

    @group(0) @binding(0) var colors: texture_2d<f32>;
    @group(0) @binding(1) var positions: texture_2d<f32>;
    @group(0) @binding(2) var normals: texture_2d<f32>;
    @group(0) @binding(3) var<storage, read_write> values: array<vec4f>;
    @compute @workgroup_size(8, 8) fn readSurface(@builtin(global_invocation_id) p: vec3u) {
      let i = p.x + 256u * p.y;
      let c = textureLoad(colors, p.xy, 0);
      let pos = textureLoad(positions, p.xy, 0);
      let n = textureLoad(normals, p.xy, 0);
      let fields = decode(vec3f(n.zw, c.a));
      let intact = all(c.rgb == vec3f(0.25, 0.5, 1)) &&
        all(pos == vec4f(vec2f(p.xy) + 0.5, -1000, f32(i % 65536u))) &&
        all(n.xy == select(vec2f(0.25), vec2f(-0.75), (i & 1u) != 0u));
      values[2u*i] = vec4f(fields.base, n.w);
      values[2u*i+1u] = vec4f(fields.coat, select(0.0, 1.0, intact), c.a);
    }
  ` });
  const render = await device.createRenderPipelineAsync({
    layout: 'auto', vertex: { module }, fragment: { module, targets: formats.map(format => ({ format })) },
  });
  // Position uses rgba32float. Avoid requiring filterable 32-bit textures.
  const layout = device.createBindGroupLayout({ entries: [
    ...formats.map((_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
      texture: { sampleType: 'unfilterable-float' } })),
    { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
  ] });
  const compute = await device.createComputePipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module },
  });
  const textures = formats.map(format => device.createTexture({ format, size: [side, side * 2],
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }));
  const size = side * side * 2 * 32;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const views = textures.map(t => t.createView());
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: views.map(view =>
      ({ view, loadOp: 'clear', clearValue: [0, 0, 0, 1], storeOp: 'store' })) });
    pass.setPipeline(render);
    pass.draw(3);
    pass.end();
    const decode = encoder.beginComputePass();
    decode.setPipeline(compute);
    decode.setBindGroup(0, device.createBindGroup({ layout, entries: [
      ...views.map((resource, binding) => ({ binding, resource })),
      { binding: 3, resource: { buffer: data } },
    ] }));
    decode.dispatchWorkgroups(side / 8, side / 4);
    decode.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(read.getMappedRange());
    let maxError = 0, referenceError = 0;
    for (let i = 0; i < side * side; i++) {
      const [m, r, ao, w, coat, finish, intact, alpha] = values.subarray(i * 8, i * 8 + 8);
      const amount = i & 255;
      check(intact === 1 && Number.isFinite(w) && Number.isFinite(alpha), 'Corrupt surface ' + i);
      check(Math.abs(coat - amount / 255) < 1e-6 &&
        Math.abs(finish - (amount ? (i >> 8) / 255 : 0)) < 1e-6, 'Coat round trip ' + i);
      check(amount ? Math.abs(w) >= 4 : w >= -2 && w <= -1, 'Ambiguous coat tag ' + i);
      const offset = (i + side * side) * 8;
      const reference = values.subarray(offset, offset + 8);
      const error = (metal, rough, occlusion) => Math.max(Math.abs(metal - i / 65535),
        Math.abs(rough - (1 - i / 65535)), Math.abs(occlusion - (i * 73 % 65536) / 65535));
      referenceError = Math.max(referenceError, error(reference[0], reference[1], reference[2]));
      if (amount) maxError = Math.max(maxError, error(m, r, ao));
      else check(reference.every((v, j) => v === values[i * 8 + j]), 'Disabled coat differs from R1.4 ' + i);
    }
    check(maxError < 0.0005, 'Coated scalar precision ' + maxError + ' reference ' + referenceError);
    check(referenceError < 0.001, 'Uncoated scalar precision ' + referenceError);
    return { samples: side * side, maxError, referenceError };
  } finally {
    read.destroy();
    data.destroy();
    for (const texture of textures) texture.destroy();
  }
}
