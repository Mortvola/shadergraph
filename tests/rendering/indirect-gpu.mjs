/* global GPUBufferUsage, GPUMapMode */
import { fieldShader } from '../../src/Renderer/Indirect/ReceiverShader';
import { sampleField } from '../../src/Renderer/Indirect/Probes';
import { check } from '../inspector/input.mjs';

export async function compareField(device, scene, { field, visibility }, points) {
  const params = new Float32Array(12);
  params.set(field.min);
  params.set(field.max,4);
  new Uint32Array(params.buffer).set([...field.size,field.count],8);
  const buffers = [];
  const make = (size,usage) => {
    const buffer = device.createBuffer({ size,usage });
    buffers.push(buffer);
    return buffer;
  };
  const module = device.createShaderModule({ code: fieldShader(0) + `
    @group(0) @binding(3) var<storage,read> inputs: array<vec4f>;
    @group(0) @binding(4) var<storage,read_write> output: array<vec4f>;
    @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3u) {
      output[id.x] = sampleField(inputs[id.x*2u].xyz,inputs[id.x*2u+1u].xyz);
    }
  ` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  try {
    const data = new Float32Array(points.flatMap(([p,n]) => [...p,0,...n,0]));
    const entries = [params,field.data,visibility,data].map((values,binding) => {
      const usage = binding ? GPUBufferUsage.STORAGE : GPUBufferUsage.UNIFORM;
      const buffer = make(values.byteLength,usage|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(buffer,0,values);
      return { binding, resource: { buffer } };
    });
    const size = points.length*16;
    const buffer = make(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
    const read = make(size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    entries.push({ binding: 4, resource: { buffer } });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(points.length);
    pass.end();
    encoder.copyBufferToBuffer(buffer,0,read,0,size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(read.getMappedRange());
    let error = 0, total = 0, mismatches = 0;
    for (const [i,[p,n]] of points.entries()) {
      const reference = sampleField(scene,field,p,n);
      if (!!reference !== !!actual[4*i+3]) mismatches++;
      for (let k = 0; k < 3; k++) {
        const value = reference?.[k] ?? 0;
        total += value;
        error += Math.abs(actual[4*i+k]-value);
      }
    }
    check(Number.isFinite(error), 'Nonfinite probe lookup');
    return { samples: points.length, mismatches, error, relative: error/Math.max(total,1e-10) };
  } finally {
    for (const buffer of buffers) buffer.destroy();
  }
}
