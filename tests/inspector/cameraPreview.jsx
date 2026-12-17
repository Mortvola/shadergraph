/* global document, Event, PointerEvent, WheelEvent */
import { createRoot } from 'react-dom/client';
import { observer } from 'mobx-react-lite';
import { useCameraPreview } from '../../src/Scene/CameraPreview';
import SceneViewport from '../../src/SceneViewport';
import { check, settle, finish, type } from './input.mjs';

const Preview = observer(function Preview({ renderer, scene }) {
  const { controls, locked, message } = useCameraPreview(renderer, scene.root);
  return <>
    {controls}
    <div style={{ width: 320, height: 200 }}>
      <SceneViewport renderer={renderer} scene={scene} locked={locked} renderScale={1} outputAspect={1}>
        {message}
      </SceneViewport>
    </div>
  </>;
});

export async function verifyCameraPreview(scene, renderer, first, sibling, input) {
  const host = document.body.appendChild(document.createElement('div'));
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = '.canvas-wrapper { width:100%; height:100%; position:relative }';
  const view = createRoot(host);
  const original = renderer.context.canvas;
  const start = renderer.start;
  renderer.start = () => {};
  const floor = [...renderer.floor.components][0].drawable;
  const add = floor.addInstanceInfo;
  let floors = 0;
  floor.addInstanceInfo = function (...args) { floors++; return add.apply(this, args); };
  const listeners = renderer.frameListeners.size;
  const count = scene.sceneUndo.length;
  const bindings = scene.references.entries.size;
  const draw = async () => { await renderer.renderFrame(100, 0.016); await settle(); };
  const picker = () => host.querySelector('[aria-label="Preview camera"]');
  const change = async (select, value) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  const mode = value => change(host.querySelector('[aria-label="Viewport mode"]'), value);
  try {
    scene.setSelected(sibling);
    view.render(<Preview scene={scene} renderer={renderer} />);
    await settle();
    await draw();
    check(floors === 1, 'Scene missing editor floor');
    const canvas = host.querySelector('canvas');
    const editor = renderer.camera.cameraToWorld.slice();
    const offset = renderer.camera.offset;
    renderer.camera.currentVelocity[0] = 3;
    renderer.camera.moveDirection[2] = 1;
    const [x, y, z] = sibling.transformRuntime.position;
    sibling.transformRuntime.setPosition(x, y, z + 5);
    sibling.cameraRuntime.setLens({ nearClip: 1, farClip: 100 });
    await mode('camera');
    await draw();
    const selected = picker().value;
    check(selected && renderer.sceneView.hasPose(sibling.cameraRuntime), 'Selected placement did not open');
    check(new Set([...picker().options].map(o => o.text)).size === 4, 'Identical camera labels');
    check(!host.querySelector('[data-kind]') && canvas.getBoundingClientRect().width === 200, 'Editor overlays or sizing');
    check(!renderer.camera.currentVelocity[0] && !renderer.camera.moveDirection[2], 'Held navigation continued');
    const rect = canvas.getBoundingClientRect();
    const pointer = (type, dx) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, bubbles: true, clientX: rect.left + dx, clientY: rect.top + 100,
    }));
    pointer('pointerdown', -10);
    check(scene.selectedNode === sibling, 'Bar cleared selection');
    pointer('pointerdown', 100);
    pointer('pointermove', 140);
    pointer('pointerup', 140);
    check(scene.selectedNode === first && first.renderNode.translate[0] === 3, 'Locked mesh picking or dragging');
    for (const ctrlKey of [true, false]) {
      canvas.dispatchEvent(new WheelEvent('wheel', { ctrlKey, deltaY: 20, bubbles: true }));
    }
    type(input, '2');
    await settle();
    await draw();
    check(first.renderNode.transform[12] === 2 && renderer.sceneView.hasPose(sibling.cameraRuntime),
      'Inspector edit lost the preview');
    await finish(input);
    await scene.pendingSaves;
    check(scene.sceneUndo.length === count + 1, 'Inspector edit missing from history');
    await scene.stepSceneHistory('undo');
    await settle();
    check(first.renderNode.translate[0] === 3, 'Could not undo Inspector edit');
    const lens = renderer.sceneView.lens.matrix[0];
    sibling.cameraRuntime.setLens({ fieldOfView: 70 });
    await draw();
    check(picker().value === selected && renderer.sceneView.lens.matrix[0] !== lens, 'Preview unpinned or lens frozen');
    sibling.parent.transformRuntime.enabled = false;
    await settle();
    await draw();
    check(host.textContent.includes('Inactive') && !renderer.submitted.valid, 'Unavailable preview stayed selectable');
    sibling.parent.transformRuntime.enabled = true;
    await settle();
    await draw();
    check(renderer.sceneView.hasPose(sibling.cameraRuntime) && renderer.submitted.valid, 'Preview did not recover');
    check(floors === 1, 'Camera View submitted the editor floor');
    await mode('scene');
    await draw();
    check(floors === 2 && canvas.getBoundingClientRect().width === 320 && !picker() && renderer.camera.offset === offset
      && editor.every((v, i) => renderer.camera.cameraToWorld[i] === v), 'Editor camera changed');
    await mode('camera');
    check(picker().value === selected, 'Mode switch lost the preview');
    const other = [...picker().options].find(o => o.value && o.value !== selected);
    await change(picker(), other.value);
    await draw();
    check(!renderer.sceneView.hasPose(sibling.cameraRuntime) && scene.defaultCameraNode === first
      && scene.sceneUndo.length === count, 'Preview picker changed history or default camera');

    scene.setSelected(null);
    view.render(<Preview key="fresh" scene={scene} renderer={renderer} />);
    await settle();
    await mode('camera');
    await draw();
    check(!picker().value && !renderer.submitted.valid && host.textContent.includes('Choose a camera to preview'),
      'Unassigned preview fell back to the default');
    await change(picker(), selected);
    await draw();
    check(renderer.sceneView.hasPose(sibling.cameraRuntime), 'Unable to choose a camera from the empty state');
  } finally {
    view.unmount();
    host.remove();
    style.remove();
    sibling.parent.transformRuntime.enabled = true;
    sibling.resetRuntime();
    scene.setSelected(null);
    floor.addInstanceInfo = add;
    renderer.start = start;
    renderer.setCanvas(original);
  }
  check(scene.references.entries.size === bindings && renderer.frameListeners.size === listeners
    && renderer.viewMode === 'scene', 'Preview resources retained after close');
}
