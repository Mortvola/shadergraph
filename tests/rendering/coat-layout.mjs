/* global GPUShaderStage, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { outputFormat, positionFormat } from '../../src/Renderer/RenderSettings';
import { encodeCoat, decodeCoat } from '../../src/Renderer/shaders/functions/coat';
import { octFold, packSurface } from '../../src/Renderer/shaders/functions/pbr';

export async function verifyCoatLayout(device, check) {
  const formats = [outputFormat, positionFormat, outputFormat];
  check(formats.join() === 'rgba16float,rgba32float,rgba16float' &&
    device.limits.maxColorAttachmentBytesPerSample >= 32, 'Unexpected deferred formats');
  const side = 256;
  const module = device.createShaderModule({ code: `
    ${octFold}
    ${packSurface}
    ${encodeCoat}
    ${decodeCoat}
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
      let v = encodeCoat(base.x, base.y, base.z, floor(p.x) / 255.0, floor(p.y) / 255.0);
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
      let fields = decodeCoat(vec3f(n.zw, c.a));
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
