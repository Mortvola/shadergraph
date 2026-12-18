/* global GPUMapMode, GPUBufferUsage */
import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { octFold, packSurface, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { check } from '../inspector/input.mjs';

// Read floating-point values before SDR encoding can hide invalid or saturated BRDF results.
export async function checkPbr(device) {
  const module = device.createShaderModule({ code: `
    ${blinnPhongFunction}
    ${octFold}
    ${packSurface}
    ${pbrLighting}
    @group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
    @compute @workgroup_size(32)
    fn main(@builtin(local_invocation_index) i: u32) {
      let m = f32(i & 1u);
      let r = f32((i >> 1u) & 1u);
      let front = (i & 4u) == 0u;
      let packed = packSurface(vec3f(0,0,1), front, m, r);
      let n = unpackNormal(packed.xy);
      let s = pbrSurface(vec3f(0.75, 0.5, 0.25), packed.z, -packed.w - 1.0);
      let v = normalize(select(n, vec3f(1,0,0) + n * 1e-6, (i & 8u) != 0u));
      let l = select(n, -v, (i & 16u) != 0u);
      let result = directLight(s, v, n, l, vec3f(1), 1);
      results[2u*i] = vec4f(result.diffuse, n.z);
      results[2u*i+1u] = vec4f(result.specular, packed.w);
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const size = 32 * 8 * 4;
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
    check(values.every(Number.isFinite), 'Nonfinite PBR result');
    for (let i = 0; i < 32; i++) {
      const [dr, dg, db, nz, sr, sg, sb, tag] = values.subarray(i * 8);
      check(nz === (i & 4 ? -1 : 1) && tag === (i & 2 ? -2 : -1), 'PBR tag or facing');
      check(i & 17 ? dr + dg + db === 0 : dr > dg && dg > db, 'Metal or horizon diffuse leakage');
      check(i & 16 ? sr + sg + sb === 0 : sr > 0 && sg > 0 && sb > 0, 'Specular horizon');
    }
    check(values[4] > values[20] && values[12] > values[13], 'Smooth peak and conductor tint');
    check(Math.abs(values[16] - 0.75 * 0.96 / Math.PI) < 1e-5, 'Dielectric diffuse energy');
  } finally {
    data.destroy();
    read.destroy();
  }
}

export async function checkPbrScene(renderer, fixture, draw, ctx) {
  const target = fixture.nodes[0];
  const { transformRuntime, lightRuntime } = fixture.light;
  const sample = async () => {
    await draw(true);
    return ctx.getImageData(198, 463, 1, 1).data;
  };
  const hit = target.renderNode.modelHitTest([-1.86, 0.23, 6, 1], [0, 0, -1, 0]);
  check(hit?.node === target.renderNode, 'PBR mesh picking');
  renderer.setOutlineMesh(target.renderNode);
  await draw();
  check(renderer.outlinePass, 'PBR selection outline');
  renderer.setOutlineMesh(null);

  // Inject a known decal attachment without importing an image or changing the scene.
  const pass = renderer.decalPass;
  const render = pass.render;
  const before = await sample();
  try {
    pass.render = (view, depth, encoder) => {
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store',
        clearValue: [0, 1, 0, 1] }] }).end();
    };
    const green = await sample();
    check(green[1] > before[1] && green[0] < before[0], 'PBR decal mix');
  } finally {
    pass.render = render;
  }

  transformRuntime.setPosition(-1.86, 0.23, 3);
  transformRuntime.setRotation(0, 0, 0);
  lightRuntime.lightType = 'point';
  lightRuntime.constant = 1;
  lightRuntime.linear = 0;
  lightRuntime.quadratic = 0;
  const point = await sample();
  transformRuntime.setPosition(0, 0, 6);
  const smooth = await sample();
  const material = target.meshRuntime.material;
  const roughness = material.parameter('roughness');
  const metallic = material.parameter('metallic');
  roughness.value = 1;
  const rough = await sample();
  check(rough[0] < smooth[0], 'PBR roughness override');
  metallic.value = 1;
  check((await sample())[0] !== rough[0], 'PBR metallic override');
  metallic.value = 0;
  roughness.value = 0.16;
  transformRuntime.setPosition(-1.86, 0.23, 3);
  lightRuntime.quadratic = 3;
  check((await sample())[0] < point[0], 'PBR point attenuation');
  lightRuntime.lightType = 'spot';
  lightRuntime.spotRange = 6;
  check((await sample())[0] > 0, 'PBR spot center');
  lightRuntime.spotRange = 1;
  check((await sample())[0] === 0, 'PBR spot range');
  lightRuntime.spotRange = 6;
  transformRuntime.setRotation(0, Math.PI, 0);
  check((await sample())[0] === 0, 'PBR spot cone');
}
