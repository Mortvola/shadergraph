/* global window, document, crypto, WheelEvent */
import { RenderView } from '../../src/Renderer/RenderView';
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { digest } from './full-room.mjs';
import { counters } from './render-counters.mjs';
import { captureFrame } from './capture-frame.mjs';
import { trace } from './schedule-trace.mjs';
import { plan } from './schedule-plan.mjs';

async function lifecycle(room) {
  const { renderer,draw,copy } = room;
  const player = renderer.playback;
  const canvas = renderer.context.canvas;
  const baseline = await digest(await draw(true));
  player.play();
  const frame = t => renderer.renderFrame(t,0.016);
  await frame(0);
  await frame(16);
  player.pause();
  const paused = player.time;
  await frame(48);
  check(!player.playing && player.time === paused,'Pause advanced');
  player.play();
  await frame(64);
  await frame(80);
  const resumed = player.time;
  check(resumed > paused,'Failed to resume');
  player.stop();
  const resize = async (w,h) => {
    canvas.width = w;
    canvas.height = h;
    renderer.setViewportPixelSize(w,h,4/3);
    await draw();
    check(renderer.renderedDimensions[0] === w && renderer.renderedDimensions[1] === h,'Lost resize');
  };
  await resize(700,525);
  await resize(copy.width,copy.height);
  const { image } = await captureFrame(room);
  const png = new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())).toHex();
  check(await digest(await draw(true)) === baseline,'Capture changed image');
  return { baseline,png,paused,resumed };
}

async function trial(room, { mode,timed }, warmup, frames, other) {
  const { renderer,draw,device,study: { scene } } = room;
  const player = renderer.playback;
  const camera = scene.defaultCameraNode;
  const editor = mode === 'editor' || mode === 'orbit';
  const cut = mode === 'cut' || mode === 'autoCut';
  const automatic = mode.startsWith('auto');
  const canvas = renderer.context.canvas;
  // Exercise the Scene wheel scaling and camera API without mounting a second scheduler.
  const wheel = e => { e.preventDefault(); renderer.camera.changeRotation(e.deltaX*0.2,e.deltaY*0.2); };
  if (editor) {
    const view = new RenderView();
    check(camera.cameraRuntime.prepareView(view),'Lost camera');
    renderer.viewMode = 'scene';
    renderer.matchEditorView(view);
    canvas.addEventListener('wheel',wheel,{ passive: false });
  } else {
    player.play();
    if (automatic) for (const node of [camera,other]) node.cameraRuntime.exposureMode = 'Automatic';
  }
  const transform = camera.transformRuntime;
  const pose = mode === 'move' && transform.beginPosePreview();
  const [x,y,z] = transform.position;
  const rotation = [...transform.rotation];
  const focus = document.activeElement;
  let previous = 0;
  function edit(i) {
    if (mode === 'move') {
      check(pose.update([x+0.075*(1-Math.cos(i*Math.PI/30)),y,z],rotation),'Camera pose');
    } else if (mode === 'orbit') {
      const next = Math.min(i%60,60-i%60);
      canvas.dispatchEvent(new WheelEvent('wheel',{ deltaX: (next-previous)*0.25,cancelable: true }));
      previous = next;
    } else if (cut) {
      check(player.setActiveCamera(i%2 ? other : camera),'Camera cut');
    }
  }
  try {
    await draw();
    const before = await digest(await draw(true));
    const startRevision = renderer.sceneView.exposureRevision;
    const samples = await trace(room,edit,timed,warmup,frames);
    const resets = renderer.sceneView.exposureRevision-startRevision;
    check(document.activeElement === focus && document.visibilityState === 'visible','Lost focus or visibility');
    check(editor ? !player.active : player.playing,'Playback state changed');
    edit(0);
    await draw();
    const writes = await counters(device.queue,() => { edit(cut ? 1 : 30); return draw(); });
    const changed = await digest(await draw(true));
    edit(0);
    const after = await digest(await draw(true));
    return { mode,timed,before,changed,after,resets,writes,...samples };
  } finally {
    if (pose) pose.release();
    canvas.removeEventListener('wheel',wheel);
    if (!editor) player.stop();
    renderer.viewMode = 'output';
  }
}

window.measureSchedule = async smoke => {
  const room = await openProjectRoom(22,261);
  const { study,renderer,device,draw } = room;
  const { scene } = study;
  const warmup = smoke ? 2 : 120;
  const frames = smoke ? 4 : 600;
  const trials = [];
  try {
    const other = scene.defaultCameraNode;
    study.select(names[2]);
    await draw();
    const control = await lifecycle(room);
    const input = document.body.appendChild(document.createElement('input'));
    input.focus({ preventScroll: true });
    const visibility = [];
    document.addEventListener('visibilitychange',() => visibility.push(document.visibilityState));
    for (const task of plan(smoke)) {
      const run = await trial(room,task,warmup,frames,other);
      check(document.activeElement === input && !renderer.indirectLighting && !renderer.probeBinding,'Scene changed');
      check(await digest(await draw(true)) === control.baseline,'Reset failed '+task.mode);
      trials.push(run);
    }
    check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length,'History changed');
    return { adapter: device.adapterInfo.architecture, visibility, control, warmup, frames, trials,
      viewport: [window.innerWidth,window.innerHeight,window.devicePixelRatio] };
  } finally {
    await room.close();
  }
};
