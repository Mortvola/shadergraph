/* global Event, KeyboardEvent, MouseEvent, getComputedStyle */
import SceneItem from '../../src/Scene/SceneItem';
import Scene from '../../src/Scene/Types/Scene';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import Inspector from '../../src/Inspector/Inspector';
import Playback from '../../src/Animation/Playback';
import { check, finish, settle, type } from './input.mjs';

export async function verifyPersistence({ world, project, view, container, scene, boxes, blue, menu }) {
  const [local, sibling] = boxes(scene);
  const rigId = local.parent.actualNodeId;
  const selectedBox = current => boxes(current).find(node => node.parent.actualNodeId === rigId);
  async function saved(current) {
    await current.pendingSaves;
    await settle();
    check(!current.saveErrors.size, [...current.saveErrors.values()].join(', '));
  }
  async function history(current, direction) {
    await current.stepSceneHistory(direction);
    await saved(current);
  }
  async function rename(node, name) {
    view.render(<SceneItem key={name} treeNode={node} scene={scene} selected level={node.parent ? 3 : 1} />);
    await settle();
    const row = container.querySelector('[tabindex="0"]');
    const original = node.sceneObject.name.get();
    const before = scene.sceneUndo.length;
    async function edit(value, key) {
      row.focus();
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await settle();
      const input = row.querySelector('input');
      check(input, 'Enter did not start a hierarchy rename');
      type(input, value);
      await finish(input, key);
      await saved(scene);
    }
    await edit('Cancelled', 'Escape');
    check(row.textContent.trim() === original && scene.sceneUndo.length === before, 'Escape persisted a rename');
    await edit('  ' + name + '  ', 'Enter');
    check(row.textContent.trim() === name && scene.sceneUndo.length === before + 1, 'Rename lost its history step');
    await history(scene, 'undo');
    check(row.textContent.trim() === original, 'Undo did not refresh the hierarchy row');
    await history(scene, 'redo');
    check(row.textContent.trim() === name, 'Redo did not refresh the hierarchy row');
    row.style.width = '72px';
    const label = row.querySelector('span');
    const css = getComputedStyle(label);
    check(css.whiteSpace === 'nowrap' && css.textOverflow === 'ellipsis' && css.overflow === 'hidden'
      && label.scrollWidth > label.clientWidth && row.scrollWidth === row.clientWidth, 'Expected elided scene name');
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    check(row.title === name, 'Missing full scene name on hover');
    row.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    row.style.width = '';
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    check(!row.title, 'Unexpected scene name tooltip after widening the row');
  }
  await rename(scene.root, 'Main stage');
  await rename(local, 'Lead box');
  check(sibling.sceneObject.name.get() === 'Box', 'Rename changed a sibling');
  const playback = new Playback(scene.root, project.clips);
  async function mount(node, player) {
    view.render(<AnimationDock project={project} node={node} playback={player} open={false} viewport={null}>
      <Inspector selectedNode={node} />
    </AnimationDock>);
    await settle();
  }
  const autoplay = () => container.querySelector('[aria-label="Autoplay"]');
  await mount(scene.root, playback);
  const id = scene.root.animationPlayerRuntime.autoplay;
  async function change(value) {
    autoplay().value = String(value);
    autoplay().dispatchEvent(new Event('change', { bubbles: true }));
    await saved(scene);
  }
  await change('');
  const definition = (await Scene.fromDescriptor(world)).root.sceneObject.components.AnimationPlayer;
  check(definition.autoplay.get() === null, 'Definition retained autoplay');
  await history(scene, 'undo');
  check(autoplay().value === String(id), 'Undo lost the definition autoplay clip');

  await mount(local, playback);
  const before = scene.sceneUndo.length;
  await change('');
  check(blue('Autoplay') && scene.sceneUndo.length === before + 1, 'Off must be an explicit override');
  await history(scene, 'undo');
  check(!blue('Autoplay') && autoplay().value === String(id), 'Undo lost inherited autoplay');
  await history(scene, 'redo');

  const loaded = await Scene.fromDescriptor(world);
  const edited = selectedBox(loaded);
  const other = boxes(loaded).find(node => node !== edited);
  check(loaded.root.sceneObject.name.get() === 'Main stage' && edited.sceneObject.name.get() === 'Lead box'
    && edited.sceneObject.name.override && other.sceneObject.name.get() === 'Box', 'Reload lost rename isolation');
  const otherPlayer = other.sceneObject.components.AnimationPlayer;
  const player = edited.sceneObject.components.AnimationPlayer;
  check(player.autoplay.get() === null && player.autoplay.override && otherPlayer.autoplay.get() === id,
    'Reload lost autoplay inheritance');
  await mount(edited, new Playback(loaded.root, project.clips));
  check(blue('Autoplay') && autoplay().value === '', 'Reload lost the Off override');
  const selector = container.querySelector('[aria-label="Player clip"]');
  const count = loaded.sceneUndo.length;
  selector.value = String(id);
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  await saved(loaded);
  check(loaded.sceneUndo.length === count && autoplay().value === '' && player.previewClipId === id,
    'Previewing a saved clip changed autoplay or scene history');
  await menu('Revert Override', 'Autoplay', loaded);
  check(!blue('Autoplay') && autoplay().value === String(id), 'Revert did not restore inherited autoplay');
  await history(loaded, 'undo');
  check(blue('Autoplay') && autoplay().value === '', 'Undo Revert lost the override');
  await menu('Apply to Box', 'Autoplay', loaded);
  check(!blue('Autoplay') && otherPlayer.autoplay.get() === null, 'Apply did not propagate Off');
  await history(loaded, 'undo');
  check(blue('Autoplay') && otherPlayer.autoplay.get() === id, 'Undo Apply lost inheritance');
}
