/* global window, document, Event, PointerEvent, Response */
import { createRoot } from 'react-dom/client';
import { runInAction } from 'mobx';
import Project from '../../src/Project/Types/Project';
import Inspector from '../../src/Inspector/Inspector';
import SceneToolbar from '../../src/Scene/SceneToolbar';
import { store } from '../../src/State/store';
import { check, finish, settle, type } from './input.mjs';

window.verifySceneEnvironment = async (projectId, sceneId, assetId) => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const project = store.project = new Project();
  await project.open(projectId);
  const entry = project.getItemByItemId(sceneId, 'scene');
  const scene = store.scene = await entry.getItem();
  const other = project.getAllItemsOfType('scene').find(item => item !== entry);
  await other.getItem();
  const fetch = window.fetch;
  let reject = false;
  let writes = 0;
  let downloads = 0;
  window.fetch = (url, options) => {
    if (url.endsWith('/file')) downloads++;
    if (options?.method === 'PATCH') {
      writes++;
      check(url === '/api/scenes/' + sceneId + '/environment', 'Wrong target');
      if (reject) return Promise.resolve(new Response('{"message":"Rejected edit"}',
        { status: 409, headers: { 'Content-Type': 'application/json' } }));
    }
    return fetch(url, options);
  };
  const find = selector => container.querySelector(selector);
  const select = () => find('select');
  const input = i => container.querySelectorAll('input')[i];
  const undo = () => find('button[aria-label^="Undo"]');
  const redo = () => find('button[aria-label^="Redo"]');
  const show = async item => {
    root.render(<><SceneToolbar scene={scene} /><Inspector selectedItem={item} /></>);
    await settle();
  };
  const saved = async () => {
    await scene.pendingSaves;
    await settle();
    check(!scene.saveErrors.size, [...scene.saveErrors.values()].join());
  };
  try {
    await show(other);
    check(select()?.disabled && input(0).disabled, 'Inactive scene editable');
    await show(entry);
    check(!select().disabled && select().value === '' && undo().disabled, 'Incorrect initial settings');
    type(input(0), '2', '2.5');
    await settle();
    check(!undo().disabled && redo().disabled && !writes && scene.environment.intensity === 1,
      'Draft availability or premature persistence');
    undo().click();
    await saved();
    check(writes === 2 && scene.environment.intensity === 1 && !redo().disabled, 'Focused undo failed');
    redo().click();
    await saved();
    check(scene.environment.intensity === 2.5 && writes === 3, 'Redo failed');
    type(input(0), '3', '-1');
    await finish(input(0));
    type(input(0), '4');
    await finish(input(0), 'Escape');
    check(writes === 3 && input(0).value === '2.5', 'Invalid or cancelled edit persisted');
    select().value = String(assetId);
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await saved();
    check(scene.environment.assetId === assetId, 'Missing environment assignment');
    type(input(1), '-90');
    await finish(input(1));
    await saved();
    check(scene.environment.rotation === -Math.PI / 2, 'Rotation was not saved in radians');
    const label = input(1).labels[0];
    label.setPointerCapture = () => {};
    const pointer = (name, x) => label.dispatchEvent(new PointerEvent(name,
      { pointerId: 1, clientX: x, bubbles: true, isPrimary: true }));
    pointer('pointerdown', 0);
    pointer('pointermove', 10);
    pointer('pointermove', 90);
    await settle();
    check(writes === 5 && input(1).value === '0', 'Drag preview failed');
    pointer('pointerup', 90);
    await saved();
    check(writes === 6 && scene.environment.rotation === 0, 'Drag did not group edits');
    undo().click();
    await saved();
    check(scene.environment.rotation === -Math.PI / 2, 'Undo drag failed');

    const asset = project.getItemByItemId(assetId, 'environment');
    const folder = asset.parent;
    runInAction(() => { folder.items = folder.items.filter(item => item !== asset); });
    await settle();
    check(find('[role=alert]') && select().value === String(assetId), 'Missing reference silently cleared');
    find('[aria-label="Clear environment"]').click();
    await saved();
    check(scene.environment.assetId === null && scene.environment.intensity === 2.5 &&
      scene.environment.rotation === -Math.PI / 2, 'Clear lost numeric settings');
    folder.addItem(asset);
    undo().click();
    await saved();
    check(scene.environment.assetId === assetId && !redo().disabled, 'Failed to undo clear');

    reject = true;
    type(input(0), '7');
    await scene.stepSceneHistory('undo');
    await settle();
    check(scene.saveErrors.has('environment:intensity') && scene.environment.intensity === 2.5 &&
      scene.environment.assetId === assetId && !redo().disabled, 'Failed edit damaged history');
    reject = false;
    type(input(0), '0');
    await show(null);
    await saved();
    check(scene.environment.intensity === 0 && scene.environmentRevision === 10, 'Unmount lost edit');
    const reopened = new Project();
    await reopened.open(projectId);
    const loaded = await reopened.getItemByItemId(sceneId, 'scene').getItem();
    check(loaded.environment.assetId === assetId && loaded.environment.rotation === -Math.PI / 2 &&
      loaded.environment.intensity === 0 && !downloads, 'Reopen lost settings or downloaded HDR');
    reopened.releaseScenes();
  } finally {
    window.fetch = fetch;
    root.unmount();
    project.releaseScenes();
    container.remove();
  }
};
