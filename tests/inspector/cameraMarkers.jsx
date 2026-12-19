/* global document, PointerEvent, getComputedStyle */
import { createRoot } from 'react-dom/client';
import SceneOverlay from '../../src/Scene/SceneOverlay';
import { captureCameraOutput } from './cameraOutput.mjs';
import { check, settle } from './input.mjs';

export async function verifyCameraMarkers(scene, renderer, first, sibling, draw, dragOutside) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;top:20px;left:20px;z-index:1000;width:320px;height:200px';
  const root = createRoot(host);
  const frame = async () => { await draw(); await settle(); };
  const buttons = () => [...host.querySelectorAll('[data-kind="camera"]')];
  try {
    renderer.camera.position[0] = 1.5;
    const verifyOutput = await captureCameraOutput(renderer);
    root.render(<SceneOverlay renderer={renderer} scene={scene} />);
    await settle();
    await frame();
    const light = host.querySelector('[data-kind="light"]');
    const cameras = buttons();
    check(cameras.length === 3 && light, 'Missing camera placement or directional light');
    const paired = cameras.find(button => button.style.marginLeft === '15px');
    check(paired && paired.getBoundingClientRect().left > light.getBoundingClientRect().right,
      'Light and camera icons overlap on the same node');
    const selected = cameras.find(button => button.title.includes('Default camera'));
    const other = cameras.find(button => button !== selected && button !== paired);
    check(selected?.querySelectorAll('svg').length === 2 && selected.offsetWidth === 24, 'Default camera badge');
    await scene.setDefaultCamera(null);
    await settle();
    check(selected.querySelectorAll('svg').length === 1, 'Cleared camera retained its star');
    await scene.stepSceneHistory('undo');
    await settle();
    check(selected.querySelectorAll('svg').length === 2, 'Undo failed to restore the star');
    const nearPlane = () => host.querySelector('path[data-plane="near"]');
    check(!nearPlane(), 'Unselected default camera showed a guide');
    other.click();
    await settle();
    check(scene.selectedNode === sibling && scene.defaultCameraNode === first
      && other.getAttribute('aria-pressed') === 'true', 'Camera selection changed default or chose sibling');
    await frame();
    const box = host.querySelector('[data-probe="bounds"]');
    const fade = host.querySelector('[data-probe="fade"]');
    check(box?.getAttribute('d') && fade?.getAttribute('d') && box.getAttribute('d') !== fade.getAttribute('d')
      && getComputedStyle(box).pointerEvents === 'none', 'Missing or interactive reflection probe bounds');
    const guide = nearPlane().ownerSVGElement;
    const perspective = nearPlane().getAttribute('d');
    check(perspective && getComputedStyle(guide).pointerEvents === 'none'
      && guide.querySelectorAll('path').length === 5, 'Missing or interactive perspective guide');
    await verifyOutput();
    const canvas = renderer.context.canvas;
    // Compare the marker and the first near corner with the rendered camera model.
    const aligned = () => {
      const bounds = host.getBoundingClientRect();
      const marker = other.getBoundingClientRect();
      const x = bounds.width / 2 + (3 - renderer.camera.position[0]) * bounds.height / (10 * Math.tan(Math.PI / 8));
      check(Math.abs(marker.left + marker.width / 2 - bounds.left - x) < 0.1, 'Marker drift after resize or pan');
      const corner = nearPlane().getPointAtLength(0).matrixTransform(nearPlane().getScreenCTM());
      const halfWidth = 0.1 * Math.tan(Math.PI / 8) * bounds.width / bounds.height;
      const left = bounds.width / 2 + (3 - renderer.camera.position[0] - halfWidth)
        * bounds.height / (10.2 * Math.tan(Math.PI / 8));
      check(Math.abs(corner.x - bounds.left - left) < 0.1, 'Frustum drift after resize or pan');
    };
    aligned();
    canvas.width = 480;
    host.style.width = '480px';
    renderer.camera.position[0] = 2;
    await frame();
    aligned();
    canvas.width = 320;
    host.style.width = '320px';
    renderer.camera.position[0] = 1.5;
    await frame();
    sibling.cameraRuntime.setLens({ projection: 'Orthographic', nearClip: -1, farClip: 3, orthographicSize: 0.5 });
    await frame();
    check(nearPlane().getAttribute('d') !== perspective && guide.querySelectorAll('path').length === 4
      && guide.querySelector('path[data-plane="far"]').getAttribute('d'), 'Live lens change left stale guide');
    sibling.resetRuntime();
    scene.setSelected(sibling.parent);
    await settle();
    check(!nearPlane(), 'Camera guide survived selection of a non-camera');
    light.click();
    await settle();
    check(scene.selectedNode === scene.root && paired.getAttribute('aria-pressed') === 'true', 'Shared light selection');

    await scene.setComponentPresence(scene.root, 'Camera', null);
    await frame();
    check(!nearPlane() && buttons().length === 2 && light.style.marginLeft === '0px',
      'Removed camera left a guide or displaced its light');
    await scene.stepSceneHistory('undo');
    await settle();
    await frame();
    check(nearPlane() && buttons().length === 3, 'Undo did not restore the selected guide');
    scene.root.lightRuntime.lightType = 'spot';
    await frame();
    check(nearPlane() && host.querySelector('[data-handle="aim"]'), 'Spotlight and camera guides must coexist');
    scene.root.lightRuntime.lightType = 'directional';
    scene.setSelected(first);
    await settle();
    await frame();
    const overlay = host.firstElementChild;
    const before = scene.sceneUndo.length;
    let captured = false;
    let released = false;
    overlay.addEventListener('gotpointercapture', () => { captured = true; }, { once: true });
    overlay.addEventListener('lostpointercapture', () => { released = true; }, { once: true });
    const bounds = selected.getBoundingClientRect();
    await dragOutside({ x: bounds.left + 12, y: bounds.top + 12, outside: overlay.getBoundingClientRect().right + 30 });
    await scene.pendingSaves;
    await settle();
    check(captured && released && first.renderNode.translate[0] > 3 && sibling.renderNode.translate[0] === 3
      && scene.sceneUndo.length === before + 1, 'Pointer capture failed outside viewport');
    await scene.stepSceneHistory('undo');
    check(first.renderNode.translate[0] === 3 && scene.defaultCameraNode === first, 'Captured drag undo');

    first.parent.transformRuntime.enabled = false;
    await frame();
    check(getComputedStyle(selected).borderStyle === 'dashed' && selected.title.includes('Inactive'),
      'Disabled ancestor lost camera state');
    // Synthetic events cannot capture an OS pointer. Send captured events directly to the overlay.
    let captures = 0;
    overlay.setPointerCapture = () => { captures++; };
    const pointer = (target, type, dx) => target.dispatchEvent(new PointerEvent(type,
      { bubbles: true, pointerId: 1, clientX: 200 + dx, clientY: 100, button: 0 }));
    const edits = scene.sceneUndo.length;
    pointer(selected, 'pointerdown', 0);
    pointer(overlay, 'pointerup', 2);
    await scene.pendingSaves;
    check(scene.selectedNode === first && first.renderNode.translate[0] === 3
      && scene.sceneUndo.length === edits, 'Short click dragged the inactive camera');
    await settle();
    await frame();
    check(getComputedStyle(nearPlane()).strokeDasharray !== 'none', 'Inactive guide should be dashed');
    pointer(selected, 'pointerdown', 0);
    pointer(overlay, 'pointermove', -10);
    pointer(overlay, 'pointerup', -20);
    await scene.pendingSaves;
    check(captures === 2 && first.renderNode.translate[0] < 3 && sibling.renderNode.translate[0] === 3
      && scene.sceneUndo.length === edits + 1, 'Nested camera drag did not produce one isolated edit');
    await scene.stepSceneHistory('undo');
    check(first.renderNode.translate[0] === 3 && scene.defaultCameraNode === first, 'Camera drag undo');
    pointer(selected, 'pointerdown', 0);
    pointer(overlay, 'pointermove', 12);
    pointer(overlay, 'pointercancel', 12);
    await scene.pendingSaves;
    check(first.renderNode.translate[0] === 3 && scene.sceneUndo.length === edits && scene.canRedoScene,
      'Cancelling a camera drag lost the start position or redo');
    first.parent.transformRuntime.enabled = true;
    first.parent.transformRuntime.setScale(0, 1, 1);
    await frame();
    scene.setSelected(null);
    pointer(selected, 'pointerdown', 0);
    check(scene.selectedNode === first && captures === 3, 'Singular parent must allow selection only');
    first.parent.transformRuntime.setScale(1, 1, 1);
    renderer.camera.position[0] = -20;
    await frame();
    check(buttons().length === 0, 'Off-screen camera icons remained visible');
  } finally {
    root.unmount();
    host.remove();
    renderer.camera.position[0] = 0;
    scene.setSelected(null);
  }
}


