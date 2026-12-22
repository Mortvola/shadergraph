/* global window, document, Event, PointerEvent, WheelEvent, localStorage */
import { checkComparison } from './outputComparison.mjs';
import { createRoot } from 'react-dom/client';
import { observer } from 'mobx-react-lite';
import CameraPilotSession from '../../src/Scene/CameraPilotSession';
import { useCameraPreview } from '../../src/Scene/CameraPreview';
import SceneTransport from '../../src/AnimationEditor/SceneTransport';
import { checkFrame, checkReference, loadPhoto, photoFile } from './cameraReference.mjs';
import { capture } from './cameraOutput.mjs';
import SceneViewport from '../../src/SceneViewport';
import { check, settle, finish, type } from './input.mjs';

export const Preview = observer(function Preview({ renderer, scene, clips, scale = 1, aspect = 1 }) {
  const { controls, mode, message, overlay, playPreference, onScenePlay, playback, pilot } =
    useCameraPreview(renderer, scene.root, clips, scale);
  return <>
    {controls}
    {playPreference}
    <SceneTransport playback={playback} onScenePlay={onScenePlay} />
    <div style={{ width: 320, height: 200 }}>
      <SceneViewport renderer={renderer} scene={scene} mode={mode} pilot={pilot} renderScale={scale} outputAspect={aspect}>
        {overlay}{message}
      </SceneViewport>
    </div>
  </>;
});

