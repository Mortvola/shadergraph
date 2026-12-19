/* global window, document, GPUTextureUsage, GPUShaderStage, performance, setTimeout */
import Renderer from '../../../src/Renderer/Renderer';
import { gpu } from '../../../src/Renderer/Gpu';
import Scene from '../../../src/Scene/Types/Scene';
import SceneNode from '../../../src/Scene/Types/SceneNode';
import SceneObject from '../../../src/Scene/Types/SceneObject';
import { textureManager } from '../../../src/Renderer/Textures/TextureManager';
import { shaderManager } from '../../../src/Renderer/shaders/ShaderManager';
import { materialManager } from '../../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../../src/Renderer/Materials/MaterialItem';
import Project from '../../../src/Project/Types/Project';
import { store } from '../../../src/State/store';
import { check } from '../../inspector/input.mjs';
import { compareFinish, fade } from './transitions.mjs';
import { walnutMaps } from './maps.mjs';
import { finishes, walnutGraph } from './materials.mjs';
import { cameras, studio, title } from './studio.mjs';

function fresh(renderer, exportAssets) {
  const maps = walnutMaps();
  const ids = {};
  for (const [key, source] of Object.entries(maps)) {
    const id = ids[key] = Object.keys(ids).length + 1;
    const size = [source.width, source.height];
    const explicitTexture = gpu.device.createTexture({ size, format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    gpu.device.queue.copyExternalImageToTexture({ source }, { texture: explicitTexture }, size);
    textureManager.textures.set(id, { id, explicitTexture });
  }
  const descriptor = walnutGraph(ids);
  shaderManager.shaders.set(1, { id: 1, descriptor });
  const records = finishes(1, descriptor);
  const materials = {};
  for (const [key, record] of Object.entries(records)) {
    const id = materials[key] = Object.keys(materials).length + 1;
    materialManager.materialItems.set(id, new MaterialItem(materialManager, { ...record, id }));
  }
  const nodes = studio(materials);
  if (exportAssets) {
    window.labAssets = { title, ids, descriptor, records, materials, nodes };
    for (const [key, map] of Object.entries(maps)) window[key] = map.toDataURL();
  }
  const scene = new Scene(1);
  const objects = [];
  for (const { name, parent, components } of nodes) {
    const id = objects.length + 1;
    const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id, scene.id, object, scene);
    if (parent !== null) objects[parent].addNode(node);
    objects.push(node);
  }
  renderer.scene.addNode(objects[0].renderNode);
  return objects[0];
}

async function reopen(id) {
  const project = store.project = new Project();
  await project.open(id);
  const scene = await project.getAllItemsOfType('scene')[0].getItem();
  check(scene.defaultCameraNode?.sceneObject.name.get() === cameras[0], 'Wrong default view');
  scene.renderScene();
  return scene.root;
}

window.runFinishes = async (project, exportAssets, frames) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  gpu.device.pushErrorScope('validation');
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 1080;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(1440, 1080, 4 / 3);
  const copy = canvas.cloneNode();
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const root = project ? await reopen(project) : fresh(renderer, exportAssets);
  const nodes = [];
  function visit(node) {
    nodes.push(node);
    node.children.forEach(visit);
  }
  visit(root);
  const byName = name => nodes.find(n => n.sceneObject.name.get() === name);
  const deadline = performance.now() + 20000;
  while (nodes.some(n => n.meshLoading || (n.meshRuntime && !n.meshDrawable))) {
    check(performance.now() < deadline, 'Finish studio load timed out');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  for (const n of nodes.filter(n => n.meshRuntime)) {
    const error = materialManager.getRenderError(n.meshRuntime.materialId);
    check(!error, error);
  }
  const panel = byName('Inlaid door').meshDrawable.material;
  const piano = byName('Upper panel').meshDrawable.material;
  check(panel.pipeline.settings.coat && panel.pipeline.settings.tangents && piano.pipeline.settings.coat,
    'Missing finish layout');
  check(panel.pipeline === byName('Carcass').meshDrawable.material.pipeline, 'Walnut graph did not reuse pipeline');
  renderer.viewMode = 'camera';
  const images = window.finishImages = {};
  async function submit(camera) {
    renderer.previewCamera = byName(cameras[camera]).cameraRuntime;
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
  }
  async function draw(camera, label) {
    await submit(camera);
    ctx.drawImage(canvas, 0, 0);
    if (label) images[label] = copy.toDataURL('image/webp', 0.96);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }
  function difference(a, b) {
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2]) count++;
    }
    return count;
  }
  const counts = {}, transitions = {};
  // Compare edits within one settled view. Switching cameras can change fitted shadow bounds.
  async function reference(camera, label) {
    let previous = await draw(camera);
    let stable = 0;
    for (let i = 0; i < 32; i++) {
      const current = await draw(camera);
      stable = difference(previous, current) ? 0 : stable + 1;
      if (stable === 3) {
        images[label] = copy.toDataURL('image/webp', 0.96);
        return current;
      }
      previous = current;
    }
    throw new Error('Unstable camera ' + label);
  }
  const overview = await reference(0, 'duet');
  const light = byName('Traveling light').transformRuntime;
  const position = [...light.position];
  light.setPosition(-1.6, 1.2, 1.8);
  counts.light = difference(overview, await draw(0, 'moving'));
  light.setPosition(...position);
  check(!difference(overview, await draw(0)), 'Moving light did not reset');
  async function sweep(camera, label, material, changes) {
    const baseline = await reference(camera, label);
    const field = material === panel ? 'Varnish' : 'clearCoat';
    transitions[label] = await fade(material, field, () => draw(camera), baseline);
    if (frames) {
      transitions[label].gpu = await compareFinish(renderer, material, field, frames, () => submit(camera));
    }
    for (const [name, value] of Object.entries(changes)) {
      const original = material.fragBindings.defaults[name];
      check(Number.isFinite(original), 'Missing control ' + name);
      material.updateProperty(GPUShaderStage.FRAGMENT, name, value);
      counts[name] = difference(baseline, await draw(camera));
      material.updateProperty(GPUShaderStage.FRAGMENT, name, original);
      const remaining = difference(baseline, await draw(camera));
      check(!remaining, name + ' failed to restore the original rendering');
    }
  }
  await sweep(1, 'piano', piano, { clearCoat: 0, coatRoughness: 0.65 });
  await sweep(2, 'walnut', panel, { Grain: 0, Marquetry: 0, Border: 0, Scratches: 0,
    Varnish: 0, CoatRoughness: 0.65, ReliefStrength: 0 });
  const error = await gpu.device.popErrorScope();
  check(!error, error?.message);
  return { nodes: nodes.length, counts, transitions };
};
