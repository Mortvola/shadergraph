/* global GPUTextureUsage, document, GPUMapMode, GPUBufferUsage, GPUShaderStage */
import { brdfTable } from '../../src/Environment/BrdfTable';
import { runInAction } from 'mobx';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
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
    // The shared linear sample drives coverage from red and coat roughness from green.
    const mask = reference(0);
    const stage = mask.graphDescriptor.fragment;
    stage.edges.push([{ id: 7, port: 'g' }, { id: 5, port: 'coatRoughness' }]);
    const dormant = await Material.create(type, vertexProperties, { shaderDescriptor: mask });
    check(!dormant.pipeline.settings.coat && !dormant.textures.length, 'Unused coat sampled a texture');
    stage.edges.push([{ id: 7, port: 'r' }, { id: 5, port: 'clearCoat' }]);
    target.material = await Material.create(type, vertexProperties, { shaderDescriptor: mask });
    check(target.material.pipeline.settings.coat && target.material.textures.length === 1, 'Coat mask binding');
    const masked = await capture(renderer);
    const properties = standardPbrDefaults();
    for (const [name, value] of Object.entries({ baseColor: [0.7, 0.42, 0.28, 1], metallic: 0.8,
      roughness: 0.65, clearCoat: 128 / 255, coatRoughness: 96 / 255 })) {
      properties.find(p => p.name === name).value.value = value;
    }
    target.material = await Material.create(type, vertexProperties, { shaderId: 0, properties });
    const coated = await capture(renderer);
    check(coated.pixels.some((v, i) => v !== results[0][i]) &&
      coated.pixels.every((v, i) => v === masked.pixels[i]), 'Coat mask differs from Standard PBR');
    await compareOrm(device, renderer, target, type, vertexProperties);
    await compareNormals(renderer, lab, target);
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

