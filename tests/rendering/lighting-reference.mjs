/* global GPUMapMode, GPUBufferUsage */
import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { octFold, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { check } from '../inspector/input.mjs';

// Independent of exposure and display encoding. Light a front-facing neutral
// card with a white isotropic point and read the response in linear float32.
export async function lightingReference(device) {
  const module = device.createShaderModule({ code: `
    ${blinnPhongFunction}
    ${octFold}
    ${pbrLighting}
    @group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
    @compute @workgroup_size(4)
    fn main(@builtin(local_invocation_index) i: u32) {
      let d = exp2(f32(i));
      let flux = 400.0 * 3.14159265;
      let lux = flux / (4.0 * 3.14159265 * d * d);
      let n = vec3f(0, 0, 1);
      let card = pbrSurface(vec3f(0.18), 0, 1);
      let lit = directLight(card, n, n, n, vec3f(lux / 100.0), 1);
      results[i] = vec4f(lux, lit.diffuse.r, lit.specular.r, lit.diffuse.b);
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const size = 64;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: data } }] }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(read.getMappedRange());
    return [1, 2, 4, 8].map((distance, i) => {
      const [lux, diffuse, specular, blue] = values.subarray(4 * i);
      const scale = 1 / distance ** 2;
      check(Math.abs(lux - 100 * scale) < 0.0001 && diffuse === blue &&
        Math.abs(diffuse - scale * 0.18 * 0.96 / Math.PI) < 1e-6 &&
        Math.abs(specular - scale * 0.01 / Math.PI) < 1e-6, 'Neutral card mismatch at ' + distance);
      return { distance, lux, diffuse, specular };
    });
  } finally {
    read.destroy();
    data.destroy();
  }
}
