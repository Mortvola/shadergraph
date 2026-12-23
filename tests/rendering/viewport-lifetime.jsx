/* global window, document, localStorage, Event */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { runInAction } from 'mobx';
import '../../src/App.scss';
import App from '../../src/App';
import Project from '../../src/Project/Types/Project';
import { store } from '../../src/State/store';
import RangeCircle from '../../src/Renderer/Drawables/RangeCircle';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import createPreviewPlane from '../../src/ShaderEditor/createPreviewPlane';
import { capture } from '../inspector/cameraOutput.mjs';
import { settle } from '../inspector/input.mjs';
import { cache, check, fixture, verifyAuthoring } from '../performance/scene.mjs';

const watched = [];
const seen = new WeakSet();
function watch(kind, value) {
  if (seen.has(value)) return;
  seen.add(value);
  watched.push({ kind, ref: new WeakRef(value) });
}

async function build() {
  const data = fixture(4);
  data.components[0].props.translate = [0, 0, 0];
  for (const id of [2, 3, 4]) {
    data.components[id - 1].props.translate = [id - 2, 0, 5];
    data.objects[id - 1].components.push('Camera');
    data.components.push({ sceneObjectId: id, type: 'Camera', props: {} });
  }
  data.objects[0].components.push('Light');
  data.components.push({ sceneObjectId: 1, type: 'Light', props: { lightType: 'directional', castShadows: true } });
  const scene = cache(data);
  check(await scene.pushTree(1, 1), scene.treeError);
  scene.bindDefaultCamera({ defaultCamera: { instancePath: [], nodeId: 3 }, defaultCameraRevision: 1 });
  runInAction(() => { scene.selectedNode = scene.root.children[0]; });
  scene.root.renderNode.addComponent(new RangeCircle(1, 0.05));
  watch('root', scene.root);
  for (const camera of scene.cameraPlacements) {
    watch('camera', camera);
    watch('runtime', camera.cameraRuntime);
  }
  return scene;
}

