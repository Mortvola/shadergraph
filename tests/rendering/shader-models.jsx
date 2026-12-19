/* global window, document, Event, performance */
import { verifyTextureSampling } from './texture-sampling.mjs';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '../../src/App.scss';
import ShaderEditor from '../../src/ShaderEditor/ShaderEditor';
import Graph from '../../src/State/Graph';
import Modeler from '../../src/State/Modeler';
import { store } from '../../src/State/store';
import Http from '../../src/Http/src';
import Project from '../../src/Project/Types/Project';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { DrawableType } from '../../src/Renderer/Drawables/DrawableInterface';
import { capture } from '../inspector/cameraOutput.mjs';
import { check, settle, type } from '../inspector/input.mjs';

const descriptor = {
  lit: false,
  properties: [
    { propertyId: 'opacity', name: 'Opacity', dataType: 'float', value: 0.8 },
    { propertyId: 'polish', name: 'Polish', dataType: 'float', value: 0.4 },
    { propertyId: 'tint', name: 'Tint', dataType: 'color', value: [0.7, 0.24, 0.15, 1] },
  ],
  graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: {
    nodes: [
      { id: 1, type: 'Display', x: 310, y: 180, settings: { lit: true, transparent: true, depthWriteEnabled: false },
        portValues: [{ port: 'a', value: 0.6 }] },
      { id: 2, type: 'property', name: 'Opacity', x: 0, y: 50 },
      { id: 3, type: 'property', name: 'Polish', x: 0, y: 140 },
      { id: 5, type: 'NormalMap', x: 0, y: 320 },
      { id: 4, type: 'property', name: 'Tint', x: 0, y: 230 },
    ],
    edges: [
      [{ id: 2, port: 'Opacity' }, { id: 1, port: 'a' }],
      [{ id: 4, port: 'Tint' }, { id: 1, port: 'rgb' }],
    ],
  } },
};

async function until(predicate, label) {
  const start = performance.now();
  do {
    await settle();
    check(!store.graph.previewError, store.graph.previewError);
    if (predicate()) return;
  } while (performance.now() - start < 5000);
  throw new Error(label);
}

