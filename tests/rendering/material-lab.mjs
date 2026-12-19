/* global GPUTextureUsage */
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import { DrawableType } from '../../src/Renderer/Drawables/DrawableInterface';
import ShaderGraph from '../../src/Renderer/ShaderBuilder/ShaderGraph';
import { standardPbr } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import { check } from '../inspector/input.mjs';
import { surfaceShader } from './showcase/studio.mjs';
import { installTintMaterial } from './tint-material.mjs';

function checkSurfaceDescriptor() {
  const compile = (settings, drawable = DrawableType.Mesh, portValues = []) => {
    const descriptor = surfaceShader(1);
    const display = descriptor.graphDescriptor.fragment.nodes.at(-1);
    descriptor.lit = false;
    display.settings = { model: 'pbr', ...settings };
    display.portValues = portValues;
    const graph = new ShaderGraph(descriptor);
    return graph.generateShaderCode(drawable, []);
  };
  const [source, , , settings] = compile({});
  check(settings.lit && settings.model === 'pbr' && source.includes('surfaceOcclusion = f32(1)') &&
    source.includes('surfaceRoughness = f32(0.5)') &&
    source.includes('surfaceMetallic = f32(0)'), 'PBR defaults or legacy precedence');
  check(!settings.coat && !source.includes('fn encodeCoat('), 'Zero constant enabled coat');
  const [coated, , , layout] = compile({}, DrawableType.Mesh, [{ port: 'clearCoat', value: 1 }]);
  check(layout.coat && coated.includes('surfaceCoat = vec2f(1, 0.1)'), 'Missing literal coat or default finish');
  for (const [args, message] of [
    [[{}, DrawableType.Mesh, [{ port: 'clearCoat', value: [1, 0] }]], 'Invalid PBR'],
    [[{}, DrawableType.Mesh, [{ port: 'coatRoughness', value: Infinity }]], 'Invalid PBR'],
    [[{ transparent: true }], 'opaque surfaces'],
    [[{ depthWriteEnabled: false }], 'opaque surfaces'],
    [[{}, DrawableType.Billboard], 'opaque meshes'],
    [[{ model: 'unknown' }], 'Unknown Display'],
    [[{}, DrawableType.Mesh, [{ port: 'roughness', value: NaN }]], 'Invalid PBR'],
  ]) {
    let diagnostic;
    try { compile(...args); } catch (error) { diagnostic = error.message; }
    check(diagnostic?.includes(message), 'Missing diagnostic for ' + message);
  }
}

function checkCompatibility() {
  for (const [nested, legacy, expected] of [
    [undefined, undefined, false], [true, undefined, true], [false, undefined, false],
    [true, false, false], [false, true, true],
  ]) {
    const descriptor = surfaceShader(1);
    const settings = descriptor.graphDescriptor.fragment.nodes.at(-1).settings;
    if (nested === undefined) delete settings.lit;
    else settings.lit = nested;
    if (legacy !== undefined) descriptor.lit = legacy;
    const alpha = legacy !== undefined;
    if (alpha) descriptor.graphDescriptor.fragment.edges.push([{ id: 2, port: 'a' }, { id: 3, port: 'a' }]);
    const original = JSON.stringify(descriptor);
    const graph = new ShaderGraph(descriptor);
    const saved = JSON.parse(JSON.stringify(graph.createShaderDescriptor()));
    const restored = new ShaderGraph(saved);
    for (const g of [graph, restored]) {
      const display = g.getDisplayNode();
      check(display.settings.lit === expected, 'Legacy lighting changed');
      check(display.inputPorts[0].edge && Boolean(display.inputPorts[1].edge) === alpha,
        'Legacy Display connection changed');
    }
    check(original === JSON.stringify(descriptor), 'Graph load modified input');
  }
}

