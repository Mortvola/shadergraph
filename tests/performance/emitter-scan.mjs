/* global window, navigator, GPUBufferUsage, GPUMapMode */
import { physicalFalloff } from '../../src/Renderer/shaders/deferredCombine';
import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { octFold, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { check } from '../inspector/input.mjs';
import { emitter, modes } from './finite-emitter.mjs';

// White source, 4π lm, unit candela, before display scaling. Sweep the
// outgoing direction across a metal mirror at normal incidence at 1 m.
async function scan(device, mode) {
  const code = `
    ${blinnPhongFunction}
    ${octFold}
    ${pbrLighting}
    ${physicalFalloff}
    ${emitter(mode, true)}
    ${emitter(mode, false)}
    @group(0) @binding(0) var<storage, read_write> data: array<vec4f>;
    @compute @workgroup_size(1)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      let n = vec3f(0, 1, 0);
      let t = vec3f(1, 0, 0);
      let angle = radians((f32(id.x) - 80.0) * 0.25);
      let v = vec3f(sin(angle), cos(angle), 0);
      let color = vec3f(1);
      let d = array(0.01, 0.05, 0.1651, 0.5, 1.0, 2.0, 10.0)[min(id.x, 6u)];
      // Midpoints in cos(theta) sample equal solid angles across both hemispheres.
      let mu = (f32(id.x) + 0.5) / 160.0 * 2.0 - 1.0;
      let phi = f32(id.x) * 2.39996323;
      let radial = sqrt(max(0.0, 1.0 - mu * mu));
      let ray = vec3f(radial * cos(phi), mu, radial * sin(phi));
      if (id.x < 160u) {
        data[161u + id.x].x = emitterLit(ray, ray, ray * 100.0, color, n, t).diffuse.x * 10000.0;
      }
      let base = pbrSurface(color, 1, 0.12);
      let rough = pbrSurface(color, 1, 0.4);
      data[id.x] = vec4f(
        emitterLit(n, n, n*d, color, n, t).diffuse.x,
        emitterLit(n, n, n*d, color, vec3f(0, 0, 1), t).diffuse.x,
        emitterPbr(base, v, n, n, color, n, t).specular.x,
        emitterPbr(rough, v, n, n, color, n, t).specular.x);
    }`;
  const module = device.createShaderModule({ code });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const size = (161 + 160) * 16;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: data } }] }));
    pass.dispatchWorkgroups(161);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(read.getMappedRange());
    check(values.every(v => Number.isFinite(v) && v >= 0), 'Invalid ' + mode + ' sample');
    const column = (j, length = 161) => Array.from({ length }, (_, i) => +values[i * 4 + j].toPrecision(6));
    const flux = column(161 * 4, 160).reduce((sum, cd) => sum + cd, 0) * 4 * Math.PI / 160;
    return { flux, axial: column(0, 7), edge: column(1, 7), smooth: column(2), rough: column(3) };
  } finally {
    data.destroy();
    read.destroy();
  }
}

window.scanEmitters = async () => {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const results = {};
  try {
    device.pushErrorScope('validation');
    for (const mode of modes) results[mode] = await scan(device, mode);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return results;
  } finally {
    device.destroy();
  }
};
