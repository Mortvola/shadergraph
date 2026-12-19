/* global GPUBufferUsage, GPUMapMode, GPUShaderStage */
import Billboard from '../../src/Renderer/Drawables/Billboard';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import Material from '../../src/Renderer/Materials/Material';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import ShaderGraph from '../../src/Renderer/ShaderBuilder/ShaderGraph';
import { standardPbr } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { decodeCoat } from '../../src/Renderer/shaders/functions/coat';
import { check } from '../inspector/input.mjs';
import { checkCoatLighting } from '../rendering/coat-lighting.mjs';
import { checkPbrScene } from '../rendering/pbr.mjs';

// Supply a dynamic input without adding authoring controls or serializing new fields.
// Include the fixture uniform in the descriptor so it cannot alias the plain pipeline.
function storageGraph(editMode = false) {
  const descriptor = standardPbr.descriptor;
  const graph = new ShaderGraph({ ...descriptor, properties: [...descriptor.properties,
    { name: 'fixtureCoat', dataType: 'vec2f', value: [0, 0.1] }] }, editMode);
  const generate = graph.fragment.generateCode.bind(graph.fragment);
  graph.fragment.generateCode = (...args) => {
    const [body, properties, settings] = generate(...args);
    return [body + '\nlet surfaceCoat = fragProperties.fixtureCoat;',
      [...properties, graph.properties.at(-1)], { ...settings, coat: true }];
  };
  return graph;
}

// Read the actual attachments after geometry and before bloom reuses the normal buffer.
async function verifyMixed(renderer, device, draw) {
  const module = device.createShaderModule({ code: `
    ${decodeCoat}
    @group(0) @binding(0) var normals: texture_2d<f32>;
    @group(0) @binding(1) var albedo: texture_2d<f32>;
    @group(0) @binding(2) var<storage, read_write> out: array<vec4f>;
    @compute @workgroup_size(7) fn main(@builtin(local_invocation_index) i: u32) {
      let p = array(vec2i(198,463), vec2i(533,463), vec2i(867,463), vec2i(1202,463),
                    vec2i(551,762), vec2i(1,1), vec2i(700,202))[i];
      let n = textureLoad(normals, p, 0);
      let c = textureLoad(albedo, p, 0);
      let fields = decodeCoat(vec3f(n.zw, c.a));
      out[i] = vec4f(fields.coat, fields.base.z, n.w);
    }
  ` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  const size = 7 * 16;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const billboard = new Billboard();
  const emitter = new RenderNode();
  const combine = renderer.combinePass;
  const render = combine.render;
  try {
    emitter.setPosition(0, 1.2, 0);
    emitter.setScale(0.4, 0.4, 1);
    emitter.addComponent(await DrawableComponent.create(billboard, 20));
    renderer.scene.addNode(emitter);
    combine.render = function(view, encoder, ...args) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: renderer.scratchTextureView }, { binding: 1, resource: renderer.albedoTextureView },
        { binding: 2, resource: { buffer: data } },
      ] }));
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(data, 0, read, 0, size);
      return render.call(this, view, encoder, ...args);
    };
    await draw();
    await read.mapAsync(GPUMapMode.READ);
    const v = new Float32Array(read.getMappedRange());
    check(v[3] >= 4 && v[7] <= -4 && v[11] === -2 && v[15] === -2 && v[19] === 0 && v[23] === 1,
      'Mixed coat, PBR, legacy and background tags ' + v);
    check(v[27] === 0, 'Lit billboard classified as PBR or background');
    check(v[0] === 1 && v[1] === 1 && v[2] === 1 && Math.abs(v[4] - 128 / 255) < 1e-6 &&
      Math.abs(v[5] - 16 / 255) < 1e-6 && v[6] === 1, 'Coat payload ' + v);
  } finally {
    combine.render = render;
    emitter.detachSelf();
    billboard.dispose();
    data.destroy();
    read.destroy();
  }
}

// Isolate the highlight from the underlying sphere by subtracting a matching
// uncoated frame at each light position. Ignore the saturated center's value.
async function movingHighlights(light, material, draw, ctx) {
  const { transformRuntime, lightRuntime } = light;
  const pixels = async coverage => {
    material.updateProperty(GPUShaderStage.FRAGMENT, 'fixtureCoat', [coverage, 0.22]);
    await draw(true);
    return ctx.getImageData(40, 310, 316, 306).data;
  };
  lightRuntime.constant = 1;
  lightRuntime.linear = lightRuntime.quadratic = 0;
  lightRuntime.spotRange = 8;
  for (const type of ['directional', 'point', 'spot']) {
    lightRuntime.lightType = type;
    const centers = [];
    for (const offset of [-0.6, 0, 0.6]) {
      transformRuntime.setPosition(-1.86 + offset, 0.23, 3);
      transformRuntime.setRotation(0, type === 'directional' ? offset : 0, 0);
      const plain = await pixels(0);
      const coated = await pixels(1);
      let sum = 0, count = 0;
      for (let i = 0; i < plain.length; i += 4) {
        if (coated[i] - plain[i] > 30) {
          sum += i / 4 % 316;
          count++;
        }
      }
      check(count > 10, 'Missing ' + type + ' coat highlight at ' + offset);
      centers.push(sum / count);
    }
    const [a, b, c] = centers;
    check((c - b) * (b - a) > 25, 'Stationary or reversing ' + type + ' highlight ' + centers);
  }
}

