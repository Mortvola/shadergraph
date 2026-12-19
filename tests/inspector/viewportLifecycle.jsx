/* global document, Event, PointerEvent */
import { createRoot } from 'react-dom/client';
import { store } from '../../src/State/store';
import { Preview } from './cameraPreview.jsx';
import { check, settle } from './input.mjs';

export async function verifyViewportLifecycle(renderer, clips, scene, original) {
  const saved = { main: store.mainView, start: renderer.start, canvas: renderer.context.canvas };
  const host = document.body.appendChild(document.createElement('div'));
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = '.canvas-wrapper { width:100%; height:100%; position:relative }';
  const view = createRoot(host);
  const listeners = renderer.frameListeners.size;
  const selectedId = scene.defaultCameraNode.parent.actualNodeId;
  const show = async current => {
    current.renderScene();
    view.render(<Preview scene={current} renderer={renderer} clips={clips} />);
    await settle();
  };
  const draw = async () => { await renderer.renderFrame(100, 0.016); await settle(); };
  const mode = async value => {
    const select = host.querySelector('[aria-label="Viewport mode"]');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  const restored = previous => {
    check(renderer.viewMode === 'scene' && !renderer.preview && !renderer.submitted.valid, 'Stale view or picking');
    check(renderer.playback !== previous && !previous.active && !renderer.playback.active,
      'Playback survived a root replacement');
    check(scene.references.entries.size === 0 && !scene.cancelViewportDrag, 'Stale binding or drag');
    check(renderer.frameListeners.size === listeners + 2, 'Stale guide or missing frame listeners');
  };

  try {
    store.mainView = renderer;
    renderer.start = () => {};
    renderer.removeSceneNode(original.root.renderNode, true);
    renderer.camera.position[0] = 3;
    await show(scene);
    await draw();
    const placement = scene.defaultCameraNode;
    const canvas = host.querySelector('canvas');
    const bounds = canvas.getBoundingClientRect();
    let captured;
    canvas.setPointerCapture = id => { captured = id; };
    canvas.hasPointerCapture = id => captured === id;
    canvas.releasePointerCapture = () => { captured = undefined; };
    const pointer = (type, dx) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 4, bubbles: true, clientX: bounds.left + 160 + dx, clientY: bounds.top + 100,
    }));
    pointer('pointerdown', 0);
    const dragged = scene.selectedNode;
    pointer('pointermove', 15);
    check(captured === 4 && dragged.renderNode.translate[0] !== 3, 'Mesh drag did not start');
    const before = renderer.playback;
    check(await scene.pushTree(placement.id, placement.sceneId), scene.treeError);
    await show(scene);
    check(!captured && dragged.renderNode.translate[0] === 3 && !scene.canUndoScene, 'Navigation committed drag');
    restored(before);
    await draw();
    scene.setSelected(scene.root);
    await mode('camera');
    await draw();
    const isolated = renderer.playback;
    check(renderer.sceneView.hasPose(scene.root.cameraRuntime), 'Isolated camera preview failed');
    const preference = host.querySelector('input[type=checkbox]');
    preference.click();
    await settle();
    host.querySelector('[aria-label="Play scene"]').click();
    await settle();
    check(isolated.active && renderer.viewMode === 'output', 'Automatic Output did not start');
    check(await scene.popTree(), scene.treeError);
    await show(scene);
    restored(isolated);
    preference.click();
    await settle();
    check(renderer.camera.position[0] === 3 && scene.defaultCameraNode.parent.actualNodeId === selectedId
      && scene.defaultCameraNode !== placement, 'Lost editor pose or default placement');
    await mode('output');
    await draw();
    check(renderer.sceneView.hasPose(scene.defaultCameraRuntime), 'Output used an obsolete placement');

    await mode('scene');
    scene.setSelected(scene.defaultCameraNode);
    await mode('camera');
    const session = renderer.playback;
    session.seek(0);
    check(scene.references.entries.size === 2, 'Preview and playback did not own independent bindings');
    scene.removeScene();
    await show(original);
    restored(session);
    const other = renderer.playback;
    await mode('output');
    original.removeScene();
    await scene.refreshCachedSelections();
    await show(scene);
    restored(other);
    check(scene.defaultCameraNode.parent.actualNodeId === selectedId, 'Cached return changed default placement');
    await draw();
    check(host.querySelectorAll('[data-kind=camera]').length === 3, 'Cached scene lost markers');
    await verifyOverlayRecovery(host, scene, renderer, mode, draw);
  } finally {
    view.unmount();
    scene.removeScene();
    original.removeScene();
    renderer.camera.position[0] = 0;
    renderer.start = saved.start;
    renderer.setCanvas(saved.canvas);
    renderer.addSceneNode(original.root.renderNode);
    store.mainView = saved.main;
    style.remove();
    host.remove();
  }
  check(renderer.frameListeners.size === listeners && !renderer.playback, 'Viewport leaked after close');
}

// Use the same mounted viewport while changing modes and restoring components.
async function verifyOverlayRecovery(host, scene, renderer, mode, draw) {
  renderer.camera.position[0] = 1.5;
  scene.setSelected(scene.root);
  scene.root.lightRuntime.lightType = 'spot';
  await draw();
  const begin = selector => {
    const button = host.querySelector(selector);
    const overlay = button.parentElement;
    let captured;
    overlay.setPointerCapture = id => { captured = id; };
    overlay.hasPointerCapture = id => captured === id;
    overlay.releasePointerCapture = () => { captured = undefined; };
    button.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 7, button: 0, bubbles: true, clientX: 100, clientY: 100,
    }));
    check(captured === 7 && scene.cancelViewportDrag, 'Missing overlay capture');
    overlay.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 7, bubbles: true, clientX: 120, clientY: 100,
    }));
    return () => check(!captured && !scene.cancelViewportDrag, 'Mode switch retained capture');
  };
  const count = scene.sceneUndo.length;
  const aim = begin('[data-handle=aim]');
  await mode('camera');
  aim();
  await draw();
  const retired = scene.root.cameraRuntime;
  check(renderer.sceneView.hasPose(retired), 'Selected root camera unavailable');
  await scene.setComponentPresence(scene.root, 'Camera', null);
  await draw();
  check(!retired.active && !renderer.submitted.valid && host.textContent.includes('Incompatible target'),
    'Removed component left a stale preview');
  await scene.stepSceneHistory('undo');
  await draw();
  check(renderer.sceneView.hasPose(scene.root.cameraRuntime) && scene.root.cameraRuntime !== retired,
    'Undo failed to rebind the preview');
  await mode('scene');
  await draw();
  const marker = begin('[data-kind=camera][aria-pressed=true]');
  await mode('output');
  marker();
  await scene.pendingSaves;
  check(scene.sceneUndo.length === count, 'Cancelled overlay drag added a history entry');
}
