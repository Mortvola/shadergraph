/* global window, AbortController, performance, setTimeout */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SceneSettings from '../../src/Scene/SceneSettings';
import Folder from '../../src/Project/Types/Folder';
import SceneProjectItem from '../../src/Project/Types/SceneProjectItem';
import Http from '../../src/Http/src';
import { runInAction } from 'mobx';
import { store } from '../../src/State/store';
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import ModifierNode from '../../src/Scene/Types/ModifierNode';
import { lightingRecord } from '../../src/Scene/IndirectStorage';
import { gpu } from '../../src/Renderer/Gpu';
import { createViewport, waitForMeshes } from '../performance/room-fixture.mjs';
import { check } from '../inspector/input.mjs';

const wait = () => new Promise(resolve => setTimeout(resolve,5));
window.verifyManagement = async () => {
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  device.pushErrorScope('validation');
  canvas.width = 160;
  canvas.height = 120;
  renderer.setViewportPixelSize(160,120);
  store.project = { projectId: 11 };
  const scene = store.scene = new Scene(123);
  const nodes = [];
  function add(components,instance) {
    const id = instance ? 10 : nodes.length+1;
    const object = SceneObject.fromDescriptor({ id, name: 'Object', components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id,instance ? 500 : scene.id,object,scene);
    if (instance) node.modifierNode = new ModifierNode({ id: instance, sceneId: scene.id, rootNodeId: id,
      rootSceneId: 500, modifications: [] });
    nodes[0]?.addNode(node);
    nodes.push(node);
    return node;
  }
  const root = add({ Transform: {} });
  const wall = add({ Transform: { static: true, scale: [2,2,0.1] }, Cube: {} },21);
  const floor = add({ Transform: { static: true, translate: [0,-1,1] }, Cube: {} },22);
  const movable = add({ Transform: {}, Cube: {} });
  const lamp = add({ Transform: { static: true, translate: [0,0,1] }, Light: { lightType: 'point' } });
  const fill = add({ Transform: {}, Light: { lightType: 'point' } });
  const camera = add({ Transform: {}, Camera: {} });
  runInAction(() => {
    scene.root = root;
    scene.rootStack = [root];
    scene.indexSubtree(root,true);
    scene.objects.set(root.sceneObject.id,{ descriptor: { name: 'Root' }, components: new Map([['Transform',{}]]) });
  });
  const draw = async () => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    await device.queue.onSubmittedWorkDone();
  };
  let runtime;
  const until = async status => {
    const start = performance.now();
    while (runtime.status !== status) {
      check(performance.now()-start < 5000 && (runtime.status !== 'Failed' || status === 'Failed'),
        'Expected ' + status + ', saw ' + runtime.status + ' ' + runtime.error);
      await wait();
      await draw();
    }
  };
  const open = async status => {
    scene.renderScene();
    runtime = scene.indirectRuntime;
    await draw();
    await until(status);
  };
  const key = '11/123';
  const record = value => lightingRecord(key,new AbortController().signal,value);
  const edit = async (node,updates) => {
    node.sceneObject.updateComponent('Transform',updates,false);
    await wait();
    await draw();
  };
  const panel = window.document.createElement('div');
  const ui = createRoot(panel);
  const patch = Http.patch, remove = Http.delete;
  try {
    await waitForMeshes([wall,floor,movable],performance.now());
    await open('Missing');
    flushSync(() => ui.render(createElement(SceneSettings, { scene })));
    const settings = () => flushSync(() => panel.querySelector('[aria-label="Scene Settings"]').click());
    const dialog = () => window.document.querySelector('.modal');
    const click = text => {
      const button = [...dialog().querySelectorAll('button')].find(b => b.textContent === text);
      check(button && !button.disabled, 'Missing control ' + text);
      flushSync(() => button.click());
    };
    settings();
    click('Bake');
    click('Close');
    check(!dialog(), 'Settings stayed open during bake');
    await until('Ready');
    settings();
    check(dialog().textContent.includes('Rebake') && dialog().textContent.includes('Clear bake'),
      'Missing ready controls');
    const first = renderer.indirectLighting;
    check(first && runtime.progress === 1 && !scene.sceneUndo.length,'Missing result or unexpected history');
    const saved = await record();
    check(saved.quality === 'Preview' && saved.levels.length === 3,'Missing atlas');
    const preset = (id, node) => ({ id, name: id, version: 1, lights: [{
      id: 'lamp', target: { instancePath: [], nodeId: node.id }, enabled: false, lightingMode: 'Legacy',
      lightType: 'point', intensity: 1, temperatureK: 3000, useTemperature: false, color: [1,1,1,1],
    }] });
    runInAction(() => {
      scene.presetState = {
        lightingPresets: [preset('Fixed', lamp), preset('Movable', fill)], lightingPresetsRevision: 1,
      };
    });
    await wait();
    const select = dialog().querySelector('#lighting-preview');
    const choose = async name => {
      select.value = name;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
      await draw();
      await wait();
    };
    await choose('Fixed');
    check(runtime.status === 'Stale' && runtime.blocked && dialog().textContent.includes('Baked bounce suspended')
      && !renderer.scene.getLights().includes(lamp.lightDrawable), 'Static light preview retained stale bounce');
    await runtime.bake('Full');
    await choose('Movable');
    check(runtime.status === 'Ready' && renderer.indirectLighting === first && !fill.lightDrawable.enabled
      && lamp.lightDrawable.enabled, 'Movable light preview invalidated static bounce');
    click('Exit preview');
    await draw();
    check(!scene.lightingPreview.activeId && fill.lightDrawable.enabled && !runtime.blocked
      && saved.checksum === (await record()).checksum && !scene.sceneUndo.length, 'Preview changed saved lighting');
    click('Close');
    const pending = runtime.bake('Full');
    runtime.cancel();
    await pending;
    check(runtime.status === 'Ready' && first === renderer.indirectLighting
      && saved.checksum === (await record()).checksum,'Cancel replaced previous result');
    await edit(movable,{ translate: [1,2,3] });
    camera.sceneObject.updateComponent('Camera',{ exposureEV: 1 },false);
    wall.sceneObject.updateComponent('Cube',{ castShadows: false },false);
    await draw();
    check(first === renderer.indirectLighting,'Independent edit invalidated bake');
    lamp.lightRuntime.temperatureK = 4000;
    await draw();
    check(runtime.status === 'Stale','Live light not detected');
    lamp.resetRuntime();
    await draw();
    check(runtime.status === 'Ready','Light reset lost bake');
    wall.transformRuntime.translateBy(1,0,0);
    await draw();
    check(runtime.status === 'Stale','Live movement not detected');
    wall.resetRuntime();
    await draw();
    check(runtime.status === 'Ready' && first === renderer.indirectLighting,'Runtime reset lost bake');
    await edit(wall,{ translate: [1,0,0] });
    check(runtime.status === 'Stale' && !renderer.indirectLighting,'Prefab edit retained bake');
    await edit(wall,{ translate: [0,0,0] });
    await until('Ready');
    // Exercise the real command, history and inherited propagation paths with a
    // local echo of the component property endpoint.
    Http.patch = async (path,body) => {
      check(path.endsWith('/Transform/property'), 'Unexpected server write ' + path);
      return { ok: true, body: async () => body.value ? { translate: body.value.value } : {} };
    };
    check(await scene.commitTransform(root,{ translate: [0,0,0.25] }), 'Transform command failed');
    await until('Stale');
    await scene.stepSceneHistory('undo');
    await until('Ready');
    check(scene.canRedoScene, 'Restoring a bake consumed redo');
    Http.patch = patch;
    scene.removeScene();
    check(!renderer.indirectLighting,'Scene close leaked result');
    await open('Ready');
    check(renderer.indirectLighting,'Reopen lost result');
    for (const field of ['enabled','static']) {
      await edit(floor,{ [field]: false });
      check(runtime.status === 'Stale' && !renderer.indirectLighting,'Ignored ' + field);
      await edit(floor,{ [field]: true });
      await until('Ready');
    }
    const temperatureK = lamp.lightRuntime.temperatureK;
    lamp.sceneObject.updateComponent('Light',{ temperatureK: 3000 },false);
    await until('Stale');
    lamp.sceneObject.updateComponent('Light',{ temperatureK },false);
    await until('Ready');
    const duplicate = add({ Transform: { static: true }, Cube: {} },23);
    await waitForMeshes([duplicate],performance.now());
    await until('Stale');
    root.removeNode(duplicate);
    await until('Ready');
    const interrupted = runtime.bake('Full');
    await edit(root,{ translate: [0,0,1] });
    await interrupted;
    check(runtime.status === 'Stale' && saved.checksum === (await record()).checksum,'Stale result published');
    await edit(root,{ translate: [0,0,0] });
    await until('Ready');
    await runtime.bake('Full');
    await until('Ready');
    check((await record()).quality === 'Full','Rebake not saved');
    scene.removeScene();
    await record({ ...saved,version: 99 });
    await open('Failed');
    check(!renderer.indirectLighting,'Loaded incompatible version');
    scene.removeScene();
    saved.levels[0][0] = NaN;
    await record(saved);
    await open('Failed');
    check(!renderer.indirectLighting,'Loaded corrupt data');
    await runtime.clear();
    check(runtime.status === 'Missing' && !await record(),'Clear left saved data');
    scene.removeScene();
    await open('Missing');
    const folder = new Folder(1,'Test',null,store.project);
    const item = new SceneProjectItem(2,'Duplicate',folder,124);
    folder.addItem(item);
    await lightingRecord('11/124',new AbortController().signal,saved);
    Http.delete = async () => ({ ok: true });
    await item.delete();
    check(!await lightingRecord('11/124',new AbortController().signal), 'Deleted scene left data');
    return 'Indirect bake management passed';
  } finally {
    Http.patch = patch;
    Http.delete = remove;
    ui.unmount();
    scene.removeScene();
    renderer.clearCanvas(canvas);
    const error = await device.popErrorScope();
    check(!error,error?.message);
  }
};