// Illuminate the material lab from the environment alone. Opposite cube
// faces differ so a tilted tangent normal must change the sampled radiance.
async function checkMappedEnvironment(device, renderer, lab, render, original, flat, tilted, custom) {
  const texture = device.createTexture({ size: [1, 1, 6], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const previous = renderer.environment;
  const same = (a, b) => a.every((v, i) => v === b[i]);
  try {
    device.queue.writeTexture({ texture }, new Uint8Array([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255,
      255, 255, 0, 255, 128, 128, 128, 255, 0, 0, 0, 255,
    ]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 6]);
    device.queue.writeBuffer(uniform, 0, new Float32Array([0.5, 1, 0, 0]));
    lab.light.transformRuntime.enabled = false;
    const off = await render(original);
    check(!renderer.scene.getLights().length, 'Expected environment-only lighting');
    const view = texture.createView({ dimension: 'cube' });
    renderer.environment = {
      binding: { cube: { diffuse: view, specular: view }, uniform, brdf: await brdfTable() }, flush() {},
    };
    const on = await render(original);
    check(!same(on, off), 'No environment illumination on PBR geometry');
    check(same(on, await render(flat)), 'Flat map changed indirect lighting');
    const mapped = await render(tilted);
    check(!same(on, mapped), 'Tilted normal had no effect on indirect lighting');
    check(same(mapped, await render(custom)), 'Standard and custom indirect normal response differ');
    // Centers of the two lower swatches in the fixed 320 x 240 lab view.
    for (const x of [126, 194]) {
      const start = (174 * 320 + x) * 4;
      const rgb = off.slice(start, start + 3);
      check(rgb.some(v => v > 0) && same(rgb, on.slice(start, start + 3)), 'Legacy swatch changed at ' + x);
    }
  } finally {
    renderer.environment = previous;
    lab.light.transformRuntime.enabled = true;
    texture.destroy();
    uniform.destroy();
  }
}

async function compareNormals(renderer, lab, target) {
  const { type, vertexProperties, resource } = target.drawable;
  const standard = async (id, strength = 1, convention = 'opengl') => {
    const properties = standardPbrDefaults();
    properties.find(p => p.name === 'normalMap').value.value = id;
    properties.find(p => p.name === 'normalStrength').value.value = strength;
    properties.find(p => p.name === 'normalConvention').value.value = convention;
    return Material.create(type, vertexProperties, { shaderId: 0, properties });
  };
  const render = async material => {
    target.material = material;
    return (await capture(renderer)).pixels;
  };
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const original = await standard(null);
  const baseline = await render(original);
  const geometry = await readPositions(resource.device, renderer);
  check(!resource.tangentBuffers, 'Unmapped sphere allocated tangents');
  const flat = await standard(55);
  target.material = flat;
  check(target.material === original, 'Pending geometry replaced a valid material');
  target.material = original;
  await resource.prepareTangents();
  check(target.material === original, 'Stale mapped material published');
  check(same(baseline, await render(flat)), 'Flat normal changed shading');
  check(same(baseline, await render(await standard(56, 0))), 'Zero normal strength changed shading');
  const tilted = await standard(56);
  const mapped = await render(tilted);
  check(same(geometry, await readPositions(resource.device, renderer)), 'Changed positions or silhouette');
  check(!same(baseline, mapped), 'Normal map did not affect lighting');
  check(same(mapped, await render(await standard(57, 1, 'directx'))), 'Incorrect green inversion');
  const custom = await Material.create(type, vertexProperties, { shaderDescriptor: {
    properties: [{ name: 'Image', dataType: 'texture2D', value: 56 }],
    graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: {
      nodes: [
        { id: 1, type: 'property', name: 'Image' },
        { id: 2, type: 'SampleTexture', settings: { interpretation: 'linear' } },
        { id: 3, type: 'NormalMap' },
        { id: 4, type: 'Display', settings: { model: 'pbr' } },
      ],
      edges: [
        [{ id: 1, port: 'Image' }, { id: 2, port: 'texture' }],
        [{ id: 2, port: 'rgb' }, { id: 3, port: 'rgb' }],
        [{ id: 3, port: 'normal' }, { id: 4, port: 'normal' }],
      ],
    } },
  } });
  check(same(mapped, await render(custom)), 'Standard and custom normal maps differ');
  await checkMappedEnvironment(resource.device, renderer, lab, render, original, flat, tilted, custom);
  lab.light.transformRuntime.setRotation(0.5, 0.4, 0);
  const moved = await render(tilted);
  const plain = await render(original);
  check(mapped.some((v, i) => v - baseline[i] !== moved[i] - plain[i]), 'Static normal map response');
  check(same(moved, await render(custom)), 'Custom normal response differs under moving light');
  lab.nodes[1].transformRuntime.setScale(-1, 0.8, 1);
  check(same(await render(original), await render(flat)), 'Mirrored flat map changed shading');
  check(same(await render(custom), await render(tilted)), 'Mirrored custom and Standard normals differ');

  const neighbor = lab.nodes[0].meshDrawable;
  const shared = neighbor.material;
  const item = await materialManager.getItem(10);
  const map = item.properties.find(p => p.name === 'normalMap');
  for (const id of [56, null]) {
    runInAction(() => { map.value.value = id; });
    materialManager.refreshMaterial(10);
    await materialManager.get(10, type, neighbor.drawable.vertexProperties);
    check(neighbor.material === shared && !!shared.pipeline.settings.tangents === !!id,
      'Live layout replacement lost the shared material');
    await capture(renderer);
  }
}

async function readPositions(device, renderer) {
  const module = device.createShaderModule({ code: `
    @group(0) @binding(0) var positions: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read_write> result: array<vec4f>;
    @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) p: vec3u) {
      result[p.y * 320u + p.x] = textureLoad(positions, p.xy, 0);
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  const size = 320 * 240 * 16;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: renderer.positionTextureView }, { binding: 1, resource: { buffer: data } },
      ],
    }));
    pass.dispatchWorkgroups(40, 30);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return new Uint32Array(read.getMappedRange()).slice();
  } finally {
    data.destroy();
    read.destroy();
  }
}
