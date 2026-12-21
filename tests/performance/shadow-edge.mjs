/* global window, navigator, GPUBufferUsage, GPUMapMode, GPUTextureUsage */
import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { pointShadowNear, pointShadowResolution } from '../../src/Renderer/PointShadowSettings';
import { check } from '../inspector/input.mjs';
import { softShader } from './soft-shadow.mjs';

// Use the same visibility functions on depth32float maps with known depths.
// Receiver at z=2, 90° local projections and a four-metre orthographic cascade.
function scanShader(mode) {
  const control = mode === 'control';
  const code = control ? deferredCombineShader(true) : softShader(mode);
  const start = code.indexOf('fn spotVisibility(');
  const end = code.indexOf('fn shadowCascadeAtDepth(');
  check(start > 0 && end > start, 'Visibility functions changed');
  const helpers = control ? '' : code.slice(code.indexOf('const taps ='));
  return `
    const inverseViewMatrix = mat4x4f(vec4f(1,0,0,0), vec4f(0,1,0,0), vec4f(0,0,1,0), vec4f(0,0,0,1));
    const spotShadowMatrix = mat4x4f(vec4f(1,0,0,0), vec4f(0,1,0,0),
      vec4f(0,0,10.0/9.95,1), vec4f(0,0,-0.5/9.95,0));
    const ortho = mat4x4f(vec4f(0.5,0,0,0), vec4f(0,0.5,0,0), vec4f(0,0,0.25,0), vec4f(0,0,0,1));
    struct Matrices { matrices: array<mat4x4f, 1> }
    const shadows = Matrices(array(ortho));
    @group(0) @binding(0) var pointShadowDepth0: texture_depth_cube;
    @group(0) @binding(1) var spotShadowDepth: texture_depth_2d;
    @group(0) @binding(2) var shadowDepth: texture_depth_2d_array;
    @group(0) @binding(3) var shadowSampler: sampler_comparison;
    @group(0) @binding(4) var<storage, read_write> result: array<vec4f>;
    @group(0) @binding(5) var textureSampler: sampler;
    ${code.slice(start, end)}
    ${helpers}
    @compute @workgroup_size(1)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      let p = vec3f((f32(id.x) - 64.0) * 0.001, 0, 2);
      let n = vec3f(0,0,-1);
      result[id.x] = vec4f(
        pointVisibility(p, n, length(p), 0, 10),
        spotVisibility(p${control ? '' : ', n, p, 10'}),
        sampleCascade(vec4f(p, 1), 0u${control ? '' : ', n'}), 0);
    }`.replaceAll(/pointShadowDepth[1-3]/g, 'pointShadowDepth0');
}

async function scan(device) {
  const map = (size, depthOrArrayLayers = 1) => device.createTexture({
    size: { width: size, height: size, depthOrArrayLayers }, format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const cube = map(pointShadowResolution, 6), spot = map(1024), cascade = map(1024);
  const fill = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: device.createShaderModule({ code: `
      @vertex fn main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        return vec4f(array(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3))[i], 0, 1);
      }` }) },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'always' },
  });
  const sampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  const size = 129 * 16;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const resources = [cube.createView({ dimension: 'cube' }), spot.createView(),
    cascade.createView({ dimension: '2d-array' }), sampler, { buffer: data }, device.createSampler()];
  const results = {};
  for (const mode of ['control', 'fixed', 'small', 'contact']) {
    const module = device.createShaderModule({ code: scanShader(mode) });
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto', compute: { module, entryPoint: 'main' },
    });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: resources.slice(0, mode === 'contact' || mode === 'small' ? 6 : 5)
        .map((resource, binding) => ({ binding, resource })) });
    results[mode] = [];
    const cases = [0, 0.01, 0.1, 1, 1.5].map(gap => ({ gap, kind: 'edge' }));
    for (const gap of [0.0001, 0.0005, 0.001]) cases.push({ gap, kind: 'bias' });
    for (const gap of [0.01, 1]) cases.push({ gap, kind: 'strip' });
    for (const { gap, kind } of cases) {
      const encoder = device.createCommandEncoder();
      // Clear to receiver depth. Cover the left half or a centered two-texel
      // strip. Preproject the depths to isolate comparison bias from raster bias.
      function edge(texture, project, layer = 0) {
        const view = texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 });
        const pass = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: {
          view, depthLoadOp: 'clear', depthClearValue: project(2), depthStoreOp: 'store',
        } });
        const z = project(2 - gap);
        pass.setPipeline(fill);
        pass.setViewport(0, 0, texture.width, texture.height, z, z);
        if (kind === 'strip') pass.setScissorRect(texture.width / 2 - 1, 0, 2, texture.height);
        else pass.setScissorRect(0, 0, texture.width / 2, texture.height);
        pass.draw(3);
        pass.end();
      }
      edge(cube, d => (1 - pointShadowNear / d) / (1 - pointShadowNear / 10), 4);
      edge(spot, d => (1 - 0.05 / d) / (1 - 0.05 / 10));
      edge(cascade, d => d / 4);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(129);
      pass.end();
      encoder.copyBufferToBuffer(data, 0, read, 0, size);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const values = new Float32Array(read.getMappedRange());
      const row = { gap, kind };
      for (const [j, type] of ['point', 'spot', 'directional'].entries()) {
        const samples = Array.from({ length: 129 }, (_, i) => +values[i * 4 + j].toFixed(5));
        check(samples.every(v => v >= 0 && v <= 1), 'Invalid visibility');
        check(samples[128] === 1, 'Unexpected shadow on unoccluded surface');
        if (kind === 'edge') {
          check(gap ? samples[0] === 0 : samples.every(v => v === 1), 'Unexpected edge at ' + [mode, type, gap]);
          row[type] = samples;
        } else {
          row[type] = kind === 'strip' ? samples[64] : samples[0];
        }
      }
      results[mode].push(row);
      read.unmap();
    }
  }
  return results;
}

window.shadowEdge = async () => {
  const device = await (await navigator.gpu.requestAdapter()).requestDevice();
  try {
    device.pushErrorScope('validation');
    const result = await scan(device);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return result;
  } finally {
    device.destroy();
  }
};
