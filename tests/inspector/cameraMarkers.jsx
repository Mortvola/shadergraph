/* global document, PointerEvent, getComputedStyle */
import { createRoot } from 'react-dom/client';
import SceneOverlay from '../../src/Scene/SceneOverlay';
import { check, settle } from './input.mjs';

export async function verifyCameraMarkers(scene, renderer, first, sibling, draw) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:relative;width:320px;height:200px';
  const root = createRoot(host);
  const frame = async () => { await draw(); await settle(); };
  const buttons = () => [...host.querySelectorAll('[data-kind="camera"]')];
  try {
    renderer.camera.position[0] = 1.5;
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
    const guide = nearPlane().ownerSVGElement;
    const perspective = nearPlane().getAttribute('d');
    check(perspective && getComputedStyle(guide).pointerEvents === 'none'
      && guide.querySelectorAll('path').length === 5, 'Missing or interactive perspective guide');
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

    first.parent.transformRuntime.enabled = false;
    await frame();
    check(getComputedStyle(selected).borderStyle === 'dashed' && selected.title.includes('Inactive'),
      'Disabled ancestor lost camera state');
    const overlay = host.firstElementChild;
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
