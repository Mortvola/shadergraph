/* global document */
import SceneToolbar from '../../src/Scene/SceneToolbar';
import Inspector from '../../src/Inspector/Inspector';
import Scene from '../../src/Scene/Types/Scene';
import { check, settle, type, finish } from './input.mjs';

export async function verifyMeshInspector({ world, legacyBox, view, click, label }) {
  const scene = await Scene.fromDescriptor(world);
  const item = name => [...document.querySelectorAll('div')].find(el => el.textContent === name);
  async function saved() {
    await scene.pendingSaves;
    await settle();
    check(!scene.saveErrors.size, 'Mesh save failed ' + [...scene.saveErrors.values()].join());
  }
  const legacy = await Scene.fromDescriptor(legacyBox);
  view.render(<Inspector selectedNode={legacy.root} />);
  await settle();
  await click('Add Component');
  check(item('Mesh')?.getAttribute('aria-disabled') === 'true', 'Legacy Cube allowed a second shape');
  view.render(null);
  await settle();
  legacy.dispose();
  view.render(<SceneToolbar scene={scene} />);
  await settle();
  await click('Add scene item');
  check(item('Create Box') && !item('Create cube'), 'Unexpected box creation menu');
  item('Create Box').click();
  await saved();
  const box = scene.selectedNode;
  check(box?.meshRuntime && box.parent === scene.root && !box.cubeRuntime, 'Box creation or selection failed');
  view.render(<Inspector selectedNode={box} />);
  await settle();
  const control = name => label(name)?.control;
  const edit = async (name, value) => {
    const input = control(name);
    type(input, value);
    await finish(input);
    await saved();
  };
  check(control('Bevel Segments')?.disabled && control('Bevel Segments').value === '3'
    && control('Material').selectedOptions[0].textContent === 'Default lit', 'Incorrect Mesh defaults');
  await edit('Width', '4');
  await edit('Height', '0.5');
  await edit('Depth', '2');
  await edit('Bevel Radius', '0.75');
  check(control('Bevel Radius').value === '0.75' && document.body.textContent.includes(
    'Effective radius: 0.25. Limited by height.'), 'Constrained radius missing');
  await edit('Bevel Segments', '6');
  await edit('Bevel Radius', '0');
  check(control('Bevel Segments').disabled && control('Bevel Segments').value === '6', 'Flat box lost detail');
  await edit('Bevel Radius', '0.75');
  const surface = box.meshDrawable;
  for (const [name, draft, reason] of [
    ['Width', '0', 'positive'], ['Width', '1x', 'finite'], ['Bevel Segments', '1.5', '1 to 64'],
    ['Bevel Radius', '0.0000001', 'precision'],
  ]) {
    const input = control(name);
    type(input, '2', draft);
    await settle();
    check(document.querySelector('[role="alert"]')?.textContent.includes(reason), 'Missing error for ' + draft);
    await finish(input);
    await saved();
    check(box.meshDrawable === surface && !document.querySelector('[role="alert"]'), 'Invalid mesh committed');
  }
  await edit('Height', '3');
  control('Cast Shadows').click();
  await saved();
  const reopened = await Scene.fromDescriptor(world);
  const runtime = reopened.root.children.find(child => child.meshRuntime)?.meshRuntime;
  const shape = runtime?.geometry;
  check(shape?.width === 4 && shape.height === 3 && shape.depth === 2 && shape.bevelRadius === 0.75
    && shape.bevelSegments === 6 && !runtime.castShadows, 'Reopened Mesh did not match edits');
  reopened.dispose();
  await click('Remove Mesh');
  await saved();
  check(!box.meshRuntime && !control('Width'), 'Mesh removal failed');
  await click('Add Component');
  item('Mesh').click();
  await saved();
  check(box.meshRuntime?.geometry.width === 1 && control('Width').value === '1', 'Adding Mesh failed');
  view.render(null);
  await settle();
  for (let i = 0; i < 20 && scene.canUndoScene && !scene.saveErrors.size; i++) {
    await scene.stepSceneHistory('undo');
  }
  check(!scene.saveErrors.size && !scene.root.children.includes(box), 'Mesh undo failed');
  scene.dispose();
}
