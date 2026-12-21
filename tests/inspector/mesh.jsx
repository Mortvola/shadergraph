/* global document, Event, KeyboardEvent */
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import SceneToolbar from '../../src/Scene/SceneToolbar';
import Inspector from '../../src/Inspector/Inspector';
import Scene from '../../src/Scene/Types/Scene';
import { check, settle, type, finish } from './input.mjs';

export async function verifyMeshInspector({
  world, meshStage, table, legacyBox, view, click, label, blue, menu, press, dragOutside,
}) {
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
  for (const shape of ['Cylinder', 'Cone', 'Sphere', 'Capsule', 'Lathe', 'Extrusion', 'Sweep']) {
    item('Create ' + shape).click();
    await saved();
    const created = scene.selectedNode;
    check(created?.meshRuntime?.geometry.type === shape.toLowerCase() && created.parent === scene.root,
      shape + ' creation or selection failed');
    await scene.stepSceneHistory('undo');
    scene.setSelected(null);
    await settle();
    await click('Add scene item');
  }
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
  check(!control('Shape').disabled && control('Shape').value === 'box'
    && control('Shape').options.length === 8, 'Expected all eight Mesh shapes');
  const selectShape = async (value, current = scene) => {
    const select = control('Shape');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await current.pendingSaves;
    await settle();
    check(!current.saveErrors.size && select.value === value, 'Shape switch failed ' + value);
  };
  check(control('Bevel Segments')?.disabled && control('Bevel Segments').value === '3'
    && control('Material').selectedOptions[0].textContent === 'Default lit', 'Incorrect Mesh defaults');
  const count = scene.sceneUndo.length;
  const width = control('Width');
  type(width, '2', '3', '4');
  await settle();
  check(box.meshRuntime.geometry.width === 4 && box.meshWorldBounds.max[0] === 2
    && scene.sceneUndo.length === count, 'Width was not a live preview');
  await finish(width);
  await saved();
  check(scene.sceneUndo.length === count + 1, 'Typing split Mesh history');
  await scene.stepSceneHistory('undo');
  check(box.meshRuntime.geometry.width === 1, 'Width undo lost the original');
  await scene.stepSceneHistory('redo');
  await settle();
  type(width, '8');
  await settle();
  await finish(width, 'Escape');
  await saved();
  check(width.value === '4' && box.meshRuntime.geometry.width === 4
    && scene.sceneUndo.length === count + 1, 'Escape persisted a width');
  await edit('Height', '0.5');
  await edit('Depth', '2');
  await edit('Bevel Radius', '0.75');
  check(control('Bevel Radius').value === '0.75' && document.body.textContent.includes(
    'Effective radius: 0.25. Limited by height.'), 'Constrained radius missing');
  await edit('Bevel Segments', '6');
  await edit('Bevel Radius', '0');
  check(control('Bevel Segments').disabled && control('Bevel Segments').value === '6', 'Flat box lost detail');
  await edit('Bevel Radius', '0.75');
  const original = JSON.stringify(box.meshRuntime.geometry);
  const beforeInvalid = scene.sceneUndo.length;
  for (const [name, draft, reason] of [
    ['Width', '0', 'positive'], ['Width', '1x', 'finite'], ['Bevel Segments', '1.5', '1 to 64'],
    ['Bevel Radius', '0.0000001', 'precision'],
  ]) {
    const input = control(name);
    type(input, '2');
    await settle();
    const surface = box.meshDrawable;
    type(input, draft);
    await settle();
    check(document.querySelector('[role="alert"]')?.textContent.includes(reason), 'Missing error for ' + draft);
    check(box.meshDrawable === surface, 'Invalid text discarded the last valid preview');
    await finish(input);
    await saved();
    check(JSON.stringify(box.meshRuntime.geometry) === original && scene.sceneUndo.length === beforeInvalid
      && !document.querySelector('[role="alert"]'), 'Invalid mesh committed');
  }
  type(control('Height'), '1', '', '3');
  control('Height').blur();
  await saved();
  control('Cast Shadows').click();
  await saved();
  const reopened = await Scene.fromDescriptor(world);
  const runtime = reopened.root.children.find(child => child.meshRuntime)?.meshRuntime;
  const shape = runtime?.geometry;
  check(shape?.width === 4 && shape.height === 3 && shape.depth === 2 && shape.bevelRadius === 0.75
    && shape.bevelSegments === 6 && !runtime.castShadows, 'Reopened Mesh did not match edits');
  reopened.dispose();
  const history = scene.sceneUndo.length;
  await selectShape('cylinder');
  check(!control('Width') && control('Bevel Radius').value === '0' && control('Bevel Segments').disabled && control('Height').value === '1'
    && control('Radius').value === '0.5' && control('Radial Segments').value === '32'
    && control('Top Cap').checked && control('Bottom Cap').checked && !control('Cast Shadows').checked,
  'Wrong cylinder defaults or placement values');
  check(scene.sceneUndo.length === history + 1, 'Shape replacement split history');
  await scene.stepSceneHistory('undo');
  await saved();
  check(control('Width').value === '4' && control('Bevel Radius').value === '0.75', 'Lost Box on undo');
  await scene.stepSceneHistory('redo');
  await saved();
  type(control('Radius'), '1', '2');
  await settle();
  check(box.meshWorldBounds.max[0] === 2, 'Cylinder radius preview');
  await finish(control('Radius'), 'Escape');
  await saved();
  check(box.meshWorldBounds.max[0] === 0.5, 'Cylinder preview cancellation');
  await edit('Radial Segments', '3.5');
  check(box.meshRuntime.geometry.radialSegments === 32, 'Accepted fractional detail');
  await edit('Radius', '1.25');
  await edit('Height', '2');
  await edit('Radial Segments', '24');
  await edit('Bevel Radius', '1.5');
  await edit('Bevel Segments', '6');
  check(box.meshRuntime.geometry.bevelRadius === 1 && document.body.textContent.includes(
    'Effective radius: 1. Limited by height.'), 'Two capped ends must share height');
  control('Top Cap').click();
  await saved();
  check(box.meshRuntime.geometry.bevelRadius === 1.25 && document.body.textContent.includes(
    'Effective radius: 1.25. Limited by radius.'), 'Single capped end limit');
  control('Bottom Cap').click();
  await saved();
  check(control('Bevel Radius').disabled && control('Bevel Segments').disabled
    && control('Bevel Radius').value === '1.5' && control('Bevel Segments').value === '6'
    && box.meshRuntime.geometry.bevelRadius === 0, 'Open cylinder lost requested rim settings');
  await scene.stepSceneHistory('undo');
  await saved();
  check(box.meshRuntime.geometry.bevelRadius === 1.25 && box.meshRuntime.geometry.bevelSegments === 6,
    'Undo failed to restore the rim');
  type(control('Bevel Radius'), '0.25');
  await settle();
  check(box.meshRuntime.geometry.bevelRadius === 0.25, 'Missing rim preview');
  await finish(control('Bevel Radius'), 'Escape');
  await saved();
  check(control('Bevel Radius').value === '1.5', 'Rim cancellation lost requested radius');
  const restored = await Scene.fromDescriptor(world);
  const placed = restored.root.children.find(child => child.id === box.id);
  const result = placed.meshRuntime.geometry;
  check(placed.sceneObject.components.Mesh.geometry.bevelRadius.get() === 1.5
    && result.bevelRadius === 1.25 && result.bevelSegments === 6, 'Rim settings did not round trip');
  check(result.type === 'cylinder' && result.radius === 1.25 && result.height === 2 && result.radialSegments === 24
    && !result.capTop && result.capBottom && !('width' in result), 'Cylinder did not round trip');
  restored.dispose();
  await selectShape('cone');
  check(!control('Bevel Radius') && !control('Radius') && control('Top Radius').value === '0'
    && control('Bottom Radius').value === '0.5' && control('Top Cap').disabled && control('Top Cap').checked
    && !control('Bottom Cap').disabled && !box.meshRuntime.geometry.capTop, 'Cone defaults or tip cap');
  const coneHistory = scene.sceneUndo.length;
  await edit('Bottom Radius', '0');
  check(scene.sceneUndo.length === coneHistory && control('Bottom Radius').value === '0.5', 'Accepted two tips');
  type(control('Top Radius'), '0.8');
  await settle();
  check(!control('Top Cap').disabled && box.meshRuntime.geometry.capTop
    && box.meshWorldBounds.max[0] > 0.79, 'Frustum preview failed');
  await finish(control('Top Radius'), 'Escape');
  await saved();
  check(control('Top Cap').disabled && box.meshWorldBounds.max[0] === 0.5, 'Cone preview cancellation');
  await edit('Top Radius', '0.25');
  for (const name of ['Top Cap', 'Bottom Cap']) {
    control(name).click();
    await saved();
  }
  await edit('Bottom Radius', '0');
  check(control('Bottom Cap').disabled && !control('Bottom Cap').checked, 'Inverted cone tip');
  await scene.stepSceneHistory('undo');
  await saved();
  const shade = await Scene.fromDescriptor(world);
  const open = shade.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(open.type === 'cone' && open.topRadius === 0.25 && open.bottomRadius === 0.5 && !open.capTop
    && !open.capBottom && !('bevelRadius' in open), 'Open frustum reload');
  shade.dispose();
  await selectShape('sphere');
  check(control('Radius').value === '0.5' && control('Vertical Segments').value === '16'
    && control('Radial Segments').value === '32' && !control('Height') && !control('Top Cap')
    && !control('Top Radius') && !control('Bevel Radius') && !control('Cast Shadows').checked, 'Sphere defaults');
  const sphereHistory = scene.sceneUndo.length;
  type(control('Radius'), '1.5');
  await settle();
  check(box.meshWorldBounds.max[1] === 1.5, 'Sphere radius preview');
  await finish(control('Radius'), 'Escape');
  await saved();
  await edit('Vertical Segments', '1');
  check(scene.sceneUndo.length === sphereHistory && box.meshWorldBounds.max[1] === 0.5
    && box.meshRuntime.geometry.verticalSegments === 16, 'Cancelled or invalid sphere edit persisted');
  await edit('Radius', '0.75');
  await edit('Radial Segments', '19');
  await edit('Vertical Segments', '9');
  await scene.stepSceneHistory('undo');
  await saved();
  check(control('Vertical Segments').value === '16', 'Sphere detail undo');
  await scene.stepSceneHistory('redo');
  await saved();
  const sphereScene = await Scene.fromDescriptor(world);
  const sphere = sphereScene.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(sphere.type === 'sphere' && sphere.radius === 0.75 && sphere.radialSegments === 19
    && sphere.verticalSegments === 9 && !('height' in sphere), 'Sphere reload');
  sphereScene.dispose();
  await selectShape('capsule');
  check(control('Height').value === '2' && control('Radius').value === '0.5'
    && control('Hemisphere Segments').value === '8' && !control('Vertical Segments')
    && !control('Top Cap') && !control('Cast Shadows').checked, 'Capsule defaults');
  const capsuleHistory = scene.sceneUndo.length;
  type(control('Height'), '4');
  await settle();
  check(box.meshWorldBounds.max[1] === 2, 'Capsule height preview');
  await finish(control('Height'), 'Escape');
  await saved();
  await edit('Hemisphere Segments', '0');
  check(scene.sceneUndo.length === capsuleHistory && box.meshWorldBounds.max[1] === 1, 'Invalid capsule edit');
  await edit('Height', '0.75');
  check(control('Height').value === '0.75' && document.body.textContent.includes(
    'Effective height: 1. Limited by diameter.'), 'Constrained height missing');
  await edit('Hemisphere Segments', '7');
  await edit('Radius', '0.25');
  check(box.meshWorldBounds.max[1] === 0.375, 'Requested height lost');
  await scene.stepSceneHistory('undo');
  await saved();
  const bolster = await Scene.fromDescriptor(world);
  const capsule = bolster.root.children.find(child => child.id === box.id);
  check(capsule.meshRuntime.geometry.type === 'capsule' && capsule.meshRuntime.geometry.height === 1
    && capsule.sceneObject.components.Mesh.geometry.height.get() === 0.75
    && capsule.meshRuntime.geometry.hemisphereSegments === 7, 'Capsule reload');
  bolster.dispose();
  await scene.stepSceneHistory('redo');
  await saved();
  check(box.meshRuntime.geometry.height === 0.75, 'Capsule radius redo');
  const beforeExtrusion = scene.sceneUndo.length;
  await selectShape('extrusion');
  check(control('Chord Tolerance (m)').value === '0.00025' && control('Outline'), 'Extrusion controls missing');
  await edit('Height', '0.04');
  await edit('Bevel Radius', '0.005');
  const beforeOutline = scene.sceneUndo.length;
  const coordinate = name => document.querySelector('input[aria-label="' + name + '"]');
  const firstX = () => box.meshRuntime.geometry.outline[0].x;
  type(coordinate('Position X'), '-0.45', '-0.4');
  await settle();
  check(firstX() === -0.4 && scene.sceneUndo.length === beforeOutline, 'Outline live preview');
  await finish(coordinate('Position X'), 'Escape');
  check(firstX() === -0.5 && scene.sceneUndo.length === beforeOutline, 'Outline cancel');
  type(coordinate('Position X'), '-0.42', '0.499');
  await settle();
  check(firstX() === -0.42 && document.querySelector('[role=alert]'), 'Lost last valid extrusion preview');
  await finish(coordinate('Position X'));
  check(firstX() === -0.5 && scene.sceneUndo.length === beforeOutline, 'Saved prefix of invalid outline');
  type(coordinate('Position X'), '0.499');
  await settle();
  check(firstX() === -0.5 && document.querySelector('[role=alert]'), 'Bevel collision preview accepted');
  await finish(coordinate('Position X'), 'Escape');
  type(coordinate('Position X'), '-0.45', '-0.4');
  await finish(coordinate('Position X'));
  await saved();
  check(firstX() === -0.4 && scene.sceneUndo.length === beforeOutline + 1, 'Outline commit grouping');
  const knot = () => document.querySelector('circle[aria-label="Knot 1"]');
  const checkOutline = () => {
    check(Number(coordinate('Position X').value) === firstX(), 'Open editor coordinate reverted after commit');
    const points = knot().ownerSVGElement.querySelector('polygon').points;
    const left = points.getItem(3).x, right = points.getItem(1).x;
    const expected = left + (firstX() + 0.5) * (right - left);
    // The sampled polygon is rounded to float32 before projection.
    const cx = knot().cx.baseVal.value, px = points.getItem(0).x;
    check(Math.abs(cx - expected) < 0.001 && Math.abs(px - expected) < 0.001,
      'Open outline differs from committed mesh ' + JSON.stringify({ cx, px, expected }));
  };
  checkOutline();
  for (let i = 0; i < 2; i++) {
    knot().scrollIntoView({ block: 'center', inline: 'center' });
    await settle();
    const rect = knot().getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const previous = firstX();
    await dragOutside({ x, y, outside: x + 12 });
    await saved();
    check(firstX() > previous && scene.sceneUndo.length === beforeOutline + 2 + i, 'Knot drag did not commit once');
    checkOutline();
  }
  await scene.stepSceneHistory('undo');
  await scene.stepSceneHistory('undo');
  await saved();
  checkOutline();
  const extruded = await Scene.fromDescriptor(world);
  const top = extruded.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(top.type === 'extrusion' && top.outline[0].x === -0.4 && top.bevelRadius === 0.005, 'Extrusion reload');
  extruded.dispose();
  await scene.stepSceneHistory('undo');
  await saved();
  check(firstX() === -0.5, 'Outline undo');
  await scene.stepSceneHistory('redo');
  await saved();
  check(firstX() === -0.4, 'Outline redo');
  await selectShape('sweep');
  const sweep = () => box.meshRuntime.geometry;
  check(firstX() === -0.4 && sweep().section.length === 8 && sweep().height === 0.04 && !control('Bevel Radius'),
    'Sweep conversion lost the edited perimeter or bevel');
  await edit('Trim Repeats', '24');
  control('Cap Scale U').closest('details').open = true;
  await edit('Cap Scale U', '2');
  await edit('Cap Angle (°)', '90');
  await edit('Edge Offset V', '0.25');
  await click('Next knot');
  await click('Set seam');
  await saved();
  check(firstX() !== -0.4, 'Moving seam did not reorder the outline');
  await scene.stepSceneHistory('undo');
  await saved();
  check(firstX() === -0.4, 'Undo seam');
  const beforeDrag = scene.sceneUndo.length;
  const dragSection = async escape => {
    const point = document.querySelector('circle[aria-label="Section point 1"]');
    point.scrollIntoView({ block: 'center', inline: 'center' });
    await settle();
    const rect = point.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    await dragOutside({ x, y, outside: x - 14, escape });
    await saved();
  };
  await dragSection(true);
  check(scene.sceneUndo.length === beforeDrag && sweep().section[0].inset === 0.005, 'Section drag cancellation');
  await dragSection(false);
  check(scene.sceneUndo.length === beforeDrag + 1 && sweep().section[0].inset > 0.005, 'Section drag commit');
  await scene.stepSceneHistory('undo');
  await saved();
  const beforeSection = scene.sceneUndo.length;
  const inset = () => coordinate('Section Inset');
  type(inset(), '0.007', '0.008');
  await settle();
  check(sweep().section[0].inset === 0.008 && scene.sceneUndo.length === beforeSection, 'Section live preview');
  await finish(inset(), 'Escape');
  check(sweep().section[0].inset === 0.005, 'Section cancel');
  type(inset(), '0.007', '0.008');
  await finish(inset());
  await saved();
  check(scene.sceneUndo.length === beforeSection + 1, 'Section commit grouping');
  await click('Insert');
  await saved();
  check(sweep().section.length === 9, 'Section insert');
  document.querySelector('input[aria-label="Sharp section point"]').click();
  await saved();
  check(sweep().section[1].sharp, 'Section crease');
  await click('Remove');
  await saved();
  check(sweep().section.length === 8, 'Section remove');
  await scene.stepSceneHistory('undo');
  await saved();
  const swept = await Scene.fromDescriptor(world);
  const moulding = swept.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(moulding.type === 'sweep' && moulding.section[0].inset === 0.008 && moulding.section[1].sharp
    && moulding.capScaleU === 2 && moulding.capRotation === 90 && moulding.edgeOffsetV === 0.25
    && moulding.trimRepeats === 24 && moulding.outline[0].x === -0.4, 'Sweep reload');
  swept.dispose();
  await selectShape('extrusion');
  check(firstX() === -0.4 && sweep().height === 0.04 && !control('Section'), 'Extrusion conversion');
  for (let i = scene.sceneUndo.length; i > beforeExtrusion; i--) await scene.stepSceneHistory('undo');
  await saved();
  await selectShape('lathe');
  const rows = () => document.querySelector('table[aria-label="Lathe profile"]').tBodies[0].rows;
  const disclosure = () => label('Profile').parentElement.querySelector('button[aria-expanded]');
  check(label('Profile') && disclosure().textContent.includes('2 points')
    && control('Radial Segments').value === '32' && control('Top Cap').checked && control('Bottom Cap').checked
    && !control('Radius') && !control('Cast Shadows').checked, 'Lathe settings');
  const point = (index, name) => rows()[index - 1].querySelector('input[aria-label="' + name + ' ' + index + '"]');
  const action = name => document.querySelector('button[aria-label="' + name + '"]');
  check(action('Remove point').disabled && action('Move point up').disabled, 'Profile minimum or first row');
  check(rows().length === 2 && point(1, 'Radius').value === '0.5'
    && point(2, 'Height').value === '1' && rows()[1].cells[3].textContent === '—'
    && !point(1, 'Sharp'), 'Default profile display');
  rows()[1].cells[2].click();
  await settle();
  check(rows()[1].ariaSelected === 'true' && action('Move point down').disabled, 'Profile last row');
  disclosure().click();
  await settle();
  check(disclosure().ariaExpanded === 'false' && !rows()[0].getClientRects().length, 'Profile collapse');
  disclosure().click();
  await settle();
  check(rows()[1].ariaSelected === 'true', 'Profile lost selection');
  rows()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  await settle();
  check(rows()[0].ariaSelected === 'true' && document.activeElement === rows()[0], 'Profile row navigation');
  async function keyTo(key, target, shift = false) {
    await press(key, shift);
    await settle();
    check(document.activeElement === target, key + ' focus went to ' + document.activeElement.outerHTML.slice(0, 130));
  }
  await keyTo('ArrowDown', rows()[1]);
  await keyTo('Enter', point(2, 'Radius'));
  await keyTo('Home', point(2, 'Radius'));
  check(point(2, 'Radius').selectionStart === 0, 'Home did not move the caret');
  await keyTo('Enter', rows()[1]);
  await keyTo('Tab', point(2, 'Radius'));
  await keyTo('Tab', point(2, 'Height'));
  await keyTo('Tab', action('Insert point'));
  await keyTo('Tab', point(2, 'Height'), true);
  await keyTo('Escape', rows()[1]);
  await keyTo('Home', rows()[0]);
  await keyTo('Tab', disclosure(), true);
  await keyTo('Tab', rows()[0]);
  const turned = await Scene.fromDescriptor(world);
  const lathe = turned.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(lathe.type === 'lathe' && lathe.profile.length === 2 && lathe.profile[1].height === 1, 'Lathe reload');
  turned.dispose();
  await scene.stepSceneHistory('undo');
  await saved();
  check(box.meshRuntime.geometry.type === 'capsule' && control('Height').value === '0.75', 'Lathe switch undo');
  await scene.stepSceneHistory('redo');
  await saved();
  check(control('Shape').value === 'lathe', 'Lathe switch redo');
  const segments = control('Radial Segments');
  type(segments, '20');
  await settle();
  check(box.meshRuntime.geometry.radialSegments === 20, 'Lathe resolution preview');
  await finish(segments, 'Escape');
  await edit('Radial Segments', '2');
  check(box.meshRuntime.geometry.radialSegments === 32, 'Lathe resolution cancellation or validation');
  await edit('Radial Segments', '19');
  control('Top Cap').click();
  await saved();
  const latheScene = await Scene.fromDescriptor(world);
  const edited = latheScene.root.children.find(child => child.id === box.id).meshRuntime.geometry;
  check(edited.radialSegments === 19 && !edited.capTop && edited.capBottom && edited.profile.length === 2,
    'Lathe scalar edits did not persist independently');
  latheScene.dispose();
  await scene.stepSceneHistory('undo');
  await saved();
  check(control('Top Cap').checked && control('Radial Segments').value === '19', 'Lathe cap undo');
  await scene.stepSceneHistory('undo');
  await saved();
  check(control('Radial Segments').value === '32', 'Lathe resolution undo');
  await selectShape('box');
  check(control('Width').value === '1' && !control('Radius'), 'Box retained inactive parameters');
  await click('Remove Mesh');
  await saved();
  check(!box.meshRuntime && !control('Width'), 'Mesh removal failed');
  await click('Add Component');
  item('Mesh').click();
  await saved();
  check(box.meshRuntime?.geometry.width === 1 && control('Width').value === '1', 'Adding Mesh failed');
  view.render(null);
  await settle();
  for (let i = 0; i < 52 && scene.canUndoScene && !scene.saveErrors.size; i++) {
    await scene.stepSceneHistory('undo');
  }
  check(!scene.saveErrors.size && !scene.root.children.includes(box), 'Mesh undo failed');
  scene.dispose();

  const panels = await Scene.fromDescriptor(meshStage);
  const [front, back] = panels.root.children;
  view.render(<Inspector selectedNode={front} />);
  await settle();
  const height = control('Height');
  const shapeOf = node => node.meshRuntime.geometry;
  const step = async direction => {
    await panels.stepSceneHistory(direction);
    await settle();
    check(!panels.saveErrors.size, 'Mesh history failed ' + [...panels.saveErrors.values()].join());
  };
  const shared = back.meshDrawable.drawable;
  type(height, '0.4', '0.2');
  await settle();
  check(blue('Height') && !blue('Bevel Radius') && panels.canUndoScene && !panels.sceneUndo.length
    && shapeOf(front).bevelRadius === 0.1 && shapeOf(back).height === 1
    && back.meshDrawable.drawable === shared, 'Constrained preview leaked into inheritance');
  await finish(height, 'Escape');
  check(!blue('Height') && !panels.canUndoScene && front.meshDrawable.drawable === shared,
    'Cancelled placement did not recover shared geometry');
  const change = async (name, ...values) => {
    const input = control(name);
    type(input, ...values);
    await finish(input);
    await panels.pendingSaves;
    await settle();
    check(blue(name) && !panels.saveErrors.size, 'Missing Mesh override ' + name);
  };
  await change('Height', '0.3', '0.4');
  check(panels.sceneUndo.length === 1 && !blue('Bevel Radius'), 'Derived radius became an override');
  const copy = await Scene.fromDescriptor(meshStage);
  const props = copy.root.children[0].sceneObject.components.Mesh;
  check(JSON.stringify(props.toDescriptor(true)) === '{"geometry":{"height":0.4}}'
    && props.geometry.bevelRadius.get() === 0.25 && props.runtime.geometry.bevelRadius === 0.2,
  'Saved placement lost authored radius or created extra overrides');
  copy.dispose();
  await step('undo');
  check(!blue('Height') && shapeOf(front).bevelRadius === 0.25, 'Undo did not restore inherited radius');
  await step('redo');
  check(blue('Height') && shapeOf(front).bevelRadius === 0.2, 'Redo did not constrain radius');
  await change('Width', '2');
  await menu('Revert Override', 'Height', panels);
  check(!blue('Height') && blue('Width') && shapeOf(front).bevelRadius === 0.25, 'Revert changed other fields');
  await menu('Apply to Panel', 'Width', panels);
  check(!blue('Width') && shapeOf(back).width === 2, 'Apply did not propagate width');
  await step('undo');
  check(blue('Width') && shapeOf(back).width === 1, 'Apply undo did not restore placement');
  await step('redo');
  check(!blue('Width') && shapeOf(back).width === 2, 'Apply redo failed');
  await change('Bevel Segments', '5');
  await change('Bevel Radius', '0');
  check(control('Bevel Segments').disabled, 'Flat placement enabled segment editing');
  await menu('Revert Override', 'Bevel Segments', panels);
  check(!blue('Bevel Segments') && blue('Bevel Radius'), 'Disabled segment override cannot be reverted');
  control('Cast Shadows').click();
  await panels.pendingSaves;
  await settle();
  check(blue('Cast Shadows') && !front.meshRuntime.castShadows && back.meshRuntime.castShadows, 'Shadow override');
  await menu('Revert Override', 'Cast Shadows', panels);
  check(front.meshRuntime.castShadows && !blue('Cast Shadows'), 'Shadow revert');
  await selectShape('cylinder', panels);
  check(blue('Shape') && shapeOf(back).type === 'box', 'Cylinder override changed its sibling');
  await menu('Revert Override', 'Shape', panels);
  check(!blue('Shape') && shapeOf(front).type === 'box', 'Shape revert failed');
  await selectShape('extrusion', panels);
  await menu('Apply to Panel', 'Shape', panels);
  check(!blue('Shape') && shapeOf(back).type === 'extrusion', 'Extrusion shape apply');
  type(coordinate('Position X'), '-0.35');
  await settle();
  check(blue('Outline') && shapeOf(back).outline[0].x === -0.5, 'Outline preview leaked to sibling');
  await finish(coordinate('Position X'));
  await panels.pendingSaves;
  await settle();
  await menu('Revert Override', 'Outline', panels);
  check(!blue('Outline') && shapeOf(front).outline[0].x === -0.5, 'Outline revert');
  await step('undo');
  await menu('Apply to Panel', 'Outline', panels);
  check(!blue('Outline') && shapeOf(back).outline[0].x === -0.35, 'Outline apply');
  await step('undo');
  check(blue('Outline') && shapeOf(back).outline[0].x === -0.5, 'Outline apply undo');
  await menu('Revert Override', 'Outline', panels);
  await selectShape('sweep', panels);
  await menu('Apply to Panel', 'Shape', panels);
  type(inset(), '0.01');
  await finish(inset());
  await panels.pendingSaves;
  await settle();
  check(blue('Section') && shapeOf(back).section[0].inset === 0, 'Section leaked to sibling');
  await menu('Revert Override', 'Section', panels);
  check(!blue('Section') && shapeOf(front).section[0].inset === 0, 'Section revert');
  await step('undo');
  await menu('Apply to Panel', 'Section', panels);
  check(!blue('Section') && shapeOf(back).section[0].inset === 0.01, 'Section apply');
  view.render(null);
  await settle();
  panels.dispose();

  const legs = await Scene.fromDescriptor(table);
  const [leg, sibling] = legs.root.children;
  view.render(<Inspector selectedNode={leg} />);
  await settle();
  check(rows().length === 4 && point(2, 'Sharp').checked
    && point(3, 'Radius').value === '0.4' && !blue('Profile'), 'Inherited stepped profile');
  async function savedLeg() {
    await legs.pendingSaves;
    await settle();
    check(!legs.saveErrors.size, 'Lathe save failed ' + [...legs.saveErrors.values()].join());
  }
  const done = () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Done');
  const radius = point(1, 'Radius');
  radius.focus();
  radius.click();
  radius.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  check(document.activeElement === radius, 'Row navigation stole numeric focus');
  type(radius, '0.3', '0.5');
  await settle();
  check(blue('Profile') && legs.canUndoScene && !legs.sceneUndo.length
    && shapeOf(leg).profile[0].radius === 0.5 && shapeOf(sibling).profile[0].radius === 0.2,
  'Profile preview or placement isolation');
  await finish(radius, 'Escape');
  check(!blue('Profile') && !legs.canUndoScene && radius.value === '0.2', 'Cancelled profile override');
  type(radius, '0.3', '-1');
  await settle();
  check(shapeOf(leg).profile[0].radius === 0.3 && document.body.textContent.includes('nonnegative radius'),
    'Invalid point lost last valid preview or feedback');
  await finish(radius);
  await savedLeg();
  check(done()?.disabled && radius.value === '-1' && !legs.sceneUndo.length, 'Invalid draft lost on Enter');
  await click('Cancel');
  check(!legs.canUndoScene && !blue('Profile') && radius.value === '0.2'
    && document.activeElement === rows()[0], 'Cancel saved an invalid prefix or lost row focus');
  type(radius, '0.3', '0.5', '');
  await settle();
  check(document.body.textContent.includes('finite radius'), 'Missing empty radius feedback');
  point(2, 'Height').focus();
  await settle();
  check(radius.value === '' && done()?.disabled, 'Incomplete input lost across cells');
  type(radius, '0.5');
  await finish(radius);
  check(!done().disabled && !legs.sceneUndo.length && blue('Profile'), 'Early draft commit');
  await click('Done');
  await savedLeg();
  check(legs.sceneUndo.length === 1 && blue('Profile') && shapeOf(leg).profile[0].radius === 0.5,
    'Corrected profile did not commit once');
  await legs.stepSceneHistory('undo');
  await savedLeg();
  check(!blue('Profile') && radius.value === '0.2', 'Profile undo');
  await legs.stepSceneHistory('redo');
  await savedLeg();
  check(blue('Profile') && radius.value === '0.5', 'Profile redo');
  rows()[1].focus();
  await keyTo('Tab', point(2, 'Radius'));
  await keyTo('Tab', point(2, 'Height'));
  await keyTo('Tab', point(2, 'Sharp'));
  await keyTo(' ', point(2, 'Sharp'));
  await savedLeg();
  check(!shapeOf(leg).profile[1].sharp && shapeOf(sibling).profile[1].sharp
    && legs.sceneUndo.length === 2, 'Sharp edit changed sibling or history');
  const heightInput = point(2, 'Height');
  type(heightInput, '0');
  await settle();
  check(shapeOf(leg).profile[1].height === 1 && document.body.textContent.includes('overlaps a cap'),
    'Closed cap allowed overlapping step');
  await finish(heightInput, 'Escape');
  control('Bottom Cap').click();
  await savedLeg();
  check(blue('Bottom Cap') && blue('Profile') && shapeOf(sibling).capBottom, 'Lathe cap override');
  type(heightInput, '0');
  await settle();
  check(shapeOf(leg).profile[1].height === 0, 'Height preview');
  heightInput.blur();
  await savedLeg();
  const tip = point(4, 'Radius');
  type(tip, '0');
  await finish(tip);
  await savedLeg();
  const restoredLegs = await Scene.fromDescriptor(table);
  const restoredProfile = shapeOf(restoredLegs.root.children[0]).profile;
  check(restoredProfile[0].radius === 0.5 && !restoredProfile[1].sharp
    && restoredProfile[1].height === 0 && restoredProfile[3].radius === 0, 'Edited profile reload');
  restoredLegs.dispose();
  check(blue('Profile') && !point(2, 'Sharp').checked
    && control('Top Cap').checked && control('Top Cap').disabled && !shapeOf(leg).capTop
    && control('Bottom Cap').disabled && document.body.textContent.includes('overlaps a cap'),
  'Tip preference or overlapping cap feedback');
  const beforeTip = legs.sceneUndo.length;
  await click('Insert point');
  await savedLeg();
  check(rows().length === 5 && shapeOf(leg).profile.length === 4 && done()?.disabled && legs.sceneUndo.length === beforeTip
    && document.body.textContent.includes('stay off the axis'), 'Extended through a tip');
  disclosure().click();
  await settle();
  await menu('Revert Override', 'Profile', legs);
  check(!blue('Profile') && blue('Bottom Cap') && !control('Bottom Cap').disabled
    && shapeOf(leg).capTop && rows().length === 4, 'Collapsed profile revert');
  await menu('Revert Override', 'Bottom Cap', legs);
  check(!blue('Bottom Cap') && shapeOf(leg).capBottom, 'Lathe cap revert');
  const longProfile = Array.from({ length: 256 }, (_, height) => ({ radius: 1, height, sharp: false }));
  legs.setComponentProperty(leg, meshFields.profile.target(leg.sceneObject.components.Mesh, leg), longProfile);
  await savedLeg();
  disclosure().click();
  await settle();
  check(action('Insert point').disabled, 'Profile maximum');
  rows()[0].focus();
  await keyTo('End', rows()[255]);
  check([...rows()].filter(row => row.tabIndex === 0).length === 1
    && [...document.querySelectorAll('table[aria-label="Lathe profile"] input')].filter(el => el.tabIndex === 0).length === 2
    && document.body.textContent.includes('Point 256 of 256 selected'), 'Long profile tab stops or announcement');
  const scroll = rows()[0].closest('table').parentElement;
  scroll.scrollTop = 0;
  disclosure().click();
  await settle();
  disclosure().click();
  await settle();
  check(scroll.scrollTop > 0 && rows()[255].getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom + 1,
    'Reopening did not reveal the selected row');
  const end = point(256, 'Radius');
  type(end, '0.8', '0.75');
  await settle();
  check(document.activeElement === end && shapeOf(leg).profile[255].radius === 0.75
    && point(255, 'Radius').value === '1', 'Long profile preview lost focus or changed its neighbor');
  await finish(end, 'Escape');
  check(end.value === '1', 'Long profile cancellation');
  await menu('Revert Override', 'Profile', legs);
  async function selectPoint(index) {
    rows()[index - 1].cells[0].click();
    await settle();
  }
  async function profileAction(name, index) {
    const count = legs.sceneUndo.length;
    action(name).focus();
    await press('Enter');
    await settle();
    await savedLeg();
    check(legs.sceneUndo.length === count + 1 && rows()[index - 1].ariaSelected === 'true'
      && document.activeElement === rows()[index - 1],
      name + ' history or selection');
  }
  await selectPoint(1);
  const beforeMove = legs.sceneUndo.length;
  await click('Move point down');
  await savedLeg();
  check(legs.sceneUndo.length === beforeMove && !blue('Profile') && rows()[1].ariaSelected === 'true'
    && point(1, 'Height').value === '1' && point(2, 'Height').value === '0'
    && point(1, 'Height').ariaInvalid === 'true' && point(2, 'Height').ariaInvalid === 'true'
    && shapeOf(leg).profile[0].height === 0 && done()?.disabled, 'Invalid reorder or feedback');
  const message = document.getElementById(point(1, 'Height').getAttribute('aria-describedby'));
  check(message?.getAttribute('role') === 'alert' && point(2, 'Height').getAttribute('aria-describedby') === message.id
    && !point(1, 'Radius').hasAttribute('aria-describedby'), 'Missing or unrelated validation description');
  type(point(2, 'Height'), '0.5');
  type(point(1, 'Height'), '-0.5');
  await finish(point(1, 'Height'));
  check(!point(1, 'Height').hasAttribute('aria-describedby') && !done().disabled && blue('Profile')
    && shapeOf(leg).profile[0].height === -0.5
    && shapeOf(sibling).profile[0].height === 0 && legs.sceneUndo.length === beforeMove, 'Corrected preview');
  await click('Done');
  await savedLeg();
  check(legs.sceneUndo.length === beforeMove + 1 && !done() && document.activeElement === rows()[0],
    'Done should commit one edit and restore focus');
  const corrected = await Scene.fromDescriptor(table);
  const fixed = shapeOf(corrected.root.children[0]).profile;
  check(fixed[0].height === -0.5 && fixed[1].height === 0.5 && fixed[0].sharp && !fixed[1].sharp,
    'Correction lost point order or changes on reload');
  corrected.dispose();
  await legs.stepSceneHistory('undo');
  await savedLeg();
  check(!blue('Profile') && point(1, 'Height').value === '0', 'Draft undo');
  await selectPoint(1);
  await click('Move point down');
  type(point(1, 'Height'), '-1');
  await settle();
  check(blue('Profile') && !done().disabled, 'Draft preview before Escape');
  const outside = document.body.appendChild(document.createElement('button'));
  outside.focus();
  let escaped = false;
  outside.addEventListener('keydown', event => { escaped = event.key === 'Escape' && !event.defaultPrevented; });
  await keyTo('Escape', outside);
  check(escaped && done() && blue('Profile'), 'Profile intercepted Escape outside the table');
  outside.remove();
  point(1, 'Height').focus();
  await keyTo('Escape', rows()[0]);
  check(!done() && !blue('Profile') && rows()[0].ariaSelected === 'true'
    && shapeOf(leg).profile[0].height === 0, 'Escape did not restore profile and selection');
  await click('Move point down');
  control('Radial Segments').focus();
  await settle();
  check(!done() && !blue('Profile') && legs.sceneUndo.length === beforeMove, 'Invalid draft leaked outside table');
  control('Radial Segments').blur();
  await click('Move point down');
  type(point(1, 'Height'), '-1');
  await settle();
  await legs.stepSceneHistory('undo');
  await savedLeg();
  check(!done() && !blue('Profile') && point(1, 'Height').value === '0'
    && legs.sceneUndo.length === beforeMove, 'Undo left a corrected draft active');
  await selectPoint(1);
  await profileAction('Insert point', 2);
  check(blue('Profile') && rows().length === 5 && point(2, 'Height').value === '0.5'
    && point(2, 'Radius').value === '0.2' && !point(2, 'Sharp').checked
    && shapeOf(sibling).profile.length === 4, 'Interpolated point or sibling isolation');
  await legs.stepSceneHistory('undo');
  await savedLeg();
  check(!blue('Profile') && rows().length === 4, 'Insertion undo');
  await legs.stepSceneHistory('redo');
  await savedLeg();
  check(blue('Profile') && rows().length === 5, 'Insertion redo');
  await profileAction('Remove point', 2);
  check(point(2, 'Sharp').checked, 'Removal did not select successor');
  point(2, 'Sharp').click();
  await savedLeg();
  await profileAction('Move point down', 3);
  check(point(2, 'Radius').value === '0.4' && point(2, 'Sharp').checked
    && point(3, 'Radius').value === '0.2' && !point(3, 'Sharp').checked, 'Reorder split a record');
  const movedLegs = await Scene.fromDescriptor(table);
  const moved = shapeOf(movedLegs.root.children[0]).profile;
  check(moved[1].radius === 0.4 && moved[1].sharp && moved[2].radius === 0.2 && !moved[2].sharp,
    'Reordered profile reload');
  movedLegs.dispose();
  await profileAction('Move point up', 2);
  await profileAction('Insert point', 3);
  check(Math.abs(Number(point(3, 'Radius').value) - 0.3) < 1e-12 && point(3, 'Height').value === '1',
    'Horizontal midpoint');
  await profileAction('Remove point', 3);
  await selectPoint(4);
  await profileAction('Insert point', 5);
  check(point(5, 'Height').value === '3' && point(5, 'Radius').value === '0.4', 'Endpoint extension');
  await legs.stepSceneHistory('undo');
  await savedLeg();
  check(rows().length === 4 && document.activeElement === rows()[3], 'Undo lost focus on removed row');
  disclosure().focus();
  await legs.stepSceneHistory('redo');
  await savedLeg();
  check(rows().length === 5 && document.activeElement === disclosure(), 'Redo stole external focus');
  await selectPoint(5);
  await profileAction('Remove point', 4);
  check(rows().length === 4 && action('Move point down').disabled, 'Removal of last point');
  const beforeRemoval = legs.sceneUndo.length;
  await click('Remove point');
  await savedLeg();
  check(legs.sceneUndo.length === beforeRemoval && rows().length === 3 && done()?.disabled
    && shapeOf(leg).profile.length === 4 && document.body.textContent.includes('overlaps a cap'),
  'Removal exposed overlapping top cap');
  await click('Cancel');
  check(rows().length === 4 && rows()[3].ariaSelected === 'true', 'Removal cancellation');
  control('Top Cap').click();
  await savedLeg();
  await profileAction('Remove point', 3);
  await profileAction('Insert point', 4);
  check(point(4, 'Height').value === '2' && point(3, 'Sharp').checked, 'Extension after ledge or lost Sharp');
  await menu('Revert Override', 'Profile', legs);
  await menu('Revert Override', 'Top Cap', legs);
  const countBeforeSwitch = legs.sceneUndo.length;
  type(point(1, 'Radius'), '0.7', '-1');
  await settle();
  view.render(<Inspector selectedNode={sibling} />);
  await savedLeg();
  check(!done() && !blue('Profile') && point(1, 'Radius').value === '0.2'
    && shapeOf(leg).profile[0].radius === 0.2 && legs.sceneUndo.length === countBeforeSwitch,
  'Draft migrated to another object or saved a partial edit');
  view.render(null);
  await settle();
  legs.dispose();
}
