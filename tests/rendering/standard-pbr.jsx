/* global document, window, Event, PointerEvent */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { runInAction } from 'mobx';
import Material from '../../src/Inspector/Material';
import Http from '../../src/Http/src';
import Project from '../../src/Project/Types/Project';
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
    check(record.properties.map(field => field.propertyId).join() === 'baseColor,metallic,roughness', 'Stable IDs');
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
    runtime.clear();

    runInAction(() => materialManager.materialItems.delete(31));
    const reopened = await materialManager.getItem(31);
    await mount(reopened);
    check(input('Roughness').value === '0.15' && input('Metallic').value === '0.75' &&
      reopened.properties[0].value.value[0] === 0.4 && saves.length === 3, 'Reopened values');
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
    check(saves.length === 5 && shaderManager.shaders.get(standardPbr.id) === standardPbr, 'Shader selection saves');
    return 'Standard PBR creation, Inspector, persistence, animation and shader switching passed';
  } finally {
    root.unmount();
    Object.assign(Http, original);
    const error = await gpu.device.popErrorScope();
    check(!error, error?.message);
  }
};
