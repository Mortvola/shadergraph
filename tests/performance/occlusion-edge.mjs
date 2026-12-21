/* global window, navigator, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { functions } from './occlusion-shader.mjs';
import { check } from '../inspector/input.mjs';

// Known perspective position buffer. A receiver at one metre spans 256 px/m.
// Read the 64 receiver pixels immediately to the left of a vertical step.
const width = 256;
function positions(lift, columns) {
  const values = new Float32Array(width * width * 4);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const d = x >= 128 && x < 128 + columns ? 1 - lift : 1;
    const i = 4 * (y * width + x);
    values[i] = (x - 127.5) * d / width;
    values[i + 1] = (127.5 - y) * d / width;
    values[i + 2] = -d;
  }
  return values;
}

async function scan(device, mode) {
  const code = `
    const projectionMatrix = mat4x4f(vec4f(2,0,0,0), vec4f(0,2,0,0),
      vec4f(0,0,-1.01,-1), vec4f(0,0,-0.1,0));
    @group(0) @binding(0) var positionTexture: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read_write> result: array<f32>;
    ${functions(mode)}
    @compute @workgroup_size(64)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      let p = samplePosition(vec2i(127 - i32(id.x), 128));
      let n = vec3f(0,0,1);
      result[id.x] = ${mode === 'contact'
        ? 'contactVisibility(p, n, normalize(vec3f(1, 0, 0.1)), 1)' : 'visibilityAO(p, n)'};
    }`;
  const module = device.createShaderModule({ code });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const size = 64 * 4;
  const map = device.createTexture({ size: [width, width], format: 'rgba32float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: map.createView() }, { binding: 1, resource: { buffer: data } },
  ] });
  const rows = {};
  try {
    for (const [label, lift, columns] of [['flat', 0, 128], ['step', 0.02, 128], ['thin', 0.02, 2],
      ['remote', 0.5, 128], ['missing', 1, 128]]) {
      device.queue.writeTexture({ texture: map }, positions(lift, columns),
        { bytesPerRow: width * 16 }, [width, width]);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(data, 0, read, 0, size);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const values = new Float32Array(read.getMappedRange());
      check(values.every(v => v >= 0 && v <= 1), 'Invalid visibility');
      rows[label] = Array.from(values, v => +v.toFixed(5));
      read.unmap();
    }
    return rows;
  } finally {
    map.destroy();
    data.destroy();
    read.destroy();
  }
}

window.occlusionEdge = async () => {
  const device = await (await navigator.gpu.requestAdapter()).requestDevice();
  try {
    device.pushErrorScope('validation');
    const result = {};
    for (const mode of ['ssao', 'gtao', 'dense', 'contact']) result[mode] = await scan(device, mode);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return result;
  } finally {
    device.destroy();
  }
};