window.checkShaderModels = async () => {
  check(await gpu.ready(), 'WebGPU unavailable');
  gpu.device.pushErrorScope('validation');
  const preview = store.shaderPreview = await Renderer.create(false);
  preview.camera.rotateX = 0;
  preview.camera.offset = 1.4;
  preview.start = () => {};
  store.project = new Project();
  store.previewModeler = new Modeler(preview);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const patch = Http.patch;
  const saves = [];
  Http.patch = async (url, body) => {
    check(url === '/api/shader-descriptors/12', 'Unexpected save');
    saves.push(JSON.parse(JSON.stringify(body)));
    return { ok: true };
  };

  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  const display = () => store.graph.graph.getDisplayNode();
  const port = name => document.querySelector('[data-shader-input="' + name + '"]');
  const settings = () => document.querySelector('option[value="pbr"]')?.parentElement;
  const ready = () => until(() => !store.graph.previewCompiling && store.graph.previewMaterialModel &&
    preview.context && store.graph.previewSource, 'Preview unavailable');
  function verify(model) {
    const pbr = model === 'pbr';
    check(display().model === model, 'Model mismatch ' + model);
    check(port('rgb')?.textContent.startsWith(pbr ? 'Base Color' : 'Color'), 'Base color label');
    check(Boolean(port('metallic')) === pbr && Boolean(port('roughness')) === pbr &&
      Boolean(port('occlusion')) === pbr && Boolean(port('normal')) === pbr &&
      Boolean(port('clearCoat')) === pbr && Boolean(port('coatRoughness')) === pbr &&
      Boolean(port('a')) !== pbr, 'Visible ports');
    const [, , properties, state] = store.graph.graph.generateShaderCode(DrawableType.Mesh, []);
    check(Boolean(state.coat) === pbr, 'Inactive coat layout');
    const names = properties.map(p => p.name);
    check(names.includes('Tint') && names.includes('Opacity') !== pbr, 'Hidden alpha binding');
    check(names.includes('Polish') === (pbr && Boolean(display().inputPorts[3].edge)), 'Hidden roughness binding');
    check(state.lit === (model !== 'unlit') && state.depthWriteEnabled === pbr &&
      state.transparent === (model === 'unlit'), 'Render state');
    check(preview.scene.getLights().length === Number(pbr), 'Preview light lifetime');
  }
  let session = 0;
  async function open(data) {
    const graph = store.graph = new Graph(store, 12, 'Model test', data);
    flushSync(() => root.render(<ShaderEditor key={++session} graph={graph} />));
    await ready();
    check(button('Undo').disabled && !graph.changed, 'Opening recorded a change');
  }
  async function choose(model) {
    if (!settings()) {
      document.querySelector('[aria-label="Display settings"]').click();
      await settle();
    }
    const select = settings();
    select.value = model;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await ready();
    verify(model);
    const flags = [...select.closest('label').parentElement.querySelectorAll('input[type=checkbox]')];
    check(flags.length === 2 && flags.every(f => f.disabled === (model === 'pbr')), 'PBR state locks');
    check(flags[0].checked === (model !== 'pbr') && flags[1].checked === (model === 'pbr'), 'State restoration');
  }
  try {
    await open(descriptor);
    verify('unlit');
    check(!saves.length, 'Implicit save');
    await choose('pbr');
    check(store.graph.changed && !button('Undo').disabled, 'Missing model history');
    const { pixels } = await capture(preview);
    check(pixels.some((v, i) => i % 4 === 0 && v > 20), 'Dark PBR preview');
    button('Undo').click();
    await ready();
    verify('unlit');
    check(button('Undo').disabled && !store.graph.changed, 'Model switch took multiple undo steps');
    button('Redo').click();
    await ready();
    verify('pbr');
    const metallic = port('metallic').parentElement.querySelector('input');
    const source = store.graph.previewSource;
    type(metallic, '0.65');
    metallic.blur();
    await settle();
    const edited = await capture(preview);
    check(edited.pixels.some((v, i) => v !== pixels[i]) && store.graph.previewSource === source,
      'Metallic edit failed to update preview in place');
    check(port('clearCoat').textContent.startsWith('Clear Coat') &&
      port('coatRoughness').textContent.startsWith('Coat Roughness'), 'Coat labels');
    const coverage = port('clearCoat').parentElement.querySelector('input');
    type(coverage, '0.8');
    coverage.blur();
    await ready();
    const coated = await capture(preview);
    check(coated.pixels.some((v, i) => v !== edited.pixels[i]) && store.graph.previewSource === source,
      'Coat did not update the live preview');
    button('Undo').click();
    await ready();
    check(display().inputPorts[6].value.value === 0, 'Coat undo');
    button('Redo').click();
    await ready();
    check(display().inputPorts[6].value.value === 0.8, 'Coat redo');
    const polish = store.graph.graph.fragment.nodes.find(n => n.id === 3).outputPort[0];
    store.graph.link(polish, display().inputPorts[3]);
    await ready();
    verify('pbr');
    store.graph.link(polish, display().inputPorts[4]);
    await ready();
    store.graph.link(polish, display().inputPorts[7]);
    await ready();
    const normal = store.graph.graph.fragment.nodes.find(n => n.id === 5).outputPort[0];
    store.graph.link(normal, display().inputPorts[5]);
    await ready();
    check(store.graph.graph.generateShaderCode(DrawableType.Mesh, [])[3].tangents, 'Missing tangent layout');
    await choose('blinn-phong');
    check(!store.graph.graph.generateShaderCode(DrawableType.Mesh, [])[3].tangents, 'Inactive normal layout');
    check(!polish.connected() && display().inputPorts[3].edge, 'Hidden wire state');
    button('Save').click();
    await until(() => saves.length === 1, 'No save');
    check(saves[0].descriptor.graphDescriptor.fragment.edges.length === 6, 'Lost hidden edge');
    await open(saves[0].descriptor);
    verify('blinn-phong');
    await choose('pbr');
    check(display().inputPorts[2].value.value === 0.65, 'Lost hidden metallic default');
    check(display().inputPorts[3].edge?.output.node.id === 3, 'Lost roughness connection');
    check(display().inputPorts[5].edge?.output.node.type === 'NormalMap', 'Lost normal connection');
    check(display().inputPorts[6].value.value === 0.8 && display().inputPorts[7].value.value === 0.1 &&
      display().inputPorts[7].edge?.output.node.id === 3, 'Lost hidden coat values or connection');
    check(display().inputPorts[4].edge?.output.node.id === 3, 'Lost occlusion connection');
    button('Save').click();
    await until(() => saves.length === 2, 'No PBR save');
    const saved = saves[1].descriptor.graphDescriptor.fragment.nodes.find(n => n.type === 'Display');
    check(saved.settings.model === 'pbr' && !('lit' in saved.settings), 'Conflicting lighting selectors');
    await open(saves[1].descriptor);
    verify('pbr');
    await choose('unlit');
    check(display().inputPorts[1].edge?.output.node.id === 2 && display().inputPorts[1].value.value === 0.6,
      'Lost hidden alpha wire or value');
    check(saves.length === 2, 'Unexpected shader writes');
    await verifyTextureSampling({ open, button, ready, until, saves });
    return 'Shader models, texture sampling, live previews, history and save/reopen passed';
  } finally {
    root.unmount();
    Http.patch = patch;
    const error = await gpu.device.popErrorScope();
    check(!error, error?.message);
  }
};