export async function verifyCameraPreview(scene, renderer, first, sibling, input, clips, dragOutside) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;left:10px;top:10px;width:600px;z-index:1000';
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
    view.render(<Preview scene={scene} renderer={renderer} clips={clips} />);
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
    const pilot = CameraPilotSession.open(sibling, renderer, () => false);
    const start = pilot.begin();
    const desired = start.cameraToWorld.slice();
    desired[12] += 2;
    scene.setSelected(first);
    check(pilot.preview({ cameraToWorld: desired }), 'Pilot lost the pinned camera after selection');
    await draw();
    check(renderer.sceneView.position[0] === desired[12] && sibling.transformRuntime.position[0] === x
      && picker().value === selected && scene.defaultCameraNode === first, 'Preview changed the wrong placement');
    pilot.cancel();
    await draw();
    check(renderer.sceneView.position[0] === start.cameraToWorld[12] && !scene.cancelViewportDrag
      && scene.sceneUndo.length === count && editor.every((v, i) => v === renderer.camera.cameraToWorld[i]),
    'Pilot cancellation changed history or editor navigation');
    scene.setSelected(sibling);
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
    const button = text => [...host.querySelectorAll('button')].find(item => item.textContent === text);
    const enter = async () => {
      const toggle = button('Pilot Camera');
      check(toggle && !toggle.disabled, 'Pilot unavailable for an editable camera');
      toggle.click();
      await settle();
      check(button('Exit Pilot') && !button('Pilot Camera') && picker().value === selected,
        'Exit Pilot did not replace the pilot button beside the pinned camera');
    };
    let captured = 0;
    let released = 0;
    canvas.addEventListener('gotpointercapture', () => captured++);
    canvas.addEventListener('lostpointercapture', () => released++);
    const drag = async (button, escape = false) => {
      const bounds = canvas.getBoundingClientRect();
      await dragOutside({ x: bounds.left + 100, y: bounds.top + 100, outside: bounds.right + 20, button, escape });
      await scene.pendingSaves;
      await settle();
      check(!scene.cancelViewportDrag && captured === released && captured > 0, 'Pilot capture was not released');
    };
    const pilotPhoto = await loadPhoto(host, await photoFile());
    const backing = canvas.height;
    view.render(<Preview scene={scene} renderer={renderer} clips={clips} scale={2} aspect={4/3} />);
    await settle();
    check(canvas.height === backing * 2, 'Render scale did not change backing size');
    checkFrame(host);
    view.render(<Preview scene={scene} renderer={renderer} clips={clips} />);
    await settle();
    checkFrame(host);
    button('Reference').click();
    await settle();
    await enter();
    check(pilotPhoto.isConnected, 'Pilot entry hid the reference');
    scene.setSelected(sibling);
    await drag('left');
    check(scene.selectedNode === sibling && picker().value === selected && scene.defaultCameraNode === first,
      'Look gesture picked a mesh or switched camera');
    check(scene.sceneUndo.length === count + 1 && scene.undoSceneLabel === 'Undo Pilot Camera'
      && Math.abs(sibling.transformRuntime.rotation[1] + Math.PI * 24 / 180) < 1e-5
      && sibling.transformRuntime.position[2] === z + 5 && sibling.cameraRuntime.fieldOfView === 70,
    'Look did not produce one rotation-only edit');
    const look = sibling.transformRuntime.rotation.slice();
    check(button('Exit Pilot') && pilotPhoto.isConnected, 'Saving exited pilot mode or lost the reference');
    await drag('left', true);
    check(button('Pilot Camera') && scene.sceneUndo.length === count + 1
      && look.every((v, i) => v === sibling.renderNode.angles[i]), 'Escape failed to restore the last shot');
    await scene.stepSceneHistory('undo');
    sibling.transformRuntime.setRotation(0, 0, Math.PI / 2);
    sibling.cameraRuntime.setLens({ projection: 'Orthographic', orthographicSize: 5 });
    await draw();
    await enter();
    await drag('middle');
    check(scene.sceneUndo.length === count + 1 && captured === 3
      && Math.abs(sibling.transformRuntime.position[1] - (y - 6)) < 1e-5
      && Math.abs(sibling.transformRuntime.position[0] - x) < 1e-5
      && sibling.cameraRuntime.orthographicSize === 5, 'Middle drag did not pan along rolled camera axes');
    button('Exit Pilot').click();
    await settle();
    check(button('Pilot Camera'), 'Explicit exit did not relock Camera View');
    await scene.stepSceneHistory('undo');
    sibling.resetRuntime();
    await enter();
    const scroll = (deltaX, deltaY, ctrlKey = false, metaKey = false) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX, deltaY, ctrlKey, metaKey });
      host.querySelector('canvas').dispatchEvent(event);
      check(event.defaultPrevented, 'Viewport input allowed browser scrolling or zoom');
    };
    const idle = async () => {
      await new Promise(resolve => window.setTimeout(resolve, 300));
      await scene.pendingSaves;
      await settle();
    };
    scroll(25, 0);
    scroll(25, 0);
    check(scene.sceneUndo.length === count && scene.cancelViewportDrag
      && Math.abs(sibling.renderNode.angles[1] - Math.PI / 18) < 1e-5
      && sibling.renderNode.translate[2] === z, 'Scroll did not preview a stationary turn');
    await idle();
    check(scene.sceneUndo.length === count + 1 && !scene.cancelViewportDrag
      && Math.abs(sibling.transformRuntime.rotation[1] - Math.PI / 18) < 1e-5,
    'Scroll burst did not commit one look edit');
    const dollyLens = sibling.cameraRuntime.fieldOfView;
    scroll(0, -160, true);
    scroll(0, -160, true);
    await idle();
    check(scene.sceneUndo.length === count + 2 && sibling.cameraRuntime.fieldOfView === dollyLens
      && Math.abs(sibling.transformRuntime.position[0] - (x - Math.sin(Math.PI / 18))) < 1e-5
      && Math.abs(sibling.transformRuntime.position[2] - (z - Math.cos(Math.PI / 18))) < 1e-5,
    'Pinch did not dolly along the viewing axis');
    scroll(0, 30);
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    await idle();
    check(button('Pilot Camera') && !scene.cancelViewportDrag && scene.sceneUndo.length === count + 2
      && Math.abs(sibling.renderNode.angles[0]) < 1e-5, 'Escape left a wheel edit pending');
    await scene.stepSceneHistory('undo');
    await scene.stepSceneHistory('undo');
    await enter();
    canvas.addEventListener('gotpointercapture', () => scroll(0, 160, true), { once: true });
    await drag('left');
    await idle();
    check(scene.sceneUndo.length === count + 1 && Math.abs(sibling.transformRuntime.position[2] - z - 0.5) < 1e-5
      && Math.abs(sibling.transformRuntime.rotation[1] + Math.PI * 24 / 180) < 1e-5,
    'Overlapping wheel and drag did not produce one combined edit');
    button('Exit Pilot').click();
    await settle();
    await scene.stepSceneHistory('undo');
    await enter();
    sibling.transformRuntime.setRotation(0, 0, Math.PI / 2);
    sibling.cameraRuntime.setLens({ projection: 'Orthographic', orthographicSize: 5 });
    scroll(15, -10, false, true);
    scroll(5, 0); // Inertial tail after releasing Command.
    check(scene.sceneUndo.length === count && scene.cancelViewportDrag, 'Command-scroll saved per sample');
    await idle();
    check(scene.sceneUndo.length === count + 1 && scene.undoSceneLabel === 'Undo Pilot Camera'
      && Math.abs(sibling.transformRuntime.position[0] - (x - 0.5)) < 1e-5
      && Math.abs(sibling.transformRuntime.position[1] - (y + 1)) < 1e-5
      && Math.abs(sibling.transformRuntime.rotation[2] - Math.PI / 2) < 1e-5
      && sibling.cameraRuntime.orthographicSize === 5, 'Command-scroll did not pan along the rolled camera axes');
    scroll(5, 0);
    check(Math.abs(sibling.renderNode.angles[0]) > 0.001, 'Pan stayed active after the idle interval');
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    await scene.stepSceneHistory('undo');
    sibling.resetRuntime();
    await enter();
    scroll(20, 0);
    check(!scene.cancelViewportDrag, 'Momentum after Escape started a second pilot edit');
    await idle();
    scroll(20, 0);
    check(scene.cancelViewportDrag, 'Pilot ignored fresh input after idle');
    check(floors === 1, 'Camera View submitted the editor floor');
    await mode('scene');
    scroll(30, 0);
    await idle();
    check(!scene.cancelCameraPilot && !scene.cancelViewportDrag && scene.sceneUndo.length === count,
      'Leaving Camera View saved an unfinished gesture');
    await draw();
    check(floors === 2 && canvas.getBoundingClientRect().width === 320 && !picker() && renderer.camera.offset === offset
      && editor.every((v, i) => renderer.camera.cameraToWorld[i] === v), 'Editor camera changed');
    const field = host.appendChild(document.createElement('input'));
    field.focus();
    const selection = scene.selectedNode;
    const pivot = renderer.camera.finalTranslate.slice();
    scroll(10, -20, false, true);
    scroll(5, 0);
    check(document.activeElement === field && scene.selectedNode === selection && scene.sceneUndo.length === count
      && renderer.camera.finalTranslate[1] > pivot[1] && renderer.camera.offset === offset
      && editor.slice(0, 12).every((v, i) => renderer.camera.cameraToWorld[i] === v),
    'Scene pan changed focus, selection, zoom, rotation or history');
    const marker = () => host.querySelector('[data-kind="orbit-point"]');
    await draw();
    check(marker()?.style.opacity === '1', 'Pan did not display the orbit point');
    scroll(-15, 20, false, true);
    await draw();
    check(editor.every((v, i) => Math.abs(renderer.camera.cameraToWorld[i] - v) < 1e-5),
      'Reversing the pan did not restore the editor pose');
    const bounds = canvas.getBoundingClientRect();
    const commandClick = (dx, dy) => dragOutside({ x: bounds.left + dx, y: bounds.top + dy, command: true });
    await commandClick(30, 30);
    check(scene.selectedNode === selection && document.activeElement === field
      && pivot.every((v, i) => Math.abs(renderer.camera.finalTranslate[i] - v) < 1e-5),
    'Command-click in empty space changed focus, selection or the pivot');
    const anchor = renderer.camera.position.slice();
    const rotationPoint = renderer.camera.rotationPoint.slice();
    await commandClick(308, 82);
    await draw();
    const target = renderer.camera.finalTranslate;
    check(scene.selectedNode === selection && document.activeElement === field && !scene.cancelViewportDrag
      && scene.sceneUndo.length === count && target[0] > 2.5 && target[1] > 1 && target[2] > 0
      && Math.abs(renderer.camera.offset + target[2] - offset) < 1e-5
      && editor.slice(0, 12).every((v, i) => renderer.camera.cameraToWorld[i] === v),
    'Command-click did not target a surface independently of selection');
    check(marker().style.opacity === '1' && Math.abs(parseFloat(marker().style.left) - 50) < 0.01
      && Math.abs(parseFloat(marker().style.top) - 50) < 0.01, 'Orbit point was not centered');
    await new Promise(resolve => window.setTimeout(resolve, 950));
    check(marker().style.opacity === '0', 'Orbit point remained visible after idle');
    field.remove();
    renderer.camera.position.set(anchor);
    renderer.camera.finalTranslate.set(pivot);
    renderer.camera.rotationPoint.set(rotationPoint);
    renderer.camera.offset = offset;
    renderer.camera.updatePose();
    await mode('camera');
    check(!marker(), 'Camera View retained the orbit point');
    check(picker().value === selected && button('Pilot Camera'), 'Mode switch lost the preview or retained piloting');
    await enter();
    canvas.addEventListener('pointermove', event => {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }, { once: true });
    await drag('left');
    check(button('Pilot Camera') && scene.sceneUndo.length === count && !scene.cancelCameraPilot,
      'Unexpected capture loss committed motion or kept piloting');
    await enter();
    scroll(40, 0);
    window.dispatchEvent(new Event('blur'));
    await settle();
    await idle();
    check(button('Pilot Camera') && scene.sceneUndo.length === count && !scene.cancelViewportDrag,
      'Focus loss left the camera unlocked or saved movement');
    await enter();
    scroll(20, 0);
    sibling.parent.transformRuntime.enabled = false;
    await settle();
    check(!scene.cancelCameraPilot && !scene.cancelViewportDrag && button('Pilot Camera')?.disabled,
      'An inactive ancestor retained the pilot');
    sibling.parent.transformRuntime.enabled = true;
    await idle();
    await enter();
    scroll(20, 0);
    renderer.playback.pin({ node: sibling, clip: clips.documents[0].clip, time: 0, overlays: [] });
    check(!scene.cancelCameraPilot && !scene.cancelViewportDrag, 'Animation preview did not interrupt movement');
    await settle();
    check(button('Pilot Camera')?.disabled, 'Animation preview allowed pilot entry');
    renderer.playback.pin(undefined);
    await idle();
    await enter();
    const other = [...picker().options].find(o => o.value && o.value !== selected);
    scroll(20, 0);
    await change(picker(), other.value);
    await idle();
    check(button('Pilot Camera'), 'Changing the pinned camera kept piloting active');
    await draw();
    check(!renderer.sceneView.hasPose(sibling.cameraRuntime) && scene.defaultCameraNode === first
      && scene.sceneUndo.length === count, 'Preview picker changed history or default camera');

    await change(picker(), selected);
    await enter();
    scroll(12, 0);
    scene.setSelected(null);
    view.render(<Preview key="fresh" scene={scene} renderer={renderer} clips={clips} />);
    await settle();
    check(!pilotPhoto.hasAttribute('src'), 'Viewport unmount retained the decoded reference');
    check(!scene.cancelCameraPilot && !scene.cancelViewportDrag, 'Viewport unmount left pilot input registered');
    await mode('camera');
    await draw();
    check(!picker().value && !renderer.submitted.valid && host.textContent.includes('Choose a camera to preview'),
      'Unassigned preview fell back to the default');
    await change(picker(), selected);
    await draw();
    check(renderer.sceneView.hasPose(sibling.cameraRuntime), 'Unable to choose a camera from the empty state');
    await verifyOutputView({ host, scene, renderer, playback: renderer.playback, mode, picker, selected,
      first, sibling, draw });
    await enter();
    scroll(12, 0);
    await verifyPlayPreference(host, mode, picker, selected, button);
    await idle();
    check(!scene.cancelViewportDrag && !scene.cancelCameraPilot, 'Playback retained an active pilot');
    check(floors === 5 && scene.sceneUndo.length === count, 'Output View submitted the floor or changed history');
  } finally {
    view.unmount();
    renderer.setOutlineMesh(null);
    renderer.showShadowCascades = false;
    renderer.debugView = false;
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

async function verifyOutputView({ host, scene, renderer, playback, mode, picker, selected, first, sibling, draw }) {
  const canvas = host.querySelector('canvas');
  const status = () => host.querySelector('[role=status]')?.textContent;
  sibling.resetRuntime();
  const [x, y, z] = first.transformRuntime.position;
  function frameCube() {
    first.transformRuntime.setPosition(x, y, z + 5);
    first.cameraRuntime.setLens({ nearClip: 1, farClip: 100 });
  }
  frameCube();
  await mode('output');
  await draw();
  check(!playback.active && renderer.sceneView.hasPose(first.cameraRuntime), 'Output did not open at rest');
  check(!picker() && !status() && !host.querySelector('[data-kind]') && !renderer.frameListeners.size,
    'Output retained editor UI or picking');
  const rect = canvas.getBoundingClientRect();
  check(rect.width === 200 && rect.height === 200, 'Output View lost its framing');
  scene.setSelected(first);
  const offset = renderer.camera.offset;
  canvas.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles: true, clientX: rect.left + 100, clientY: rect.top + 100,
  }));
  canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, ctrlKey: true, deltaY: 20 }));
  check(scene.selectedNode === first && renderer.camera.offset === offset, 'Output accepted viewport gestures');
  const baseline = await capture(renderer);
  check(baseline.pixels.some((value, i) => value !== baseline.pixels[i % 4]), 'Output comparison image was blank');
  const compare = async label => {
    const image = await capture(renderer);
    check(image.passes === baseline.passes && image.pixels.every((v, i) => v === baseline.pixels[i]),
      label + ' changed clean Output pixels or GPU passes');
  };
  const photo = await checkReference(host, scene, async label => {
    await compare(label);
    await checkComparison(host, renderer, first, draw);
  });
  renderer.setOutlineMesh(sibling.renderNode);
  renderer.showShadowCascades = true;
  renderer.debugView = true;
  await compare('Editor preferences');
  playback.play();
  frameCube();
  await compare('Play');
  playback.pause();
  await compare('Pause');
  check(playback.setActiveCamera(sibling), 'Could not change session shot');
  await draw();
  check(renderer.sceneView.hasPose(sibling.cameraRuntime) && !photo.isConnected, 'Pause lost shot or kept old reference');
  sibling.parent.transformRuntime.enabled = false;
  await draw();
  check(status()?.includes('Playback camera · Inactive') && status().includes('Stop playback')
    && !renderer.sceneView.hasPose(first.cameraRuntime), 'Inactive shot fell back to default');
  playback.stop();
  await draw();
  check(!status() && renderer.sceneView.hasPose(first.cameraRuntime) && photo.isConnected,
    'Stop did not restore default and reference');
  first.parent.transformRuntime.enabled = false;
  await draw();
  check(status()?.includes('Default camera · Inactive') && status().includes('Enable'), 'Inactive default guidance');
  first.parent.transformRuntime.enabled = true;
  await scene.setDefaultCamera(null);
  await draw();
  check(status()?.includes('Default camera · Unassigned') && status().includes('Make Active Camera'),
    'Missing default did not explain recovery');
  await scene.stepSceneHistory('undo');
  await draw();
  check(!status() && renderer.sceneView.hasPose(first.cameraRuntime), 'Default repair did not recover');
  await mode('camera');
  await draw();
  check(picker().value === selected && renderer.sceneView.hasPose(sibling.cameraRuntime) && !photo.isConnected,
    'Output lost pinned preview or reused another camera’s reference');
}

