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
  const control = text => Array.from(container.querySelectorAll('label'))
    .find(label => label.textContent === text)?.control;
  const select = () => control('HDR asset');
  const background = () => control('Background');
  const brightness = () => control('Background Intensity');
  const choose = (element, value) => {
    check(element && !element.disabled, 'Expected an editable selector');
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };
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
    check(select()?.disabled && background()?.disabled && input(0).disabled, 'Inactive scene editable');
    await show(entry);
    check(!select().disabled && select().value === '' && undo().disabled, 'Incorrect initial settings');
    check(control('Lighting Intensity') === input(0) && background().value === 'Default' && !brightness(),
      'Incorrect initial background controls');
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
    choose(select(), String(assetId));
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
    await show(entry);
    find('[aria-label="Clear environment"]').click();
    await saved();
    const before = writes;
    choose(background(), 'Environment');
    await saved();
    check(writes === before + 1 && brightness()?.value === '1' &&
      find('[role=status]')?.textContent.includes('assign an HDR asset'), 'Missing unassigned fallback');
    type(brightness(), '3', '-1');
    await finish(brightness());
    type(brightness(), '4');
    await finish(brightness(), 'Escape');
    check(writes === before + 1 && brightness().value === '1', 'Invalid or cancelled brightness persisted');
    type(brightness(), '0', '0.5');
    await settle();
    check(scene.environmentPreview.backgroundIntensity === 0.5 && scene.environment.backgroundIntensity === 1 &&
      writes === before + 1, 'Brightness draft escaped');
    await finish(brightness());
    await saved();
    check(writes === before + 2 && scene.environment.backgroundIntensity === 0.5, 'Typing did not group edits');
    const scrub = brightness().labels[0];
    scrub.setPointerCapture = () => {};
    const move = (name, x) => scrub.dispatchEvent(new PointerEvent(name,
      { pointerId: 2, clientX: x, bubbles: true, isPrimary: true }));
    move('pointerdown', 100);
    move('pointermove', 0);
    await settle();
    check(brightness().value === '0', 'Brightness drag did not clamp at zero');
    move('pointercancel', 0);
    await settle();
    check(brightness().value === '0.5' && writes === before + 2, 'Cancelled drag persisted');
    move('pointerdown', 0);
    move('pointermove', 10);
    move('pointermove', 25);
    move('pointerup', 25);
    await saved();
    check(writes === before + 3 && brightness().value === '0.75', 'Brightness drag did not group edits');
    undo().click();
    await saved();
    check(brightness().value === '0.5', 'Brightness undo failed');
    redo().click();
    await saved();
    choose(background(), 'Default');
    await saved();
    check(!brightness() && scene.environment.backgroundIntensity === 0.75, 'Hiding brightness lost its value');
    undo().click();
    await saved();
    check(background().value === 'Environment' && brightness()?.value === '0.75', 'Mode undo failed');
    choose(select(), String(assetId));
    await saved();
    check(!find('[role=status]') && brightness().value === '0.75' && input(0).value === '0',
      'Asset assignment changed brightness or lighting');
    const reopened = new Project();
    await reopened.open(projectId);
    const loaded = await reopened.getItemByItemId(sceneId, 'scene').getItem();
    check(loaded.environment.assetId === assetId && loaded.environment.rotation === -Math.PI / 2 &&
      loaded.environment.backgroundMode === 'Environment' && loaded.environment.backgroundIntensity === 0.75 &&
      loaded.environment.intensity === 0 && !downloads, 'Reopen lost settings or downloaded HDR');
    reopened.releaseScenes();
  } finally {
    window.fetch = fetch;
    root.unmount();
    project.releaseScenes();
    container.remove();
  }
};
