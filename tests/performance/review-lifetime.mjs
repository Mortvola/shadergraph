/* global window, performance */
import { store } from '../../src/State/store';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport } from './room-fixture.mjs';
import { build, restart } from './fixture-arena.mjs';
import { loads } from './arena-model.mjs';

const watched = [];
const bytes = set => [...set].reduce((n,b) => n+b.size,0);
let viewport,reference,released;
const draw = () => viewport.renderer.renderFrame(performance.now(),1/60);

window.startLifetime = async () => {
  viewport = await createViewport();
  const { renderer,canvas } = viewport;
  gpu.device.pushErrorScope('validation');
  renderer.camera.offset = 16;
  renderer.camera.rotateX = -50;
  const initial = await build(renderer,loads.normal);
  for (let i = 0; i < 36; i++) await draw();
  reference = canvas.toDataURL('image/webp',0.97);
  initial.dispose();
  await gpu.device.queue.onSubmittedWorkDone();
  return { image:reference,adapter:gpu.device.adapterInfo.architecture };
};

window.reviewLifetime = async () => {
  const { renderer,canvas } = viewport;
  const { device } = gpu;
  const active = [];
  const start = performance.now();
  const cycles = await restart(renderer,device,canvas,draw,24,reference,(scene,probe,peak) => {
    const graph = renderer.scene;
    check(graph.rootRenderNode.nodes.length === 2 && graph.lights.size === 1 && graph.particleSystems.size === 1,
      'Unexpected arena ownership');
    check(graph.rootRenderNode.nodes[1] === [...graph.particleSystems][0].rootNode,'Missing emitter root');
    watched.push([graph.rootRenderNode.nodes[0],scene.model.actors[0],renderer.playback,
      ...graph.particleSystems,...graph.lights].map(value => new WeakRef(value)));
    active.push({ geometry:bytes(probe.live),instances:bytes(probe.instances),peak });
  });
  // Submit the empty scene so the renderer can retire its last shadow owner.
  await draw();
  await device.queue.onSubmittedWorkDone();
  check(!renderer.scene.rootRenderNode.nodes.length && !renderer.scene.lights.size &&
    !renderer.playback && !renderer.frameListeners.size && !renderer.pointShadowOwners.some(Boolean),'Live arena');
  return { elapsedMs:performance.now()-start,active,cycles };
};

window.retainedArena = () => ({
  watched: watched.length,
  live: Object.fromEntries(['root','actor','playback','particles','light'].map((key,i) =>
    [key,watched.filter(row => row[i].deref()).length])),
  rendererReleased: released && !released.deref(),
});

window.endLifetime = async () => {
  const { renderer,canvas } = viewport;
  renderer.clearCanvas(canvas);
  await gpu.device.queue.onSubmittedWorkDone();
  const error = await gpu.device.popErrorScope();
  check(!error && !renderer.context && !renderer.gpuTiming && !renderer.frameListeners.size,
    error?.message || 'Incomplete teardown');
  // createViewport installs the editor's main-view reference in the isolated store.
  check(store.mainView === renderer,'Unexpected main viewport');
  store.mainView = undefined;
  released = new WeakRef(renderer);
  viewport = undefined;
};
