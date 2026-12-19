/* global GPUBufferUsage, GPUMapMode */
import { gpu } from '../../src/Renderer/Gpu';

// Read through a cube view with independent world directions rather than
// duplicating the converter's face coordinate math in the test.
export async function sampleCube(view, directions, lod = 0) {
  const device = gpu.device;
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { entryPoint: 'main', module: device.createShaderModule({ code: `
      @group(0) @binding(0) var cube: texture_cube<f32>;
      @group(0) @binding(1) var linearSampler: sampler;
      @group(0) @binding(2) var<storage, read_write> data: array<vec4f>;
      @compute @workgroup_size(1)
      fn main(@builtin(global_invocation_id) id: vec3u) {
        data[id.x] = textureSampleLevel(cube, linearSampler, data[id.x].xyz, data[id.x].w);
      }` }) },
  });
  const size = directions.length * 16;
  const data = device.createBuffer({
    size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const output = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const inputs = directions.flatMap((v, i) => [...v, Array.isArray(lod) ? lod[i] : lod]);
    device.queue.writeBuffer(data, 0, new Float32Array(inputs));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: device.createSampler({
          minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear',
        }) },
        { binding: 2, resource: { buffer: data } },
      ],
    }));
    pass.dispatchWorkgroups(directions.length);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, output, 0, size);
    device.queue.submit([encoder.finish()]);
    await output.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(output.getMappedRange());
    return directions.map((_, i) => [...values.slice(i * 4, i * 4 + 4)]);
  } finally {
    data.destroy();
    output.destroy();
  }
}
