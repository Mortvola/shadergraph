/* global GPUBufferUsage, GPUMapMode */
import Light from '../../src/Renderer/Drawables/Light';
import LightProps from '../../src/Renderer/Properties/LightProps';
import LightBuffer from '../../src/Renderer/LightBuffer';
import { lights } from '../../src/Renderer/shaders/lights';
import { lightLoops, physicalFalloff } from '../../src/Renderer/shaders/deferredCombine';
import { blinnPhongFunction } from '../../src/Renderer/shaders/functions/blinnPhongFunction';
import { octFold, pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { check } from '../inspector/input.mjs';

// Exercise the production loops and storage layout before display conversion.
// Each invocation receives an independent packed scene. Shadow visibility is fixed.
export async function verifyPhysicalLights(device) {
  const point = { lightType: 'point', luminousFlux: 4 * Math.PI };
  const spot = { lightType: 'spot', spotInnerAngle: 60, spotOuterAngle: 60,
    luminousFlux: 2 * Math.PI * (1 - Math.cos(Math.PI / 6)) };
  const sun = { lightType: 'directional', illuminance: 50 };
  const cases = [
    [point, 1, 1], [point, 2, 0.25], [point, 4, 0.0625], [point, 0, 0],
    [point, 0.01, 400], [{ ...point, sourceRadius: 0 }, 0.001, 10000],
    [{ ...point, luminousFlux: 0 }, 1, 0], [point, 1, 0.25, 'shadow'], [point, 1, 0, 'grazing'],
    [spot, 1, 1], [spot, 9, 1 / 81], [spot, 9.5, 0.5 / 9.5 ** 2], [spot, 10, 0],
    [spot, 1, 0, 'outside'], [spot, 1, 0.25, 'shadow'],
    [{ ...spot, spotInnerAngle: 0, luminousFlux: spot.luminousFlux / 2 }, 1, 0.5, 'soft'],
    [{ ...spot, spotOuterAngle: 1, luminousFlux: 1e8, sourceRadius: 0 }, 0.001,
      1e12 / (2 * Math.PI * (1 - Math.cos(Math.PI / 360)))],
    [sun, 1, 50], [sun, 100, 50], [sun, 5, 12.5, 'shadow'],
  ];
  const buffer = new LightBuffer();
  const stride = buffer.structure.arrayBuffer.byteLength;
  check(stride === 2224, 'Light buffer layout changed');
  const bytes = new Uint8Array(stride * cases.length);
  cases.forEach(([props, , , test], i) => {
    const owner = new LightProps({ ...props, lightingMode: 'Physical' });
    const light = new Light(owner.runtime);
    const { color, radiusSquared, innerCosine, outerCosine } = light.lighting;
    const slot = test === 'shadow' ? 0 : -1;
    const z = test === 'outside' ? 0 : test === 'soft' ? (innerCosine + outerCosine) / 2 : 1;
    const direction = [Math.sqrt(1 - z * z), 0, z, 0];
    buffer.structure.set({
      numDirectional: Number(props.lightType === 'directional'), shadowDirectionalIndex: slot,
      directional: [{ color, direction }],
      numPointLights: Number(props.lightType === 'point'),
      pointLights: [{ color, radiusSquared, shadowSlot: slot, shadowDistance: 0.5 }],
      numSpotLights: Number(props.lightType === 'spot'), shadowSpotIndex: slot,
      spotLights: [{ color, radiusSquared, innerCosine, outerCosine, range: 10, directionToLight: direction }],
    });
    const words = new Float32Array(buffer.structure.arrayBuffer);
    check(words[53] === Math.fround(radiusSquared) && words[315] === words[53], 'Radius offsets');
    bytes.set(new Uint8Array(words.buffer), i * stride);
    owner.replace('lightingMode', 'Legacy');
    const legacy = light.lighting.radiusSquared;
    buffer.structure.set({ pointLights: [{ radiusSquared: legacy }], spotLights: [{ radiusSquared: legacy }] });
    check(words[53] === 0 && words[315] === 0, 'Reused slot retained physical mode');
  });
  const module = device.createShaderModule({ code: `
    ${lights}
    ${blinnPhongFunction}
    ${octFold}
    ${pbrLighting}
    ${physicalFalloff}
    @group(0) @binding(0) var<storage, read> scenes: array<Lights>;
    @group(0) @binding(1) var<storage, read_write> output: array<vec2f>;
    fn directionalVisibility(p: vec3f) -> f32 { return 0.25; }
    fn pointVisibility(p: vec3f, n: vec3f, d: f32, slot: i32, far: f32) -> f32 { return 0.25; }
    fn spotVisibility(p: vec3f) -> f32 { return 0.25; }
    @compute @workgroup_size(1)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      let lights = scenes[id.x];
      let distance = array<f32, ${cases.length}>(${cases.map(c => c[1] + 'f')})[id.x];
      let position = vec3f(0, 0, -distance);
      let normal = select(vec3f(0,0,1), vec3f(1,0,0), id.x == ${cases.findIndex(c => c[3] === 'grazing')}u);
      let viewDir = normal;
      let surface = pbrSurface(vec3f(0.18), 0, 1);
      {
        ${lightLoops(true)}
        output[id.x].x = lighting.diffuse.r * 100.0 * 3.14159265 / (0.18 * 0.96);
      }
      {
        ${lightLoops(false)}
        output[id.x].y = lighting.diffuse.r * 100.0;
      }
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const size = 8 * cases.length;
  const input = device.createBuffer({ size: bytes.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    device.queue.writeBuffer(input, 0, bytes);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [input, data].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    pass.dispatchWorkgroups(cases.length);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    new Float32Array(read.getMappedRange()).forEach((value, i) => {
      const expected = cases[i >> 1][2];
      check(Math.abs(value - expected) <= Math.max(1e-4, expected * 0.001),
        'Light sample ' + i + ' expected ' + expected + ' lx, got ' + value);
    });
  } finally {
    input.destroy();
    data.destroy();
    read.destroy();
  }
}
