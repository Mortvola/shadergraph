/* global window, document */
import { createRoot } from 'react-dom/client';
import { store } from '../../src/State/store';
import Project from '../../src/Project/Types/Project';
import { lightProperties } from '../../src/Properties/Components';
import { lightTarget } from '../../src/Properties/Editing';
import ScenePanel from '../../src/Scene/Scene';
import Renderer from '../../src/Renderer/Renderer';
import { check, settle, type } from './input.mjs';

window.verifyLightingPresets = async (projectId, sceneId, otherId) => {
  const project = store.project = new Project();
  await project.open(projectId);
  const scene = store.scene = await project.getItemByItemId(sceneId, 'scene').getItem();
  const other = await project.getItemByItemId(otherId, 'scene').getItem();
  store.mainView = await Renderer.create();
  await scene.setComponentPresence(scene.root, 'Light', lightProperties.decode());
  const light = scene.root.sceneObject.components.Light;
  const ui = createRoot(document.body.appendChild(document.createElement('div')));
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label);
  const click = async label => {
    const target = button(label);
    check(target && !target.disabled, 'Unavailable ' + label + ' · ' + document.body.innerText);
    target.click();
    await settle();
    await scene.pendingSaves;
    await settle();
    check(!scene.saveErrors.size, [...scene.saveErrors.values()].join(' '));
  };
  const name = async text => {
    type(document.querySelector('.modal input:not([type=checkbox])'), text);
    await settle();
  };
  const open = 'Lighting presets…';
  const settings = async () => {
    const buttons = document.querySelectorAll('button[aria-label="Scene Settings"]');
    check(buttons.length === 1 && !button(open) && !document.querySelector('[aria-label="Bake quality"]'),
      'Expected one settings button and no inline lighting controls');
    buttons[0].click();
    await settle();
    check(document.querySelectorAll('.modal [aria-label="Bake quality"]').length === 1, 'Expected one bake panel');
    check([...document.querySelectorAll('.modal button')].filter(b => b.textContent === open).length === 1,
      'Expected one lighting presets button');
  };
  const manage = async () => {
    await settings();
    await click(open);
    check(document.querySelectorAll('.modal').length === 1, 'Preset editor stacked another dialog');
  };
  try {
    for (const current of [other, scene, other, scene]) {
      store.scene.removeScene();
      store.scene = current;
      current.renderScene();
      ui.render(<ScenePanel scene={current} />);
      await settle();
    }
    await manage();
    await name('Evening');
    check(button('Save preset').disabled, 'Empty preset allowed');
    await click('Select all');
    await click('Save preset');
    const initial = scene.lightingPresets[0];
    check(initial.name === 'Evening' && initial.lights.length === 1, 'Create failed');
    await click('Duplicate');
    await name('evening');
    check(button('Save preset').disabled, 'Duplicate name allowed');
    await name('Morning');
    await click('Save preset');
    const copy = scene.lightingPresets[1];
    check(copy.id !== initial.id, 'Duplicate reused ID');
    await click('Rename');
    await name('Dawn');
    await click('Save preset');
    check(scene.lightingPresets[1].id === copy.id && scene.lightingPresets[1].name === 'Dawn', 'Rename failed');
    await click('Preview');
    check(scene.lightingPreview.activeId === copy.id, 'Wrong preset previewed');
    await settings();
    check(document.querySelector('#lighting-preview').value === copy.id, 'Preview lost on reopen');
    await click('Exit preview');
    await click('Close');
    scene.setComponentProperty(scene.root, lightTarget(light, 'color'), [0.6,0.2,0.1,1]);
    await scene.pendingSaves;
    scene.lightingPreview.start(initial.id);
    await settle();
    await manage();
    await click('Update from Scene');
    await click('Update preset');
    const updated = scene.lightingPresets[0].lights[0];
    check(updated.id === initial.lights[0].id && updated.color[0] === 0.6 && !scene.lightingPreview.activeId,
      'Update captured preview values or changed entry identity');
    await click('Back to settings');
    check(document.querySelector('[aria-label="Bake quality"]'), 'Missing bake controls after managing presets');
    await click('Close');
    scene.lightingPreview.start(copy.id);
    await settle();
    await manage();
    await click('Apply to Scene');
    check(light.color[0] === 1 && !scene.lightingPreview.activeId, 'Apply failed');
    await scene.stepSceneHistory('undo');
    check(light.color[0] === 0.6, 'Apply undo failed');
    await manage();
    await click('Update from Scene');
    document.querySelectorAll('.modal input[type=checkbox]')[1].click();
    await settle();
    await click('Update preset');
    check(button('Apply to Scene').disabled && document.body.innerText.includes('enablement'), 'Unsupported apply');
    await click('Delete');
    await click('Delete preset');
    check(scene.lightingPresets.length === 1 && light.color[0] === 0.6, 'Deletion changed a scene light');
    await scene.stepSceneHistory('undo');
    check(scene.lightingPresets.length === 2, 'Delete undo failed');
  } finally {
    ui.unmount();
    project.releaseScenes(scene);
  }
};