export async function measureCoat({ renderer, device, fixture, draw, ctx, capture, measure, timing, writes, batches }) {
  const nodes = fixture.nodes.slice(0, 4);
  const graph = storageGraph();
  const preview = storageGraph(true);
  const meshType = nodes[0].meshDrawable.drawable.type;
  for (const channel of ['composited', 'rgb', 'alpha']) {
    const { code, settings } = await preview.generateShaderModule(meshType, [], undefined, channel);
    const lit = channel === 'composited';
    check(!!settings.coat === lit && code.includes('fn encodeCoat(') === lit, 'Coat preview layout ' + channel);
  }
  const materials = await Promise.all(nodes.map(async node => {
    const { type, vertexProperties } = node.meshDrawable.drawable;
    const item = await materialManager.getItem(node.meshRuntime.materialId);
    return Material.create(type, vertexProperties, { graph, shaderId: standardPbr.id, properties: item.properties });
  }));
  const originals = nodes.map(n => n.meshDrawable.material);
  const pipeline = materials[0].pipeline;
  check(pipeline.settings.coat && materials.every(m => m.pipeline === pipeline), 'Expected one shared coat layout');
  const results = {};
  for (const mode of ['plain', 'zero', 'coated']) {
    if (mode === 'zero') nodes.forEach((node, i) => { node.meshDrawable.material = materials[i]; });
    if (mode === 'coated') materials.forEach((m, i) =>
      m.updateProperty(GPUShaderStage.FRAGMENT, 'fixtureCoat', i % 2 ? [128 / 255, 16 / 255] : [1, 1]));
    await draw();
    check(!!renderer.combinePass.coatPipeline === (mode !== 'plain'), 'Unexpected coat pipeline creation');
    check(batches() === 6, 'Coat changed batching');
    const warm = await writes(nodes[0]);
    check(!warm.editedMaterialWrites, 'Repeated coat upload');
    results[mode] = { warm, still: await measure(), gpuFrame: await timing() };
    await capture(mode + '-left');
    fixture.light.transformRuntime.setRotation(-0.42, 1.22, 0);
    await capture(mode + '-right');
    fixture.light.transformRuntime.setRotation(-0.42, -0.65, 0);
  }

  // Use exactly representable base values to isolate the lighting reader from quantization.
  materials.forEach(m => m.updateProperty(GPUShaderStage.FRAGMENT, 'roughness', 1));
  const mixed = [[1, 1], [128 / 255, 16 / 255], [0, 1], [0.001, 1]];
  materials.forEach((m, i) => m.updateProperty(GPUShaderStage.FRAGMENT, 'fixtureCoat', mixed[i]));
  await verifyMixed(renderer, device, draw);
  async function pixels(enabled) {
    materials.forEach((m, i) => m.updateProperty(GPUShaderStage.FRAGMENT, 'fixtureCoat', enabled ? mixed[i] : [0, 0]));
    await draw(true);
    return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
  }
  const camera = renderer.previewCamera;
  renderer.previewCheckerboard = true;
  fixture.light.lightRuntime.castShadows = true;
  nodes[0].meshRuntime.castShadows = true;
  const shadows = renderer.directionalShadows;
  const render = shadows.render;
  let fits = 0;
  shadows.render = function(encoder, casters, ...args) {
    if (casters.size && args.at(-1)?.view === renderer.positionTextureView) fits++;
    return render.call(this, encoder, casters, ...args);
  };
  try {
    for (const projection of ['Orthographic', 'Perspective']) {
      camera.setLens({ projection, orthographicSize: 2 });
      const plain = await pixels(false);
      const coated = await pixels(true);
      let darker = 0, brighter = 0;
      for (let i = 0; i < plain.length; i += 4) {
        const delta = coated[i] - plain[i];
        if (delta === 0 && coated[i+1] === plain[i+1] && coated[i+2] === plain[i+2]) continue;
        check(i / 4 % ctx.canvas.width < ctx.canvas.width / 2, 'Zero coverage changed ' + projection);
        if (delta < 0) darker++;
        if (delta > 10) brighter++;
      }
      check(darker > 1000 && brighter > 0, 'Missing transmission or highlight ' + projection + [darker, brighter]);
    }
    check(fits === 4, 'Missing fitted shadow passes');
  } finally {
    shadows.render = render;
    renderer.previewCheckerboard = false;
    fixture.light.lightRuntime.castShadows = false;
    nodes[0].meshRuntime.castShadows = false;
  }
  await movingHighlights(fixture.light, materials[0], draw, ctx);
  fixture.light.lightRuntime.lightType = 'directional';
  fixture.light.transformRuntime.setRotation(-0.42, -0.65, 0);
  materials[0].updateProperty(GPUShaderStage.FRAGMENT, 'fixtureCoat', [1, 1]);
  materials[0].updateProperty(GPUShaderStage.FRAGMENT, 'roughness', 0.16);
  await checkPbrScene(renderer, fixture, draw, ctx);
  const decoder = renderer.combinePass.coatPipeline;
  nodes.forEach((n, i) => { n.meshDrawable.material = originals[i]; });
  await draw();
  nodes[0].meshDrawable.material = materials[0];
  await draw();
  check(renderer.combinePass.coatPipeline === decoder, 'Coat decoder was recompiled');
  return { results, lighting: await checkCoatLighting(device) };
}
