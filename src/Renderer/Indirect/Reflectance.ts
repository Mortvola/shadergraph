import type Material from '../Materials/Material';
import type { Finish } from './Snapshot';
import type { Vec } from './TriangleTree';

// Reduce already resident base-color maps to a constant linear reflectance.
// Only explicitly identified color slots participate. Data maps, painted gain,
// AO and view-dependent effects are not independent diffuse sources.
export async function reflectance(device: GPUDevice, materials: Iterable<Material>,
  colorSlots: readonly string[] = ['baseColorMap']) {
  const result = new Map<Material, Finish>();
  const maps = new Map<GPUTexture, Finish[]>();
  for (const material of new Set(materials)) {
    const bindings = material.fragBindings;
    const defaults = bindings?.defaults;
    const slots = bindings?.stageBindings.properties.filter(p => p.value.dataType === 'texture2D');
    const slot = slots?.findIndex(p => colorSlots.includes(p.name)) ?? -1;
    const asset = slot >= 0 ? material.captureTextures[slot] : undefined;
    const texture = asset?.explicitTexture ?? asset?.texture;
    const base = defaults?.baseColor;
    const metallic = Number(defaults?.metallic ?? defaults?.Metallic ?? 0);
    const albedo: Vec = Array.isArray(base) ? [base[0],base[1],base[2]]
      : texture ? [1,1,1] : [0.6,0.6,0.6];
    const finish = { albedo, metallic };
    result.set(material, finish);
    if (texture) {
      if (!maps.has(texture)) maps.set(texture, []);
      maps.get(texture)!.push(finish);
    }
  }
  if (!maps.size) return { result, textureCount: 0 };
  const module = device.createShaderModule({ code: /* wgsl */`
    @group(0) @binding(0) var image: texture_2d<f32>;
    @group(0) @binding(1) var<storage,read_write> mean: vec4f;
    @compute @workgroup_size(1) fn main() {
      var sum = vec3f(0);
      for (var i = 0u; i < 256u; i++) {
        let uv = (vec2f(f32(i%16u), f32(i/16u))+0.5)/16.;
        let c = textureLoad(image, vec2i(uv*vec2f(textureDimensions(image))), 0).rgb;
        sum += select(c/12.92, pow((c+0.055)/1.055, vec3f(2.4)), c > vec3f(0.04045));
      }
      mean = vec4f(sum/256., 1.);
    }
  ` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  const stride = device.limits.minStorageBufferOffsetAlignment;
  const size = maps.size * stride;
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    let offset = 0;
    for (const texture of maps.keys()) {
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer, offset, size: 16 } },
      ] }));
      pass.dispatchWorkgroups(1);
      offset += stride;
    }
    pass.end();
    encoder.copyBufferToBuffer(buffer,0,read,0,size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange());
    offset = 0;
    for (const list of maps.values()) {
      for (const { albedo } of list) {
        for (let k = 0; k < 3; k++) albedo[k] *= data[offset+k];
      }
      offset += stride/4;
    }
  } finally {
    read.destroy();
    buffer.destroy();
  }
  return { result, textureCount: maps.size };
}
