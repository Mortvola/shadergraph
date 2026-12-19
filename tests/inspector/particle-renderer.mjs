/* global DataTransfer, DragEvent */
import { flushSync } from 'react-dom';
import { observable, runInAction } from 'mobx';
import ProjectItem from '../../src/Project/Types/ProjectItem';
import { ProjectItemType } from '../../src/Project/Types/types';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import Material from '../../src/Renderer/Materials/Material';
import { CustomShaderPipelineError } from '../../src/Renderer/Pipelines/PipelineManager';
import { store } from '../../src/State/store';

export function rendererItems() {
  return observable.array([
    new ProjectItem(101, 'Ring', ProjectItemType.Model, null, 11),
    new ProjectItem(102, 'Shard', ProjectItemType.Model, null, 12),
    new ProjectItem(103, 'Smoke', ProjectItemType.Material, null, 21),
    new ProjectItem(104, 'Sparks', ProjectItemType.Material, null, 22),
    new ProjectItem(105, 'Duplicate', ProjectItemType.Model, null, 12),
    new ProjectItem(106, 'Pending', ProjectItemType.Material, null, null),
  ]);
}

// Simulate a failed pipeline, then exercise the real material cache and its
// in-place replacement of the fallback with an unchanged shader descriptor.
async function verifyFallback({ click, check, aria, settle }) {
  const create = Material.create;
  const getItem = materialManager.getItem;
  let replaced = false;
  let attempts = 0;
  try {
    materialManager.getItem = async () => undefined;
    Material.create = async () => {
      if (++attempts === 1) throw new CustomShaderPipelineError(new Error('Test compile failure'));
      return { pipeline: { settings: { tangents: false } }, replaceFallback() { replaced = true; } };
    };
    await materialManager.get(21, 'mesh', []);
    await settle();
    check(materialManager.getRenderError(21), 'Missing fallback diagnostic');
    await click(aria('Retry Material'));
    check(replaced && attempts === 3 && !aria('Retry Material') && !materialManager.getRenderError(21),
      'Retry reused a cached fallback');
  } finally {
    Material.create = create;
    materialManager.getItem = getItem;
    materialManager.materials.delete('21');
  }
}

export async function verifyParticleRenderer({
  items, scene, server, first, second, control, blue, check, settle, click, history, menu, choose, settings, save, aria,
}) {
  if (settings('Renderer').getAttribute('aria-expanded') === 'false') await click(settings('Renderer'));
  const [ring, shard, smoke, sparks] = items;
  const runtime = first.particleRuntime;
  const renderer = node => node.sceneObject.components.ParticleSystem.renderer;
  const caption = name => control(name).selectedOptions[0].textContent;
  const drop = (target, item, expected, mime = 'application/project-item') => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData(mime, String(item.id));
    store.draggingItem = item;
    try {
      const send = type => target.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
      check(!send('dragover') === expected, 'Unexpected drop acceptance for ' + item.name);
      send('drop');
    } finally {
      store.draggingItem = null;
    }
  };

  check(caption('Mesh') === 'Ring' && caption('Material') === 'Smoke'
    && control('Mesh').options.length === 3 && control('Material').options.length === 3, 'Asset choices');
  runInAction(() => { items.remove(ring); items.remove(smoke); });
  await settle();
  check(caption('Mesh') === 'Missing Mesh #11' && runtime.assets.geometry === 11, 'Missing mesh erased assignment');
  check(caption('Material') === 'Missing Material #21' && runtime.assets.materialId === 21,
    'Missing material erased assignment');
  runInAction(() => { items.push(ring, smoke); });
  await settle();
  const before = server.writes.length;
  const prior = scene.undoSceneLabel;
  const original = runtime.assets;
  drop(control('Mesh'), sparks, false);
  drop(control('Material'), shard, false);
  drop(control('Mesh'), shard, false, 'text/plain');
  drop(control('Mesh'), { ...shard, itemId: 999 }, false);
  drop(control('Mesh'), ring, true);
  await save();
  check(runtime.assets === original && !blue('Mesh'), 'Unchanged assignment reloaded');
  for (const [label, item] of [['Mesh', ring], ['Material', smoke]]) {
    for (const useButton of [true, false]) {
      const assets = runtime.assets;
      runtime.reportFailure({ kind: label.toLowerCase(), message: 'Failed ' + label });
      await settle();
      const retry = aria('Retry ' + label);
      check(retry?.closest('[role=alert]').textContent.includes('Failed ' + label), 'Missing load error');
      if (useButton) await click(retry);
      else drop(control(label).labels[0], item, true);
      await save();
      check(runtime.assets !== assets && !aria('Retry ' + label) && !blue(label), label + ' retry');
    }
  }
  await verifyFallback({ click, check, aria, settle });
  check(server.writes.length === before && scene.undoSceneLabel === prior && !blue('Material') && !blue('Mesh'),
    'Asset retry or invalid drop saved an edit');

  drop(control('Mesh').labels[0], shard, true);
  await save();
  drop(control('Material'), sparks, true);
  await save();
  check(blue('Mesh') && blue('Material') && runtime.assets.geometry === 12 && runtime.assets.materialId === 22
    && server.writes.length === before + 2, 'Valid asset drops');
  await choose('Render Alignment', 'Local');
  await choose('Render Mode', 'Vertical Billboard');
  check(!control('Mesh') && renderer(first).meshId.get() === 12 && blue('Render Mode')
    && blue('Render Alignment') && runtime.assets.geometry === 'billboard', 'Hidden mesh or mode override');
  await history('undo');
  check(caption('Mesh') === 'Shard' && !blue('Render Mode'), 'Mesh lost after mode undo');
  await history('redo');
  await history('undo');
  const reloaded = (await server.load()).root.children[0].children[0];
  check(renderer(reloaded).meshId.get() === 12 && renderer(reloaded).materialId.get() === 22
    && renderer(reloaded).renderAlignment.get() === 'Local', 'Renderer placement reload');
  await menu('Mesh', 'Apply to Lamp');
  check(!blue('Mesh') && blue('Material') && blue('Render Alignment') && renderer(second).meshId.get() === 12
    && renderer(second).materialId.get() === 21, 'Mesh apply changed other fields');
  await history('undo');
  await menu('Material', 'Revert Override');
  check(caption('Material') === 'Smoke' && blue('Mesh') && !blue('Material'), 'Material revert');
  const writes = server.writes.length;
  let undo;
  flushSync(() => { undo = scene.stepSceneHistory('undo'); });
  check(['Mesh', 'Material', 'Render Mode', 'Render Alignment'].every(name => control(name).disabled),
    'Renderer controls unlocked during history');
  drop(control('Mesh'), ring, false);
  await undo;
  await save();
  check(server.writes.length === writes + 1 && caption('Mesh') === 'Shard'
    && caption('Material') === 'Sparks', 'Drop during history changed assignment');
  await menu('Render Alignment', 'Revert Override');
  check(control('Render Alignment').value === 'View' && blue('Mesh') && blue('Material'),
    'Reverting alignment changed asset overrides');
}