export function materialLab(renderer, device, mode) {
  const pbr = mode !== 'lab';
  const standard = mode === 'standard';
  checkCompatibility();
  if (pbr) checkSurfaceDescriptor();
  const scene = new Scene(1);
  const objects = [];
  function add(name, components) {
    const id = objects.length + 1;
    const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id, scene.id, object, scene);
    objects[0]?.addNode(node);
    objects.push(node);
    return node;
  }
  const root = add('Material lab', { Transform: {} });
  const camera = add('Test camera', { Transform: { translate: [0, 0, 6] },
    Camera: { projection: 'Perspective', fieldOfView: 36, nearClip: 0.1, farClip: 100 } });
  const light = add('Key', { Transform: { rotate: [-0.42, -0.65, 0] },
    Light: { lightType: 'directional', color: [0.72, 0.72, 0.72, 1], castShadows: false } });
  const exposed = standard ? standardPbr.descriptor : installTintMaterial().exposed;
  if (pbr && !standard) {
    const stage = exposed.graphDescriptor.fragment;
    stage.nodes[0].settings.model = 'pbr';
    for (const [id, name, value] of [[3, 'metallic', 0], [4, 'roughness', 0.5]]) {
      exposed.properties.push({ propertyId: name, name, dataType: 'float', value });
      stage.nodes.push({ id, type: 'property', name });
      stage.edges.push([{ id, port: name }, { id: 1, port: name }]);
    }
  }
  const roughness = [0.16, 0.55, 0.27, 0.92];
  const swatches = [
    ['Lacquer', [0.43, 0.115, 0.052, 1]], ['Leather', [0.29, 0.16, 0.1, 1]],
    ['Brass', [0.83, 0.57, 0.19, 1]], ['Paper', [0.86, 0.83, 0.75, 1]],
  ];
  const nodes = swatches.map(([name, value], i) => {
    const id = i + 10;
    const properties = [{ name: standard ? 'baseColor' : 'Tint', propertyId: standard ? 'baseColor' : 'tint',
      builtin: false, value: { dataType: 'color', value } }];
    if (pbr) {
      for (const [key, scalar] of [['metallic', i === 2 ? 1 : 0], ['roughness', roughness[i]]]) {
        properties.push({ name: key, propertyId: key, builtin: false, value: { dataType: 'float', value: scalar } });
      }
    }
    const item = new MaterialItem(materialManager, { id, name, shaderId: standard ? standardPbr.id : 2, properties });
    if (!standard) item.syncShader(exposed);
    materialManager.materialItems.set(id, item);
    return add(name, { Transform: { translate: [(i - 1.5) * 1.24, 0.23, 0] },
      Mesh: { geometry: { type: 'sphere', radius: 0.56, radialSegments: 64, verticalSegments: 32 },
        materialId: id, castShadows: false } });
  });

  // Feed identical bytes through both paths, with no image decoding or filtering ambiguity.
  const texture = device.createTexture({ format: 'rgba8unorm', size: [1, 1],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture }, new Uint8Array([128, 128, 128, 255]), {}, [1, 1]);
  textureManager.textures.set(1, { id: 1, texture });
  for (const lit of [true, false]) {
    const id = lit ? 20 : 21;
    const descriptor = surfaceShader(1);
    descriptor.graphDescriptor.fragment.nodes.at(-1).settings.lit = lit;
    shaderManager.shaders.set(id, { id, descriptor });
    const name = lit ? 'Lit' : 'Unlit';
    const item = new MaterialItem(materialManager, { id, name, shaderId: id, properties: [] });
    item.syncShader(descriptor);
    materialManager.materialItems.set(id, item);
    nodes.push(add(name, { Transform: { translate: [lit ? -0.55 : 0.55, -0.88, 0], scale: [0.94, 0.39, 0.05] },
      Cube: { materialId: id, castShadows: false } }));
  }
  renderer.scene.addNode(root.renderNode);
  renderer.previewCamera = camera.cameraRuntime;
  renderer.viewMode = 'camera';
  return { root, nodes, light, add, dispose() {
    renderer.scene.removeNode(root.renderNode);
    for (const node of objects.reverse()) node.releaseBindings();
    texture.destroy();
  } };
}
