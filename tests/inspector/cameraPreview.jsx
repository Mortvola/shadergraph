/* global document, Event, PointerEvent, WheelEvent, localStorage */
import { createRoot } from 'react-dom/client';
import { observer } from 'mobx-react-lite';
import CameraPilotSession from '../../src/Scene/CameraPilotSession';
import { useCameraPreview } from '../../src/Scene/CameraPreview';
import SceneTransport from '../../src/AnimationEditor/SceneTransport';
import { capture } from './cameraOutput.mjs';
import SceneViewport from '../../src/SceneViewport';
import { check, settle, finish, type } from './input.mjs';

export const Preview = observer(function Preview({ renderer, scene, clips }) {
  const { controls, mode, message, playPreference, onScenePlay, playback } =
    useCameraPreview(renderer, scene.root, clips);
  return <>
    {controls}
    {playPreference}
    <SceneTransport playback={playback} onScenePlay={onScenePlay} />
    <div style={{ width: 320, height: 200 }}>
      <SceneViewport renderer={renderer} scene={scene} mode={mode} renderScale={1} outputAspect={1}>
        {message}
      </SceneViewport>
    </div>
  </>;
});

export async function verifyCameraPreview(scene, renderer, first, sibling, input, clips) {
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
    view.render(<Preview key="fresh" scene={scene} renderer={renderer} clips={clips} />);
    await settle();
    await mode('camera');
    await draw();
    check(!picker().value && !renderer.submitted.valid && host.textContent.includes('Choose a camera to preview'),
      'Unassigned preview fell back to the default');
    await change(picker(), selected);
    await draw();
    check(renderer.sceneView.hasPose(sibling.cameraRuntime), 'Unable to choose a camera from the empty state');
    await verifyOutputView({ host, scene, renderer, playback: renderer.playback, mode, picker, selected,
      first, sibling, draw });
    await verifyPlayPreference(host, mode, picker, selected);
    check(floors === 2 && scene.sceneUndo.length === count, 'Output View submitted the floor or changed history');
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
  check(renderer.sceneView.hasPose(sibling.cameraRuntime), 'Pause lost active shot');
  sibling.parent.transformRuntime.enabled = false;
  await draw();
  check(status()?.includes('Playback camera · Inactive') && status().includes('Stop playback')
    && !renderer.sceneView.hasPose(first.cameraRuntime), 'Inactive shot fell back to default');
  playback.stop();
  await draw();
  check(!status() && renderer.sceneView.hasPose(first.cameraRuntime), 'Stop did not restore default');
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
  check(picker().value === selected && renderer.sceneView.hasPose(sibling.cameraRuntime), 'Output lost pinned preview');
}

async function verifyPlayPreference(host, mode, picker, selected) {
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
  await click('Stop');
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
