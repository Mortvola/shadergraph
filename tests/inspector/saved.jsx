/* global window, document, getComputedStyle, performance */
import { createRoot } from 'react-dom/client';
import Inspector from '../../src/Inspector/Inspector';
import { verifyViewportLifecycle } from './viewportLifecycle.jsx';
import { verifyCameraPreview } from './cameraPreview.jsx';
import { verifyCameraMarkers, verifyCameraNavigation } from './cameraMarkers.jsx';
import Scene from '../../src/Scene/Types/Scene';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { store } from '../../src/State/store';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import ClipLibrary from '../../src/AnimationEditor/ClipLibrary';
import Playback from '../../src/Animation/Playback';
import { evaluate } from '../../src/Animation/Clip';
import { verifyPersistence } from './persistence.jsx';
import { check, settle, type, finish } from './input.mjs';

window.verifySavedInspector = async ({ world, projectId, clipId }, dragOutside) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const renderer = await Renderer.create();
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.camera.rotateX = 0;
  renderer.camera.position[1] = 1;
  renderer.setCanvas(canvas);
  const pixels = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const clips = new ClipLibrary();
  await clips.load(projectId);
  const doc = clips.find(clipId);
  check(doc, clips.loadError || 'Missing project clip');
  store.project = { id: projectId, clips, getAllItemsOfType: () => [] };
  store.selectItem = item => { store.project.selectedItem = item; };
  store.mainView = { hasPointShadowSlot: () => true, hasSpotShadowSlot: () => true };
  const scene = await Scene.fromDescriptor(world);
  check(scene.root, scene.treeError);
  const boxes = scene => scene.root.children.map(rig => rig.children.find(node => node.sceneObject.components.Cube));
  const [first, sibling] = boxes(scene);
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const input = axis => container.querySelector('input[aria-label="Translate ' + axis + '"]');
  const label = (name = 'Translate') =>
    [...container.querySelectorAll('label')].find(el => el.textContent === name + ':');
  const blue = name => getComputedStyle(label(name)).color === 'rgb(96, 96, 255)';
  async function center() {
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    pixels.drawImage(canvas, 160, 100, 1, 1, 0, 0, 1, 1);
    return pixels.getImageData(0, 0, 1, 1).data.slice(0, 3).join();
  }
  async function menu(action, name, current = scene) {
    label(name).click();
    await settle();
    const entry = [...document.querySelectorAll('div')].find(el => el.textContent === action);
    check(entry, 'Missing ' + action);
    entry.click();
    await current.pendingSaves;
    await settle();
    check(!current.saveErrors.size, 'Save failed for ' + action);
  }
  async function click(name) {
    const button = [...container.querySelectorAll('button')].find(el =>
      el.getAttribute('aria-label') === name || el.textContent.trim() === name);
    check(button && !button.disabled, 'Missing or disabled ' + name);
    button.click();
    await settle();
  }
  async function verifyEmitter() {
    // The nested emitter ID is shared. Match the enclosing Rig placement on reload.
    const emitter = rig => rig.children.find(node => node.particleRuntime);
    const [local, other] = scene.root.children.map(emitter);
    const [localId, otherId] = scene.root.children.map(rig => rig.actualNodeId);
    view.render(<Inspector key="emitter" selectedNode={local} />);
    await settle();
    await click('Emissions settings');
    const name = 'Rate over time';
    const rate = () => label(name).control;
    const live = local.particleRuntime;
    const inherited = other.particleRuntime;
    const fields = local.sceneObject.components.ParticleSystem.emissions;
    const verifySaved = async applied => {
      await scene.pendingSaves;
      check(!scene.saveErrors.size, 'Particle save failed');
      const loaded = await Scene.fromDescriptor(world);
      check(loaded.root, loaded.treeError);
      const find = id => emitter(loaded.root.children.find(rig => rig.actualNodeId === id));
      const edited = find(localId);
      const sibling = find(otherId);
      const saved = edited.sceneObject.components.ParticleSystem.emissions;
      check(edited.particleRuntime.emissionRate === 37 && saved.rate.override === !applied
        && saved.enabled.override && !edited.particleRuntime.emissionsEnabled, 'Reload lost local emission settings');
      check(sibling.particleRuntime.emissionRate === (applied ? 37 : 12) && sibling.particleRuntime.emissionsEnabled,
        'Reload changed the sibling emission settings');
    };

    type(rate(), '0');
    await settle();
    check(blue(name) && !fields.rate.override && live.emissionRate === 0 && inherited.emissionRate === 12,
      'Focused particle preview lost isolation');
    await finish(rate(), 'Escape');
    check(!blue(name) && live.emissionRate === 12, 'Cancelled rate remained active');
    label('Emissions').control.click();
    await scene.pendingSaves;
    await settle();
    type(rate(), '3', '37');
    await finish(rate());
    await verifySaved(false);

    await menu('Revert Override', name);
    check(!blue(name) && live.emissionRate === 12 && !live.emissionsEnabled, 'Revert changed another field');
    await scene.stepSceneHistory('undo');
    await settle();
    check(blue(name) && live.emissionRate === 37, 'Undo did not restore the particle override');
    await menu('Apply to Emitter', name);
    check(!blue(name) && inherited.emissionRate === 37, 'Apply did not propagate the particle rate');
    await verifySaved(true);
    await scene.stepSceneHistory('undo');
    await verifySaved(false);
    await scene.stepSceneHistory('redo');
    await verifySaved(true);
    live.emissionRate = 99;
    local.resetRuntime();
    check(live.emissionRate === 37 && !live.emissionsEnabled, 'Reset lost applied rate or local enablement');
  }
  try {
    renderer.scene.addNode(scene.root.renderNode);
    view.render(<Inspector selectedNode={first} />);
    const deadline = performance.now() + 10000;
    do { await settle(); } while ((!first.cubeDrawable || !sibling.cubeDrawable)
      && !scene.treeError && performance.now() < deadline);
    check(first.cubeDrawable && sibling.cubeDrawable, scene.treeError || 'Missing cubes');
    const background = await center();
    check(scene.defaultCameraStatus === 'unassigned', 'First camera became the default automatically');
    await click('Make Active Camera');
    await scene.pendingSaves;
    await settle();
    check(scene.defaultCameraNode === first && scene.defaultCameraRuntime === first.cameraRuntime
      && container.textContent.includes('Scene Default Camera'), 'Selected camera did not become the scene default');
    check(await center() === background, 'Choosing a camera changed the editor view');
    await click('Clear Default Camera');
    await scene.pendingSaves;
    check(scene.defaultCamera === null, 'Clearing the camera did not persist');
    await scene.stepSceneHistory('undo');
    await settle();
    const checkScene = await Scene.fromDescriptor(world);
    check(checkScene.defaultCameraNode?.parent.actualNodeId === first.parent.actualNodeId,
      'Default camera did not restore the right nested placement');
    await verifyCameraNavigation(checkScene, renderer, scene, center);
    await verifyViewportLifecycle(renderer, clips, checkScene, scene);
    checkScene.dispose();
    await verifyCameraMarkers(scene, renderer, first, sibling, center, dragOutside);
    await verifyCameraPreview(scene, renderer, first, sibling, input('X'), clips);
    check(input('X').value === '3' && !blue(), 'Missing inherited transform');
    type(input('X'), '0');
    await settle();
    const cube = await center();
    check(blue() && scene.canUndoScene && first.renderNode.transform[12] === 0 && cube !== background
      && sibling.renderNode.transform[12] === 3, 'Focused edit and rendered placement disagree');
    await finish(input('X'));
    await scene.pendingSaves;
    const saved = boxes(await Scene.fromDescriptor(world));
    check(saved.some(n => n.renderNode.translate[0] === 0) && saved.some(n => n.renderNode.translate[0] === 3),
      'Local transform did not survive reload');
    await menu('Revert Override');
    check(!blue() && await center() === background, 'Revert did not restore the background');
    await scene.stepSceneHistory('undo');
    await settle();
    check(blue() && await center() === cube, 'Undo Revert lost the cube');
    await menu('Apply to Box');
    check(!blue() && sibling.renderNode.translate[0] === 0, 'Apply did not update sibling');
    await scene.stepSceneHistory('undo');
    await settle();
    check(blue() && sibling.renderNode.translate[0] === 3, 'Undo Apply lost local membership');
    await scene.stepSceneHistory('redo');
    await verifyEmitter();
    const reopened = await Scene.fromDescriptor(world);
    check(boxes(reopened).every(n => n.renderNode.translate[0] === 0), 'Redo Apply lost on reload');

    const playback = new Playback(reopened.root, clips);
    view.render(<AnimationDock project={store.project} node={reopened.root} playback={playback} open viewport={null}>
      <Inspector selectedNode={reopened.root} />
    </AnimationDock>);
    await settle();
    await click('Auto-key preview values');
    type(input('X'), '2');
    await finish(input('X'));
    await doc.flush();
    check(!doc.dirty && evaluate(doc.clip, 0).x === 2, doc.error || 'Auto-key did not save');
    await click('Auto-key preview values');
    const revision = doc.revision;
    await click('Record');
    type(input('Z'), '9');
    await finish(input('Z'));
    await click('Discard take');
    await doc.flush();
    check(doc.revision === revision && !doc.dirty, 'Discard saved the take');
    await click('Record');
    type(input('Y'), '5');
    await finish(input('Y'));
    await click('Finish recording');
    await doc.flush();
    const reloaded = new ClipLibrary();
    await reloaded.load(projectId);
    const savedClip = reloaded.find(clipId);
    check(savedClip.revision === revision + 1 && !savedClip.clip.tracks.some(t => t.channels.z),
      'Discarded keys or intermediate recording edits reached storage');
    const recorded = savedClip.clip;
    check(evaluate(recorded, 0).x === 2 && recorded.tracks.some(t => t.channels.y?.some(k => k.value === 5)),
      doc.error || 'Auto-key or recording lost on reload');
    await click('Stop');
    await reopened.pendingSaves;
    check(!reopened.canUndoScene && !reopened.canRedoScene && input('X').value === '0'
      && (await Scene.fromDescriptor(world)).root.renderNode.translate.join() === '0,0,0',
      'Clip edits leaked into the scene');
    await verifyPersistence({
      world, project: store.project, view, container, scene: reopened, boxes, blue, click, menu,
    });
    return { background, cube, particles: 'passed', persistence: 'passed', tracks: recorded.tracks.length };
  } finally {
    view.unmount();
    container.remove();
  }
};