async function verifyPlayPreference(host, mode, picker, selected, button) {
  const preference = host.querySelector('input[type=checkbox]');
  const current = () => host.querySelector('[aria-label="Viewport mode"]').value;
  const click = async action => {
    host.querySelector('[aria-label="' + action + ' scene"]').click();
    await settle();
  };
  const toggle = async () => {
    preference.click();
    await settle();
  };
  check(!preference.checked, 'Output on Play must default off');
  await click('Play');
  check(button('Pilot Camera')?.disabled, 'Playback did not stop and disable piloting');
  check(current() === 'camera', 'Play changed modes without opting in');
  await toggle();
  check(current() === 'output', 'Enabling while playing did not switch immediately');
  await toggle();
  check(current() === 'camera' && picker().value === selected, 'Disabling while playing lost the pinned camera');
  await click('Pause');
  await toggle();
  check(current() === 'output' && host.querySelector('[aria-label="Play scene"]'),
    'Enabling while paused did not switch or resumed playback');
  await toggle();
  check(current() === 'camera' && picker().value === selected, 'Disabling while paused lost the pinned camera');
  check(button('Pilot Camera')?.disabled, 'Paused playback allowed piloting');
  await click('Stop');
  check(button('Pilot Camera') && !button('Pilot Camera').disabled, 'Stop did not restore locked Camera View');
  await toggle();
  check(localStorage.getItem('switchToOutputViewOnPlay') === 'true', 'Preference was not saved');
  await click('Step forward');
  check(current() === 'camera', 'Stepping switched views');
  await click('Play');
  check(current() === 'output', 'Play did not switch to Output');
  await click('Pause');
  check(current() === 'output', 'Pause restored the previous mode');
  await click('Play');
  await click('Stop');
  check(current() === 'camera' && picker().value === selected, 'Stop lost the pinned camera');
  await click('Play');
  await mode('scene');
  await click('Pause');
  await click('Play');
  check(current() === 'scene', 'Resume overrode manual view selection');
  await click('Stop');
  check(current() === 'scene', 'Stop overrode manual view selection');
  await click('Play');
  check(current() === 'output', 'Manual choice prevented switching in a new session');
  await click('Stop');
  check(current() === 'scene', 'Stop did not restore Scene');
  await click('Play');
  await mode('camera');
  await toggle();
  check(current() === 'camera', 'Disabling after a manual switch restored a stale view');
  await toggle();
  check(current() === 'output', 'Re-enabling did not switch to Output');
  await click('Stop');
  check(current() === 'camera' && picker().value === selected, 'Stop forgot the new manual choice');
  await toggle();
  await mode('output');
  await click('Play');
  await toggle();
  await click('Stop');
  check(current() === 'output', 'Enabling in Output changed the view on Stop');
  await toggle();
}
