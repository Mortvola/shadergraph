/* global document, window, Event, PointerEvent, GPUTextureUsage */
import { compareStandardMaps } from './standard-pbr-maps.mjs';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { runInAction } from 'mobx';
import Material from '../../src/Inspector/Material';
import Http from '../../src/Http/src';
import Project from '../../src/Project/Types/Project';
import TextureProjectItem from '../../src/Project/Types/TextureProjectItem';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import Folder from '../../src/Project/Types/Folder';
import { store } from '../../src/State/store';
import { gpu } from '../../src/Renderer/Gpu';
import { DrawableType } from '../../src/Renderer/Drawables/DrawableInterface';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialRuntime from '../../src/Renderer/Materials/MaterialRuntime';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { standardPbr } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { check, settle, type, finish } from '../inspector/input.mjs';

const clone = value => JSON.parse(JSON.stringify(value));

window.checkStandardPbr = async () => {
  check(await gpu.ready(), 'WebGPU unavailable');
  gpu.device.pushErrorScope('validation');
  const project = store.project = new Project();
  const folder = project.projectItems = new Folder(-1, 'Test', null, project);
  for (const [id, rgb] of [[51, [128, 96, 44]], [52, [220, 96, 44]], [53, [64, 128, 220]], [54, [64, 0, 0]],
    [55, [128, 128, 255]], [56, [128, 204, 230]], [57, [128, 51, 230]]]) {
    runInAction(() => folder.items.push(new TextureProjectItem(id + 100, 'Image ' + id, folder, id)));
    const texture = gpu.device.createTexture({
      size: [1, 1], format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    gpu.device.queue.writeTexture({ texture }, new Uint8Array([...rgb, 0]), {}, [1, 1]);
    textureManager.textures.set(id, { explicitTexture: texture });
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const original = { get: Http.get, patch: Http.patch, post: Http.post };
  const saves = [];
  const reads = [];
  let record;
  Http.post = async (url, body) => {
    check(url.startsWith('/api/materials?'), 'Unexpected project write');
    record = { ...clone(body), id: 31 };
    return { ok: true, body: async () => ({ type: 'material', name: body.name, id: 1, itemId: 31 }) };
  };
  Http.get = async url => {
    reads.push(url);
    check(url === '/api/materials/31', 'Unexpected shader fetch ' + url);
    return { ok: true, body: async () => clone(record) };
  };
  Http.patch = async (url, body) => {
    check(url === '/api/materials/31', 'Unexpected save');
    saves.push(clone(body));
    Object.assign(record, clone(body));
    return { ok: true };
  };
  const mount = async item => {
    flushSync(() => root.render(<Material materialItem={item} />));
    await settle();
  };
  const input = label => document.querySelector('[aria-label="' + label + '"]');
  try {
    const asset = await project.createNewItem('Copper', 'material', folder);
    const item = await asset.getItem();
    check(item.shaderId === standardPbr.id && item.shaderDescriptor === standardPbr.descriptor,
      'New material did not resolve the built-in shader');
    check(record.properties.map(field => field.propertyId).join() ===
      'baseColor,metallic,roughness,baseColorMap,metallicMap,roughnessMap,occlusionMap,ormMap,normalMap,normalStrength,normalConvention,mapMode,occlusionStrength,clearCoat,coatRoughness',
      'Stable IDs');
    await mount(item);
    const select = document.querySelector('select');
    check(select.selectedOptions[0].text === 'Standard PBR' && select.options.length === 2, 'Shader choices');
    check(input('Metallic').value === '0' && input('Roughness').value === '0.5', 'PBR defaults');
    check(!saves.length && reads.length === 1, 'Opening material caused side effects');

    const material = await materialManager.get(31, DrawableType.Mesh, []);
    const pipeline = material.pipeline;
    const runtime = new MaterialRuntime('Mesh');
    materialManager.resolveParameters(31, runtime);
    const metal = runtime.parameter('metallic');
    type(input('Metallic'), '0.2', '0.75');
    await settle();
    check(!saves.length && metal.value === 0.75 && material.fragBindings.defaults.metallic === 0.75,
      'Live material update or premature save');
    await finish(input('Metallic'));
    check(saves.length === 1 && input('Metallic slider').value === '0.75', 'Numeric commit');
    const slider = input('Roughness slider');
    type(slider, '0.25', '0.15');
    slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await settle();
    check(saves.length === 2 && input('Roughness').value === '0.15', 'Slider commit');

    input('Base Color').click();
    await settle();
    const popup = document.querySelector('[role=dialog]');
    const red = popup.querySelector('input');
    type(red, '0.4');
    await finish(red);
    popup.parentElement.click();
    await settle();
    check(saves.length === 3 && runtime.parameter('baseColor').value.join() === '0.4,1,1,1', 'Color commit');
    check(material.pipeline === pipeline && await materialManager.get(31, DrawableType.Mesh, []) === material,
      'Property edits replaced the material or pipeline');

    const key = 'material:Mesh:0:float:roughness';
    const authored = materialManager.animatedValues('Mesh', 31);
    check(authored[key][0] === 0.15, 'Missing animation binding');
    runtime.setPose({ [key]: [0.9] });
    check(material.instance(runtime) !== material, 'Missing private animated binding');
    runtime.reset();
    check(material.instance(runtime) === material && saves.length === 3, 'Runtime pose persisted');
    const setMap = async (label, value) => {
      const control = input(label + ' Map');
      control.value = String(value);
      control.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      check(await materialManager.get(31, DrawableType.Mesh, []) === material, 'Material identity changed');
      check(!materialManager.getRenderError(31), 'Map variant failed');
    };
    check(input('Base Color Map').selectedOptions[0].text === 'None', 'Default texture');
    await setMap('Base Color', 51);
    const mapped = material.pipeline;
    check(mapped !== pipeline && material.textures.length === 1, 'Map assignment did not change layout');
    await setMap('Base Color', 52);
    check(material.pipeline === mapped && material.textures[0] === await textureManager.getView(52, 'srgb'),
      'Texture swap failed or replaced pipeline');
    await setMap('Base Color', '');
    check(material.pipeline === pipeline && !material.textures.length, 'Map removal');
    await setMap('Metallic', 51);
    await setMap('Roughness', 52);
    await setMap('Base Color', 51);
    check(material.textures.length === 3 && saves.length === 9, 'Missing maps or duplicate saves');
    check(metal === runtime.parameter('metallic') && metal.value === 0.75, 'Lost scalar or handle');
    runtime.setPose({ [key]: [0.62] });
    check(material.instance(runtime) !== material, 'Mapped animation binding');
    const changeMode = async value => {
      const control = input('Map Mode');
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      await materialManager.get(31, DrawableType.Mesh, []);
      check(!materialManager.getRenderError(31), 'Mode switch failed');
    };
    check(input('Map Mode').value === 'separate' && input('Occlusion Strength').value === '1', 'ORM defaults');
    await setMap('Occlusion', 51);
    const separate = material.pipeline;
    check(material.textures.length === 4, 'Separate map bindings');
    await changeMode('orm');
    check(!input('Occlusion Map') && !input('Metallic Map') && !input('Roughness Map') &&
      material.textures.length === 1, 'Inactive separate maps still bound');
    await setMap('ORM', 52);
    const packed = material.pipeline;
    check(material.textures.length === 2, 'Missing packed map');
    const strength = runtime.parameter('occlusionStrength');
    type(input('Occlusion Strength'), '0.4');
    await finish(input('Occlusion Strength'));
    check(strength.value === 0.4 && material.pipeline === packed, 'Live occlusion strength edit');
    await changeMode('separate');
    check(input('Occlusion Map').value === '51' && material.pipeline === separate, 'Separate maps not restored');
    await changeMode('orm');
    check(input('ORM Map').value === '52' && material.pipeline === packed, 'Packed assignment not restored');
    runtime.reset();
    strength.value = 0.7;
    check(material.instance(runtime) !== material && saves.length === 15, 'Runtime strength edit persisted');
    runtime.reset();
    runtime.setPose({ 'material:Mesh:0:float:occlusionStrength': [0.2] });
    check(material.instance(runtime) !== material, 'Missing occlusion animation binding');
    runtime.clear();

    runInAction(() => materialManager.materialItems.delete(31));
    const reopened = await materialManager.getItem(31);
    await mount(reopened);
    check(input('Roughness').value === '0.15' && input('Metallic').value === '0.75' &&
      reopened.properties[0].value.value[0] === 0.4 && saves.length === 15, 'Reopened values');
    check(input('Map Mode').value === 'orm' && input('ORM Map').value === '52' &&
      input('Occlusion Strength').value === '0.4', 'Reopened ORM settings');
    await changeMode('separate');
    check(input('Base Color Map').value === '51' && input('Metallic Map').value === '51' &&
      input('Roughness Map').value === '52', 'Reopened maps');
    check(reads.length === 2, 'Built-in shader fetched from the server');
    const changeShader = async id => {
      select.value = String(id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    };
    await changeShader(-1);
    check(reopened.shaderId === -1 && !input('Metallic'), 'Decal selection');
    await changeShader(standardPbr.id);
    check(input('Metallic').value === '0' && input('Roughness').value === '0.5', 'Restored standard defaults');
    check(input('Metallic Map').value === '', 'Shader switch did not clear maps');
    check(saves.length === 18 && shaderManager.shaders.get(standardPbr.id) === standardPbr, 'Shader selection saves');
    await setMap('Metallic', 51);
    check(input('Metallic').value === '0' && saves.length === 19, 'Map changed the default metallic factor');
    record.properties = record.properties.slice(0, 3);
    runInAction(() => materialManager.materialItems.delete(31));
    const legacy = await materialManager.getItem(31);
    await mount(legacy);
    check(input('Metallic Map').value === '' && input('Roughness Map').value === '' &&
      input('Base Color Map').value === '' && saves.length === 19, 'Legacy defaults caused a write');
    check(input('Normal Map').value === '' && input('Normal Strength').value === '1' &&
      input('Normal Convention').value === 'opengl', 'Legacy normal defaults');
    check(input('Clear Coat').value === '0' && input('Coat Roughness').value === '0.1', 'Legacy coat defaults');
    await setMap('Normal', 56);
    const normalPipeline = material.pipeline;
    check(normalPipeline.settings.tangents, 'Missing tangent layout');
    type(input('Normal Strength'), '1.5');
    await finish(input('Normal Strength'));
    check(material.pipeline === normalPipeline && material.fragBindings.defaults.normalStrength === 1.5,
      'Normal strength must update uniforms');
    const normalRuntime = new MaterialRuntime('Mesh');
    materialManager.resolveParameters(31, normalRuntime);
    normalRuntime.parameter('normalStrength').value = 0.6;
    check(material.instance(normalRuntime) !== material, 'Missing normal strength runtime binding');
    normalRuntime.reset();
    normalRuntime.setPose({ 'material:Mesh:0:float:normalStrength': [0.2] });
    check(material.instance(normalRuntime) !== material, 'Missing normal strength animation');
    const convention = input('Normal Convention');
    convention.value = 'directx';
    convention.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await materialManager.get(31, DrawableType.Mesh, []);
    check(material.pipeline !== normalPipeline && material.pipeline.settings.tangents, 'Normal convention switch');
    await setMap('Normal', '');
    check(!material.pipeline.settings.tangents, 'Unmapped material still requires tangents');
    const before = saves.length;
    const bindings = material.fragBindings;
    type(input('Coat Roughness'), '0.27');
    await finish(input('Coat Roughness'));
    type(input('Clear Coat'), '0.3', '1.5');
    await settle();
    check(saves.length === before + 1 && bindings.defaults.clearCoat === 1 &&
      bindings.defaults.coatRoughness === 0.27, 'Live coat update, clamping or early save');
    await finish(input('Clear Coat'));
    check(saves.length === before + 2 && material.fragBindings === bindings, 'Coat commit replaced bindings');
    runInAction(() => materialManager.materialItems.delete(31));
    await mount(await materialManager.getItem(31));
    check(input('Clear Coat').value === '1' && input('Coat Roughness').value === '0.27', 'Reopened coat');
    for (const slot of ['Mesh', 'Cube']) {
      const live = new MaterialRuntime(slot);
      materialManager.resolveParameters(31, live);
      const coat = live.parameter('clearCoat');
      const finish = live.parameter('coatRoughness');
      check(coat.value === 1 && finish.value === 0.27, 'Missing coat handles ' + slot);
      coat.value = 0;
      finish.value = 0.8;
      const instance = material.instance(live);
      check(instance !== material && instance.pipeline === material.pipeline, 'Missing private coat uniforms');
      coat.value = 0.6;
      check(material.instance(live) === instance && bindings.defaults.clearCoat === 1, 'Coat override leaked');
      live.reset();
      const pose = roughness => ({ ['material:' + slot + ':0:float:clearCoat']: [0.25],
        ['material:' + slot + ':0:float:coatRoughness']: [roughness] });
      live.setPose(pose(0.3));
      check(material.instance(live) === instance, 'Coat animation replaced bindings');
      const queue = gpu.device.queue;
      const write = queue.writeBuffer;
      let uploads = 0;
      try {
        queue.writeBuffer = function(buffer, ...args) {
          if (buffer === instance.fragBindings.uniformsBuffer) uploads++;
          return write.call(this, buffer, ...args);
        };
        live.setPose(pose(0.3));
        material.instance(live);
        check(uploads === 0, 'Repeated pose wrote coat uniforms');
        live.setPose(pose(0.45));
        material.instance(live);
        check(uploads === 1, 'Coat roughness change did not write once');
      } finally {
        queue.writeBuffer = write;
      }
      live.reset();
      check(material.instance(live) === material && saves.length === before + 2, 'Coat runtime edit persisted');
      live.clear();
    }
    await compareStandardMaps(gpu.device);
    return 'Standard PBR Inspector, persistence, animation, shader switching, map comparisons, normal mapping and ORM readback passed';
  } finally {
    root.unmount();
    Object.assign(Http, original);
    const error = await gpu.device.popErrorScope();
    check(!error, error?.message);
  }
};
