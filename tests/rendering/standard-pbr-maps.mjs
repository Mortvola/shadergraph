/* global document, GPUMapMode, GPUBufferUsage, GPUShaderStage */
import Renderer from '../../src/Renderer/Renderer';
import Material from '../../src/Renderer/Materials/Material';
import ShaderGraph from '../../src/Renderer/ShaderBuilder/ShaderGraph';
import { standardPbrDefaults, standardPbrDescriptor } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { store } from '../../src/State/store';
import { capture } from '../inspector/cameraOutput.mjs';
import { check, settle } from '../inspector/input.mjs';
import { materialLab } from './material-lab.mjs';

// Independent graph using one image property and sharing one red sample for both scalars.
function reference(mask) {
  const properties = [
    { name: 'Image', dataType: 'texture2D', value: 51 },
    { name: 'Tint', dataType: 'color', value: [0.7, 0.42, 0.28, 1] },
    { name: 'Metal', dataType: 'float', value: 0.8 },
    { name: 'Rough', dataType: 'float', value: 0.65 },
  ];
  const nodes = properties.map(({ name }, i) => ({ id: i + 1, type: 'property', name }));
  nodes.push({ id: 5, type: 'Display', settings: { model: 'pbr' } },
    { id: 6, type: 'SampleTexture', settings: { interpretation: 'srgb' } },
    { id: 7, type: 'SampleTexture', settings: { interpretation: 'linear' } });
  const edges = [6, 7].map(id => [{ id: 1, port: 'Image' }, { id, port: 'texture' }]);
  ['rgb', 'metallic', 'roughness'].forEach((port, i) => {
    let output = { id: i + 2, port: properties[i + 1].name };
    if (mask & (1 << i)) {
      const id = 8 + i;
      nodes.push({ id, type: 'Multiply' });
      edges.push([i ? { id: 7, port: 'r' } : { id: 6, port: 'rgb' }, { id, port: 'A' }],
        [output, { id, port: 'B' }]);
      output = { id, port: 'result' };
    }
    edges.push([output, { id: 5, port }]);
  });
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: { nodes, edges } } };
}

export async function compareStandardMaps(device) {
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(320, 240, 4 / 3);
  const lab = materialLab(renderer, device, 'standard');
  try {
    for (let i = 0; i < 100 && lab.nodes.some(n => !n.meshDrawable && !n.cubeDrawable); i++) await settle();
    const target = lab.nodes[1].meshDrawable;
    const { type, vertexProperties } = target.drawable;
    const pipelines = new Set();
    const results = [];
    for (let mask = 0; mask < 8; mask++) {
      const properties = standardPbrDefaults();
      properties[0].value.value = [0.7, 0.42, 0.28, 1];
      properties[1].value.value = 0.8;
      properties[2].value.value = 0.65;
      for (let i = 0; i < 3; i++) if (mask & (1 << i)) properties[3 + i].value.value = 51;
      const standard = await Material.create(type, vertexProperties, { shaderId: 0, properties });
      pipelines.add(standard.pipeline);
      check(standard.textures.length === properties.slice(3, 6).filter(p => p.value.value).length,
        'Unused map binding ' + mask);
      target.material = standard;
      const { pixels } = await capture(renderer);
      target.material = await Material.create(type, vertexProperties, { shaderDescriptor: reference(mask) });
      const expected = await capture(renderer);
      check(pixels.every((v, i) => v === expected.pixels[i]), 'Custom and Standard PBR differ for mask ' + mask);
      check(results.every(previous => previous.some((v, i) => v !== pixels[i])), 'Indistinguishable mask ' + mask);
      results.push(pixels);
    }
    check(pipelines.size === 8, 'Missing layout variant');
    await compareOrm(device, renderer, target, type, vertexProperties);
  } finally {
    lab.dispose();
  }
}

// Read the second sphere in the 320 x 240 lab, before the lighting pass discards alpha.
async function compareOrm(device, renderer, target, type, vertexProperties) {
  const module = device.createShaderModule({ code: `
    @group(0) @binding(0) var albedo: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read_write> result: f32;
    @compute @workgroup_size(1) fn main() {
      result = textureLoad(albedo, vec2i(122, 106), 0).a;
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  const data = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  async function verifyAlpha(expected) {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: renderer.albedoTextureView }, { binding: 1, resource: { buffer: data } },
      ],
    }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, 4);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(read.getMappedRange())[0];
    read.unmap();
    check(Math.abs(actual - expected) < 0.001, 'Stored occlusion ' + actual + ' expected ' + expected);
  }

  try {
    const properties = standardPbrDefaults();
    const set = (name, value) => { properties.find(p => p.name === name).value.value = value; };
    set('metallic', 0.8);
    set('roughness', 0.65);
    set('metallicMap', 52);
    set('roughnessMap', 51);
    set('ormMap', 53);
    const create = () => Material.create(type, vertexProperties, { shaderId: 0, properties });
    target.material = await create();
    const baseline = await capture(renderer);
    await verifyAlpha(1);
    set('occlusionMap', 54);
    for (const mode of ['separate', 'orm']) {
      set('mapMode', mode);
      const graph = new ShaderGraph(standardPbrDescriptor(properties));
      const [code] = graph.generateShaderCode(type, vertexProperties);
      const samples = mode === 'orm' ? 1 : 3;
      check(code.match(/textureSample\(/g)?.length === samples, 'Unexpected sample count ' + mode);
      const material = target.material = await create();
      check(material.textures.length === samples, 'Inactive textures bound ' + mode);
      for (const strength of [1, 0.5, 0, 2, -1]) {
        material.updateProperty(GPUShaderStage.FRAGMENT, 'occlusionStrength', strength);
        const { pixels } = await capture(renderer);
        check(pixels.every((v, i) => v === baseline.pixels[i]), 'Changed direct lighting ' + mode);
        await verifyAlpha(1 - Math.min(1, Math.max(0, strength)) * (1 - 64 / 255));
      }
    }
  } finally {
    data.destroy();
    read.destroy();
  }
}
