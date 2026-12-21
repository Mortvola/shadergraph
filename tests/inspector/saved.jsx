/* global window, document, getComputedStyle, performance */
import { createRoot } from 'react-dom/client';
import { AlignmentViewport } from '../../src/Scene/CameraAuthoring';
import { RenderView } from '../../src/Renderer/RenderView';
import Inspector from '../../src/Inspector/Inspector';
import { verifyViewportLifecycle } from './viewportLifecycle.jsx';
import { verifyLatheInheritance } from './latheInheritance.jsx';
import { verifyMeshInspector } from './mesh.jsx';
import { verifyCameraCreation } from './cameraCreation.jsx';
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

window.verifySavedInspector = async ({
  world, meshStage, table, frame, room, legacyBox, projectId, clipId,
}, dragOutside, press) => {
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
  async function menu(action, name, current = scene, expectedFailure) {
    label(name).click();
    await settle();
    const entry = [...document.querySelectorAll('div')].find(el => el.textContent === action);
    check(entry, 'Missing ' + action);
    entry.click();
    await current.pendingSaves;
    await settle();
    const errors = [...current.saveErrors.values()].join();
    if (expectedFailure) check(expectedFailure.test(errors), 'Unexpected outcome for ' + action + ' ' + errors);
    else check(!current.saveErrors.size, 'Save failed for ' + action + ' ' + errors);
  }
  async function click(name) {
    const button = [...container.querySelectorAll('button')].find(el =>
      el.getAttribute('aria-label') === name || el.textContent.trim() === name);
    check(button && !button.disabled, 'Missing or disabled ' + name);
    button.click();
    await settle();
  }
  const alignment = () => [...container.querySelectorAll('button')].find(el =>
    el.textContent === 'Align Camera to View');
  async function verifyAlignment() {
    scene.setSelected(first);
    const playback = new Playback(scene.root, clips);
    view.render(<AlignmentViewport.Provider value={{ renderer, playback, mode: 'scene' }}>
      <Inspector selectedNode={first} />
    </AlignmentViewport.Provider>);
    await settle();
    const original = new RenderView();
    original.setPose(renderer.camera);
    original.lens.matchLens(renderer.view.captureLens());
    const evaluated = new RenderView();
    const matrix = node => {
      node.cameraRuntime.evaluateView(evaluated);
      return evaluated.cameraToWorld.slice();
    };
    const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-5);
    const count = scene.sceneUndo.length;
    playback.play();
    await settle();
    check(alignment().disabled, 'Playback allowed authored alignment');
    playback.pause();
    await settle();
    check(alignment().disabled, 'Pause allowed authored alignment');
    first.transformRuntime.setRotation(0.3, 0.4, 1.2);
    first.cameraRuntime.setLens({ projection: 'Orthographic', orthographicSize: 7, nearClip: -2, farClip: 80 });
    const shot = matrix(first);
    await click('Align View to Camera');
    check(same(renderer.camera.cameraToWorld, shot) && renderer.view.lens.mode === 'Orthographic'
      && renderer.view.lens.orthographicSize === 7 && renderer.view.lens.near === -2 && renderer.view.lens.far === 80,
    'Read-only alignment missed evaluated pose or lens');
    check(scene.sceneUndo.length === count && playback.active && !playback.playing, 'Alignment changed playback or history');
    playback.stop();
    await scene.commitTransform(first.parent, { scale: [0, 2, 1] });
    await settle();
    check(alignment().disabled && alignment().title.includes('zero scale'), 'Singular parent did not block alignment');
    await click('Align View to Camera');
    check(same(renderer.camera.cameraToWorld, matrix(first)), 'Singular parent blocked reading the world pose');
    renderer.camera.matchPose({ cameraToWorld: shot });
    await scene.stepSceneHistory('undo');
    await scene.commitTransform(first.parent, { scale: [-1, 2, 1], rotate: [0.2, 1, 0] });
    await settle();
    const prior = matrix(first);
    const other = matrix(sibling);
    await click('Align Camera to View');
    await scene.pendingSaves;
    await settle();
    check(scene.undoSceneLabel === 'Undo Align Camera to View' && scene.sceneUndo.length === count + 2,
      'Expected a single labeled alignment edit');
    check(same(matrix(first), shot) && same(matrix(sibling), other) && first.cameraRuntime.projection === 'Perspective'
      && scene.defaultCameraNode === first && scene.selectedNode === first, 'Alignment changed lens, sibling or selection');
    const reload = await Scene.fromDescriptor(world);
    check(same(matrix(reload.defaultCameraNode), shot), 'Aligned placement changed on reload');
    reload.dispose();
    await scene.stepSceneHistory('undo');
    check(same(matrix(first), prior), 'Alignment undo left a partial pose');
    await scene.stepSceneHistory('redo');
    check(same(matrix(first), shot), 'Alignment redo lost the pose');
    await scene.commitTransform(sibling, { translate: [11, 0, 0] });
    await scene.stepSceneHistory('undo');
    await settle();
    await click('Align Camera to View');
    await scene.pendingSaves;
    check(scene.canRedoScene && scene.sceneUndo.length === count + 2, 'Equivalent alignment cleared redo');
    await scene.stepSceneHistory('undo');
    await scene.stepSceneHistory('undo');
    check(scene.sceneUndo.length === count && !scene.saveErrors.size, 'Alignment did not restore the hierarchy');
    const isolated = await Scene.fromDescriptor(world);
    const placement = isolated.defaultCameraNode;
    check(await isolated.pushTree(placement.id, placement.sceneId), isolated.treeError);
    isolated.setSelected(isolated.root);
    view.render(<AlignmentViewport.Provider value={{ renderer, mode: 'scene' }}>
      <Inspector selectedNode={isolated.root} />
    </AlignmentViewport.Provider>);
    await settle();
    await click('Align Camera to View');
    await isolated.pendingSaves;
    check(same(matrix(isolated.root), shot) && isolated.undoSceneLabel === 'Undo Align Camera to View',
      'Prefab isolation did not align the source camera');
    await isolated.stepSceneHistory('undo');
    check(!isolated.saveErrors.size, 'Isolated alignment undo failed');
    isolated.dispose();
    view.render(<Inspector selectedNode={first} />);
    renderer.matchEditorView(original);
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
    const mockView = store.mainView;
    store.mainView = renderer;
    scene.renderScene();
    view.render(<Inspector selectedNode={scene.root} />);
    await settle();
    await click('Add Component');
    const probeItem = [...document.querySelectorAll('div')].find(el => el.textContent === 'Reflection Probe');
    check(probeItem, 'Missing Reflection Probe menu item');
    probeItem.click();
    await scene.pendingSaves;
    await settle();
    check(scene.activeProbeNode === scene.root && label('Size X')?.control.value === '5',
      'First probe did not become active or display its size');
    const runtime = scene.probeRuntime;
    const timeout = performance.now() + 15000;
    while (runtime.blocked && performance.now() < timeout) await settle();
    check(!runtime.blocked && runtime.status === 'Needs capture', runtime.blocked || 'Unexpected capture');
    const count = scene.sceneUndo.length;
    const job = runtime.refresh();
    runtime.cancel();
    await job;
    check(runtime.status === 'Needs capture' && !renderer.probeBinding, 'Cancelled capture published');
    const refresh = renderer.refreshProbe;
    try {
      renderer.refreshProbe = async () => { throw new Error('Test capture failure'); };
      await click('Refresh');
      check(runtime.status === 'Failed' && runtime.error === 'Test capture failure', 'Missing capture error');
    } finally {
      renderer.refreshProbe = refresh;
    }
    await click('Retry capture');
    while (runtime.status === 'Capturing' && performance.now() < timeout) await settle();
    check(runtime.status === 'Ready' && renderer.probeBinding && scene.sceneUndo.length === count,
      runtime.error || 'Manual refresh created history or did not publish');
    const captured = renderer.probeBinding;
    const size = label('Size X').control;
    type(size, '8');
    await finish(size);
    await scene.pendingSaves;
    await settle();
    check(runtime.status === 'Ready' && renderer.probeBinding === captured, 'Box edit invalidated radiance');
    await scene.commitTransform(first, { translate: [4, 0, 0] });
    await settle();
    check(runtime.status === 'Stale' && renderer.probeBinding === captured, 'Geometry edit lost stale capture');
    await scene.stepSceneHistory('undo');
    await settle();
    await runtime.refresh();
    check(runtime.status === 'Ready' && renderer.probeBinding !== captured, runtime.error || 'Refresh after undo');
    await scene.stepSceneHistory('redo');
    await settle();
    check(runtime.status === 'Stale', 'Redo did not mark probe stale');
    await scene.stepSceneHistory('undo');
    await settle();
    await scene.commitTransform(scene.root, { translate: [2, 0, 0] });
    await settle();
    check(runtime.status === 'Needs capture' && !renderer.probeBinding, 'Moved probe retained its cube');
    await scene.stepSceneHistory('undo');
    await settle();
    await runtime.refresh();
    check(runtime.status === 'Ready', runtime.error || 'Capture after probe move');
    const savedProbe = await Scene.fromDescriptor(world);
    check(savedProbe.activeProbeNode?.sceneObject.components.ReflectionProbe.sizeX.get() === 8,
      'Probe size or selection did not persist');
    savedProbe.dispose();
    await click('Clear Active Probe');
    await scene.pendingSaves;
    await settle();
    check(!scene.activeProbe && !renderer.probeBinding, 'Probe selection was not cleared');
    await click('Make Active Probe');
    await scene.pendingSaves;
    await settle();
    check(scene.activeProbeNode === scene.root, 'Probe was not reselected');
    await click('Remove Reflection Probe');
    await scene.pendingSaves;
    await settle();
    check(!scene.activeProbe && !label('Size X') && !scene.saveErrors.size, 'Probe removal failed');
    scene.removeScene();
    store.mainView = mockView;
    renderer.scene.addNode(scene.root.renderNode);
    view.render(<Inspector selectedNode={first} />);
    const deadline = performance.now() + 10000;
    do { await settle(); } while ((!first.cubeDrawable || !sibling.cubeDrawable)
      && !scene.treeError && performance.now() < deadline);
    check(first.cubeDrawable && sibling.cubeDrawable, scene.treeError || 'Missing cubes');
    const depth = label('Size Z').control;
    type(depth, '7');
    await settle();
    check(blue('Size Z'), 'Probe override was not marked while focused');
    await finish(depth);
    await scene.pendingSaves;
    await menu('Revert Override', 'Size Z');
    check(!blue('Size Z') && depth.value === '5', 'Probe revert failed');
    type(depth, '9');
    await finish(depth);
    await scene.pendingSaves;
    await menu('Apply to Box', 'Size Z');
    check(!blue('Size Z') && sibling.sceneObject.components.ReflectionProbe.sizeZ.get() === 9,
      'Probe apply did not propagate to its sibling');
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
    await verifyCameraPreview(scene, renderer, first, sibling, input('X'), clips, dragOutside);
    await verifyMeshInspector({
      world, meshStage, table, legacyBox, view, click, label, blue, menu, press, dragOutside,
    });
    await verifyLatheInheritance({ frame, room, view, click, label, blue, menu });
    await verifyCameraCreation({ world, renderer, view, click, clips });
    await verifyAlignment();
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
    reopened.setSelected(reopened.root);
    view.render(<AnimationDock project={store.project} node={reopened.root} playback={playback} open viewport={null}>
      <AlignmentViewport.Provider value={{ renderer, playback, mode: 'scene' }}>
        <Inspector selectedNode={reopened.root} />
      </AlignmentViewport.Provider>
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
    check(alignment().disabled, 'Recording allowed authored alignment');
    type(input('Z'), '9');
    await finish(input('Z'));
    await click('Discard take');
    check(alignment().disabled, 'Clip preview allowed authored alignment');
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
