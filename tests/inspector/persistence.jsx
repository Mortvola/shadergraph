/* global Event, KeyboardEvent */
import SceneItem from '../../src/Scene/SceneItem';
import Scene from '../../src/Scene/Types/Scene';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import Inspector from '../../src/Inspector/Inspector';
import Playback from '../../src/Animation/Playback';
import { check, finish, settle, type } from './input.mjs';

export async function verifyPersistence({ world, project, view, container, scene, boxes, blue, click, menu }) {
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
    view.render(<SceneItem key={name} treeNode={node} scene={scene} selected level={1} />);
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
  await click('Unassign');
  await saved(scene);
  const unassigned = (await Scene.fromDescriptor(world)).root.sceneObject.components.AnimationPlayer;
  check(!unassigned.clips.get().length && unassigned.autoplay.get() === null, 'Definition kept a stale alias');
  await history(scene, 'undo');
  check(autoplay().value === 'Slide', 'Undo lost the definition autoplay alias');

  await mount(local, playback);
  for (const value of ['', 'Slide']) {
    autoplay().value = value;
    autoplay().dispatchEvent(new Event('change', { bubbles: true }));
    await saved(scene);
  }
  check(blue('Autoplay'), 'Missing local alias before clip removal');
  const before = scene.sceneUndo.length;
  await click('Unassign');
  await saved(scene);
  check(blue('Clips') && !blue('Autoplay') && autoplay().disabled && scene.sceneUndo.length === before + 1,
    'Unassign did not remove the alias in the same step');
  await history(scene, 'undo');
  check(!blue('Clips') && blue('Autoplay') && autoplay().value === 'Slide', 'Undo lost local alias membership');
  await history(scene, 'redo');

  const loaded = await Scene.fromDescriptor(world);
  const edited = selectedBox(loaded);
  const other = boxes(loaded).find(node => node !== edited);
  check(loaded.root.sceneObject.name.get() === 'Main stage' && edited.sceneObject.name.get() === 'Lead box'
    && edited.sceneObject.name.override && other.sceneObject.name.get() === 'Box', 'Reload lost rename isolation');
  const otherPlayer = other.sceneObject.components.AnimationPlayer;
  const player = edited.sceneObject.components.AnimationPlayer;
  check(player.autoplay.get() === 'Slide' && player.effectiveAutoplay === null && !player.autoplay.override
    && otherPlayer.effectiveAutoplay === 'Slide', 'Reload lost autoplay inheritance');
  await mount(edited, new Playback(loaded.root, project.clips));
  check(blue('Clips') && !blue('Autoplay') && autoplay().disabled, 'Reload lost the clip override indicator');
  const selector = container.querySelector('[aria-label="Player clip"]');
  const slide = [...selector.options].find(option => option.textContent === 'Slide');
  check(slide, 'Missing saved Slide clip');
  selector.value = slide.value;
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  await saved(loaded);
  const assigned = selectedBox(await Scene.fromDescriptor(world)).sceneObject.components.AnimationPlayer;
  check(assigned.clips.override && assigned.effectiveAutoplay === 'Slide' && !assigned.autoplay.override,
    'Reassigning the clip lost explicit membership or created an autoplay override');
  await history(loaded, 'undo');
  await menu('Revert Override', 'Clips', loaded);
  check(!blue('Clips') && autoplay().value === 'Slide', 'Revert did not restore inherited clips');
  await history(loaded, 'undo');
  check(blue('Clips') && autoplay().disabled, 'Undo Revert lost the clip override');
  await menu('Apply to Box', 'Clips', loaded);
  check(!blue('Clips') && !otherPlayer.clips.get().length, 'Apply did not propagate the assignment');
  await history(loaded, 'undo');
  check(blue('Clips') && otherPlayer.effectiveAutoplay === 'Slide', 'Undo Apply lost inheritance');
}
