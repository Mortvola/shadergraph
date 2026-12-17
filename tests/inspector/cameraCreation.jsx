/* global document, MouseEvent */
import Playback from '../../src/Animation/Playback';
import SceneToolbar from '../../src/Scene/SceneToolbar';
import { AlignmentViewport } from '../../src/Scene/CameraAuthoring';
import { AnimationPreviewActive } from '../../src/AnimationEditor/AnimationDock';
import Scene from '../../src/Scene/Types/Scene';
import { RenderView } from '../../src/Renderer/RenderView';
import { check, settle } from './input.mjs';

export async function verifyCameraCreation({ world, renderer, view, click, clips }) {
  const scene = await Scene.fromDescriptor(world);
  const parent = scene.defaultCameraNode;
  const playback = new Playback(scene.root, clips);
  const original = new RenderView();
  original.setPose(renderer.camera);
  original.lens.matchLens(renderer.view.captureLens());
  const menu = async (mode = 'scene', preview = false) => {
    view.render(<AlignmentViewport.Provider value={{ renderer, mode, playback }}>
      <AnimationPreviewActive.Provider value={preview}>
        <SceneToolbar scene={scene} />
      </AnimationPreviewActive.Provider>
    </AlignmentViewport.Provider>);
    await settle();
    await click('Add scene item');
    const item = [...document.querySelectorAll('div')].find(el => el.textContent === 'Create Camera from View');
    check(item?.previousElementSibling.textContent === 'Create camera', 'Missing camera creation commands');
    return item;
  };
  async function disabled(reason, mode, preview) {
    const item = await menu(mode, preview);
    check(item.getAttribute('aria-disabled') === 'true', 'Creation allowed during ' + reason);
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await settle();
    check(document.getElementById(item.getAttribute('aria-describedby'))?.textContent.includes(reason),
      'Missing disabled reason for ' + reason);
    item.click();
    await settle();
    check(item.isConnected, 'Disabled action closed the menu');
    await click('Add scene item');
  }
  async function create() {
    const item = await menu();
    check(item.getAttribute('aria-disabled') !== 'true', 'Camera creation disabled');
    item.click();
    await scene.pendingSaves;
    await settle();
    check(!scene.saveErrors.size && scene.selectedNode?.cameraRuntime
      && scene.undoSceneLabel === 'Undo Create Camera from View', [...scene.saveErrors.values()].join() || 'Create failed');
    check(scene.defaultCameraNode === parent && renderer.viewMode === 'scene', 'Creation changed the default or mode');
    return scene.selectedNode;
  }

  await disabled('Scene View', 'camera');
  await disabled('Scene View', 'output');
  await disabled('recording', 'scene', true);
  playback.play();
  await disabled('playback');
  playback.pause();
  await disabled('playback');
  playback.stop();
  scene.supportsInitialTransform = false;
  await disabled('Update the server');
  scene.supportsInitialTransform = true;
  const rootCamera = await create();
  check(rootCamera.parent === scene.root && rootCamera.cameraRuntime.projection === 'Perspective'
    && rootCamera.cameraRuntime.nearClip === original.lens.near
    && rootCamera.cameraRuntime.farClip === original.lens.far, 'Root fallback or perspective clips');
  await scene.stepSceneHistory('undo');
  scene.setSelected(parent);
  await scene.commitTransform(parent, { scale: [0, 1, 1] });
  await disabled('zero scale');
  await scene.stepSceneHistory('undo');
  await scene.commitTransform(parent, { rotate: [0.2, -0.5, 1], scale: [-2, 3, 1] });
  const shot = new RenderView();
  const source = scene.root.cameraRuntime;
  scene.root.transformRuntime.setRotation(0.5, 0.3, -0.8);
  source.setLens({ projection: 'Orthographic', orthographicSize: 8, nearClip: -5, farClip: 50 });
  source.evaluateView(shot);
  renderer.matchEditorView(shot);
  scene.root.resetRuntime();
  const child = await create();
  const verify = node => {
    const actual = new RenderView();
    node.cameraRuntime.evaluateView(actual);
    check(actual.cameraToWorld.every((v, i) => Math.abs(v - shot.cameraToWorld[i]) < 1e-5)
      && actual.lens.mode === 'Orthographic' && actual.lens.orthographicSize === 8
      && actual.lens.near === -5 && actual.lens.far === 50
      && node.transformRuntime.scale.every(v => v === 1), 'Created shot lost pose, lens or unit scale');
  };
  check(child.parent === parent, 'Wrong nested placement');
  verify(child);
  renderer.matchEditorView(original);
  await scene.stepSceneHistory('undo');
  check(!parent.children.length, 'Camera undo left a child behind');
  await scene.stepSceneHistory('redo');
  verify(parent.children[0]);
  const reopened = await Scene.fromDescriptor(world);
  verify(reopened.defaultCameraNode.children[0]);
  check(reopened.cameraPlacements.size === 4, 'Created camera leaked into a sibling');
  reopened.dispose();
  await scene.stepSceneHistory('undo');
  await scene.stepSceneHistory('undo');
  check(!scene.canUndoScene && !scene.saveErrors.size, 'Camera creation split history');
  scene.dispose();
}