export async function verifyCameraNavigation(reopened, renderer, original, draw) {
  const host = document.body.appendChild(document.createElement('div'));
  const view = createRoot(host);
  const listenerCount = renderer.frameListeners.size;
  const placement = reopened.defaultCameraNode;
  renderer.camera.position[0] = 1.5;
  renderer.removeSceneNode(original.root.renderNode, true);
  view.render(<SceneOverlay renderer={renderer} scene={reopened} />);
  async function verify(count, hasDefault) {
    renderer.addSceneNode(reopened.root.renderNode);
    try {
      await settle();
      await draw();
      await settle();
      const cameras = [...host.querySelectorAll('[data-kind="camera"]')];
      check(cameras.length === count && cameras.some(button => button.title.includes('Default camera')) === hasDefault,
        'Camera markers did not follow prefab navigation');
      check(!!host.querySelector('[data-plane]') === !!reopened.selectedNode, 'Stale guide during navigation');
    } finally {
      renderer.removeSceneNode(reopened.root.renderNode);
    }
  }
  try {
    reopened.setSelected(placement);
    await verify(3, true);
    check(await reopened.pushTree(placement.id, placement.sceneId), reopened.treeError);
    await verify(1, false);
    check(await reopened.popTree(), reopened.treeError);
    await verify(3, true);
    check(!reopened.cameraPlacements.has(placement)
      && reopened.defaultCameraNode.parent.actualNodeId === placement.parent.actualNodeId,
    'Return from isolation retained the old placement or selected its sibling');
  } finally {
    view.unmount();
    renderer.camera.position[0] = 0;
    renderer.addSceneNode(original.root.renderNode);
  }
  check(renderer.frameListeners.size === listenerCount, 'Camera listeners survived scene close');
}
