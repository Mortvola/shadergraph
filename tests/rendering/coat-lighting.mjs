/* global GPUBufferUsage, GPUMapMode */
import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { octFold, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { check } from '../inspector/input.mjs';
import { alpha, coatEnergy, fresnel, masking, transmission } from './coat-energy.mjs';

// Signed polar angles in the XZ plane. Use double precision and the angle
// bisector instead of reproducing the shader's vector normalization.
function reference([view, light, metallic, rough, amount, finish, weight]) {
  const v = Math.cos(view), l = Math.cos(light);
  if (v <= 0 || l <= 0) return [0, 0, 0, 0, 0, 0];
  const vh = Math.cos((view - light) / 2);
  const h = (view + light) / 2;
  function specular(r, f0) {
    const a = alpha(r);
    const d = a ** 2 / (Math.PI * (Math.sin(h) ** 2 + (a * Math.cos(h)) ** 2) ** 2);
    return fresnel(vh, f0) * d * masking(v, l, a) / (4 * v * l);
  }
  const base = 1 - amount + amount * transmission(v, l);
  const diffuse = [], spec = [];
  for (const [i, color] of [0.75, 0.5, 0.25].entries()) {
    const f0 = 0.04 * (1 - metallic) + metallic * color;
    const incident = [1, 0.5, 0.125][i] * weight * l;
    diffuse.push(incident * base * color * (1 - metallic) * (1 - fresnel(vh, f0)) / Math.PI);
    spec.push(incident * (base * specular(rough, f0) + amount * specular(finish, 0.04)));
  }
  return [...diffuse, ...spec];
}

export async function checkCoatLighting(device) {
  const cases = [];
  for (const [v, l] of [[0, 0], [0.45, -0.45], [0.6, 0.3], [1.56, -1.56], [1.56, 0], [0, 1.56], [0, Math.PI]]) {
    for (const m of [0, 0.5, 1]) for (const r of [0, 0.42, 1]) {
      for (const amount of [0, 0.37, 1]) for (const finish of [0, 0.25, 1]) {
        cases.push([v, l, m, r, amount, finish, 0.65]);
      }
    }
  }
  cases.push([0, 0, 0, 0, 1, 0, 0]);
  // Sweep every stored coverage value over a rough base with a polished finish.
  for (let i = 0; i <= 255; i++) cases.push([0, 0, 0, 1, i / 255, 0.2, 0.01]);
  const input = new Float32Array(cases.flatMap(([v, l, ...rest]) =>
    [Math.sin(v), Math.cos(v), Math.sin(l), Math.cos(l), ...rest, 0, 0, 0]));
  const module = device.createShaderModule({ code: `
    ${blinnPhongFunction}
    ${octFold}
    ${pbrLighting}
    @group(0) @binding(0) var<storage, read_write> data: array<vec4f>;
    @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
      let i = id.x * 3u;
      if (i >= arrayLength(&data)) { return; }
      let a = data[i];
      let p = data[i+1u];
      let surface = withCoat(pbrSurface(vec3f(0.75,0.5,0.25), p.x, p.y), p.zw);
      let result = directLight(surface, vec3f(a.x,0,a.y), vec3f(0,0,1), vec3f(a.z,0,a.w),
                               vec3f(1,0.5,0.125), data[i+2u].x);
      data[i] = vec4f(result.diffuse, 0);
      data[i+1u] = vec4f(result.specular, 0);
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
    compute: { module, constants: { enableCoat: true } } });
  const size = input.byteLength;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC |
    GPUBufferUsage.COPY_DST });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    device.queue.writeBuffer(data, 0, input);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: data } }] }));
    pass.dispatchWorkgroups(Math.ceil(cases.length / 64));
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(read.getMappedRange());
    cases.forEach((args, i) => reference(args).forEach((expected, j) => {
      const actual = values[12 * i + j + (j >= 3 ? 1 : 0)];
      check(Math.abs(actual - expected) <= 1e-6 + expected * 0.001,
        'Coat ' + args + ' channel ' + j + ' expected ' + expected + ', got ' + actual);
    }));
  } finally {
    data.destroy();
    read.destroy();
  }
  const rows = coatEnergy();
  for (const { metallic, plain, coated, coatedGray } of rows) {
    // White dielectric base can already reflect more than unity at grazing angles.
    check(coated > 0 && coated <= Math.max(1, plain) + 0.001, 'Coat introduced excess energy');
    check((metallic ? coated : coatedGray) <= 1.001, 'Coat energy regression');
  }
  return { cases: cases.length, energy: rows };
}