window.exerciseViewport = async () => {
  check(await gpu.ready(), 'WebGPU unavailable');
  gpu.device.pushErrorScope('validation');
  const renderer = await Renderer.create();
  renderer.start = () => {}; // Submit exactly one frame per transition.
  renderer.camera.position[0] = 0.25;
  renderer.camera.rotateX = 0;
  const preview = await Renderer.create(false);
  const surface = document.createElement('canvas');
  surface.width = surface.height = 96;
  preview.camera.rotateX = 0;
  preview.camera.offset = 1.4;
  preview.previewCheckerboard = true;
  preview.setCanvas(surface);
  const plane = await createPreviewPlane();
  preview.addSceneNode(plane);
  const baseline = await capture(preview);
  check(baseline.pixels.some((v, i) => v !== baseline.pixels[i % 4]), 'Shader reference image is blank');
  const verifyPreview = async () => {
    const shot = await capture(preview);
    check(surface.width === 96 && surface.height === 96 && shot.passes === baseline.passes
      && shot.pixels.every((v, i) => v === baseline.pixels[i]), 'Shader preview changed during mode switch');
  };

  // Retain the renderer and project across collection, as when closing a scene.
  Object.assign(store, { project: new Project(), mainView: renderer, projectError: null });
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'width:1200px;height:640px';
  const query = selector => host.querySelector(selector);
  const field = name => [...host.querySelectorAll('label')].find(label =>
    label.textContent.trim().startsWith(name))?.querySelector('input,select');
  const select = (input, value) => flushSync(() => {
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const floor = [...renderer.floor.components][0];
  const shadows = renderer.directionalShadows;
  const render = shadows.render.bind(shadows);
  const queue = gpu.device.queue;
  const write = queue.writeBuffer.bind(queue);
  // Empty range lists can reuse the last count uploaded to this buffer.
  const circleCounts = new WeakMap();
  let floorCaster;
  shadows.render = (encoder, casters, ...args) => {
    floorCaster = casters.has(floor.drawable);
    return render(encoder, casters, ...args);
  };
  queue.writeBuffer = (buffer, offset, data, ...args) => {
    write(buffer, offset, data, ...args);
    if (buffer === renderer.frameBindGroup.buffer[6] && offset === 0) {
      circleCounts.set(buffer, new Uint32Array(data)[0]);
    }
  };
  const frame = async (showFloor = true) => {
    floorCaster = undefined;
    await renderer.renderFrame(100, 0.016);
    await settle();
    const editor = renderer.viewMode === 'scene';
    check(circleCounts.get(renderer.frameBindGroup.buffer[6]) === (editor ? 1 : 0), 'Range circle isolation failed');
    check(floorCaster === (editor && showFloor), 'Editor floor shadow isolation failed');
  };
  localStorage.removeItem('showFloor');
  let firstMount = true;
  localStorage.setItem('floorCastShadows', 'false');
  const legacy = 'switchToGameViewOnPlay';
  const preference = 'switchToOutputViewOnPlay';
  // Migrate both boolean values, prefer an explicit new value, then reopen normally.
  for (const [oldValue, newValue, expected] of [
    ['true', null, true], ['false', null, false], ['true', 'false', false], [null, 'true', true],
  ]) {
    if (oldValue !== null) localStorage.setItem(legacy, oldValue);
    if (newValue === null) localStorage.removeItem(preference);
    else localStorage.setItem(preference, newValue);
    const scene = store.scene = await build();
    renderer.addSceneNode(scene.root.renderNode);
    const view = createRoot(host);
    flushSync(() => view.render(<App />));
    await settle();
    const playback = renderer.playback;
    watch('playback', playback);
    const canvas = query('.canvas-wrapper canvas');
    watch('canvas', canvas);
    const mode = query('[aria-label="Viewport mode"]');
    check(mode.value === 'scene' && !playback.active, 'Unexpected initial state');
    const menu = [...host.querySelectorAll('.dropdown-toggle')].find(el => el.textContent === 'View');
    flushSync(() => menu.click());
    check(mode.querySelector('option[value="output"]')?.text === 'Output', 'Missing Output mode');
    const automatic = field('Switch to Output View on Play');
    check(automatic.checked === expected && localStorage.getItem(preference) === String(expected)
      && localStorage.getItem(legacy) === null, 'Output preference migration failed');
    if (!expected) flushSync(() => automatic.click());
    check(field('Show Floor').checked === firstMount && renderer.floor.active === firstMount,
      'Incorrect default or restored floor visibility');
    if (!firstMount) flushSync(() => field('Show Floor').click());
    firstMount = false;
    check(!field('Floor Casts Shadows').checked, 'Saved floor setting was not restored');
    check(!floor.castShadows, 'Saved floor setting was not applied');
    flushSync(() => field('Floor Casts Shadows').click());
    flushSync(() => field('Show Floor').click());
    check(!renderer.floor.active && field('Floor Casts Shadows').disabled && floor.castShadows,
      'Hiding the floor should preserve its shadow preference');
    await frame(false);
    flushSync(() => field('Show Floor').click());
    check(renderer.floor.active && !field('Floor Casts Shadows').disabled, 'Floor did not return');
    select(field('Aspect Ratio'), '1:1');
    select(field('Render Scale'), '0.5');
    if (renderer.supportsGpuTiming) flushSync(() => field('GPU Timing').click());
    flushSync(() => field('Shadow Cascades').click());
    flushSync(() => field('Selection Outline').click());
    flushSync(() => menu.click());
    await frame();
    const pose = renderer.camera.cameraToWorld.slice();
    const watchListeners = () => {
      for (const fn of renderer.frameListeners) watch('listener', fn);
    };
    watchListeners();
    const sceneWidth = canvas.width;
    check(sceneWidth > canvas.height, 'Expected a wide Scene viewport');
    for (let cycle = 0; cycle < 5; cycle++) {
      for (const next of ['camera', 'output', 'scene']) {
        select(mode, next);
        const placement = cycle % 2 ? 0 : 2;
        if (next === 'camera') {
          const picker = query('[aria-label="Preview camera"]');
          watch('binding', [...scene.references.entries][0]);
          select(picker, picker.options[placement + 1].value);
          watch('binding', [...scene.references.entries][0]);
        }
        await frame();
        watchListeners();
        const commands = [...host.querySelectorAll('button')].filter(button =>
          ['Align Camera to View', 'Align View to Camera'].includes(button.textContent));
        check(commands.length === 2 && commands.every(button => button.disabled === (next !== 'scene')),
          'Camera alignment availability diverged from viewport mode');
        check(mode.value === next && renderer.viewMode === next, 'Mode control diverged from renderer');
        check(!playback.active && renderer.playback === playback, 'Mode changed playback');
        check(renderer.frameListeners.size === { scene: 3, camera: 1, output: 0 }[next], 'Stale frame listeners');
        check(scene.references.entries.size === 1, 'Expected one pinned camera binding');
        check(!!query('[aria-label="Shadow cascade colors"]') === (next === 'scene'), 'Cascade legend leaked');
        const timing = renderer.supportsGpuTiming && next !== 'output';
        check(!!query('[aria-label="GPU timing"]') === timing && !!renderer.gpuTiming === timing,
          'GPU timing was not suspended or restored');
        check(!renderer.outlineNode && renderer.showShadowCascades, 'Display preferences changed');
        if (next === 'scene') {
          check(canvas.width === sceneWidth && pose.every((v, i) => renderer.camera.cameraToWorld[i] === v),
            'Scene navigation or dimensions changed');
        } else {
          const node = next === 'output' ? scene.defaultCameraNode : scene.root.children[placement];
          check(renderer.sceneView.hasPose(node.cameraRuntime) && canvas.width === canvas.height,
            'Camera placement or output framing changed');
        }
        if (next === 'camera') {
          const toggle = [...host.querySelectorAll('button')].find(button => button.textContent === 'Pilot Camera');
          check(toggle && !toggle.disabled, 'Pilot unavailable for lifecycle test');
          flushSync(() => toggle.click());
          watch('pilot', scene.cancelCameraPilot);
          if (cycle) await new Promise(resolve => window.setTimeout(resolve, 260));
          canvas.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, deltaX: 50 }));
          check(scene.cancelViewportDrag, 'Pilot gesture did not start');
          if (cycle < 2) {
            const history = target => target.dispatchEvent(new window.KeyboardEvent('keydown', {
              bubbles: true, cancelable: true, key: cycle ? 'Z' : 'z',
              shiftKey: !!cycle, metaKey: !!cycle, ctrlKey: !cycle,
            }));
            const input = host.appendChild(document.createElement('input'));
            check(history(input) && scene.cancelViewportDrag, 'Scene history intercepted text editing');
            input.remove();
            check(!history(document.body), 'Scene history shortcut failed to reach the viewport');
          } else if (cycle === 2) {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            try {
              document.dispatchEvent(new Event('visibilitychange'));
            } finally {
              delete document.hidden;
            }
          } else if (cycle === 3) {
            playback.seek(0);
            playback.stop();
          } else {
            select(mode, 'output');
          }
          check(!scene.cancelCameraPilot && !scene.cancelViewportDrag, 'Transition left a pilot gesture active');
          await settle();
        }
        await verifyPreview();
      }
    }
    flushSync(() => menu.click());
    check(field('Aspect Ratio').value === '1:1' && field('Render Scale').value === '0.5'
      && field('Shadow Cascades').checked && !field('Selection Outline').checked, 'View menu lost preferences');
    check(field('Floor Casts Shadows').checked && localStorage.getItem('floorCastShadows') === 'true',
      'Mode switches overwrote the floor preference');
    flushSync(() => field('Floor Casts Shadows').click());
    flushSync(() => field('Show Floor').click());
    flushSync(() => menu.click());
    flushSync(() => query('[aria-label="Play scene"]').click());
    check(mode.value === 'output' && playback.active, 'Saved automatic switch was ignored');
    watch('shot', playback.shot.get());
    view.unmount();
    check(!renderer.gpuTiming && !renderer.context && !renderer.playback && !renderer.preview && !renderer.frameListeners.size
      && !scene.references.entries.size && !playback.active, 'Viewport teardown retained a binding');
    renderer.removeSceneNode(scene.root.renderNode);
    scene.dispose();
    store.scene = undefined;
    await settle();
  }
  check(localStorage.getItem('showFloor') === 'false' && localStorage.getItem('floorCastShadows') === 'false'
    && localStorage.getItem(preference) === 'true', 'Saved preferences changed');
  delete queue.writeBuffer;
  delete shadows.render;
  host.remove();
  preview.removeSceneNode(plane);
  preview.clearCanvas(surface);
  await gpu.device.queue.onSubmittedWorkDone();
  const error = await gpu.device.popErrorScope();
  check(!error, error?.message);
  verifyAuthoring();
  return '60 mode transitions, 4 active-session teardowns, shader preview unchanged';
};

window.checkViewportLifetime = () => {
  const retained = watched.filter(item => item.ref.deref()).map(item => item.kind);
  check(!retained.length, 'Retained after disposal: ' + retained.join(', '));
  return 'Released ' + watched.length + ' tracked objects';
};
