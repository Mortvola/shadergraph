/* global window, document, performance, MutationObserver */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { runInAction } from 'mobx';
import { mat4 } from 'wgpu-matrix';
import SceneOverlay from '../../src/Scene/SceneOverlay';
import { RenderView, SubmittedView } from '../../src/Renderer/RenderView';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import { cache, check, fixture, verifyAuthoring } from './scene.mjs';

const watched = [];
async function build(count) {
  const data = fixture(count + 1);
  for (const [i, node] of data.nodes.entries()) {
    node.children = i ? [] : data.nodes.slice(1).map(child => child.id);
    data.components[i].props.translate = i ? [((i - 1) % 10 - 4.5) * 0.5, (Math.floor((i - 1) / 10) - 4.5) * 0.3, 0]
      : [0, 0, 0];
    if (!i) continue;
    data.objects[i].components.push('Camera');
    data.components.push({ sceneObjectId: node.id, type: 'Camera', props: {} });
  }
  const scene = cache(data);
  check(await scene.pushTree(1, 1), scene.treeError);
  runInAction(() => { scene.selectedNode = scene.root.children[0] ?? null; });
  for (const camera of scene.cameraPlacements) watched.push(new WeakRef(camera), new WeakRef(camera.cameraRuntime));
  return scene;
}

window.measureCameraOverlay = async () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  const root = createRoot(host);
  const listeners = new Set();
  const renderer = {
    scene: new SceneGraph(),
    addFrameListener(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const view = new RenderView();
  const frame = new SubmittedView();
  const editor = { cameraToWorld: mat4.translation([0, 0, 5]), poseRevision: 0 };
  function submit() {
    view.setPose(editor);
    view.update(1280, 720);
    frame.capture(view);
  }
  submit();
  // Include React reconciliation and DOM writes. Exclude GPU work, layout and paint.
  const notify = () => { for (const listener of listeners) listener(frame); };
  function mount(scene, key) {
    flushSync(() => root.render(<SceneOverlay renderer={renderer} scene={scene} key={key} />));
    flushSync(notify);
    check(listeners.size === (scene.selectedNode ? 2 : 1), 'Frame listener leak');
    check(host.querySelectorAll('[data-kind="camera"]').length === scene.cameraPlacements.size, 'Missing camera');
    check(!!host.querySelector('[data-plane]') === !!scene.selectedNode, 'Incorrect guide visibility');
  }
  const rows = [];
  for (const count of [0, 1, 10, 100]) {
    const scene = await build(count);
    const selected = scene.selectedNode;
    mount(scene, count);
    const row = { cameras: count };
    for (const mode of ['stationary', 'editor', 'camera']) {
      if (!selected && mode === 'camera') continue;
      const observer = new MutationObserver(() => {});
      observer.observe(host, { subtree: true, attributes: true, childList: true });
      const batch = mode === 'stationary' ? 1000 : 50;
      const samples = [];
      for (let pass = 0; pass < 9; pass++) {
        let elapsed = 0;
        for (let i = 0; i < batch; i++) {
          const offset = i % 2 ? 0 : 0.1;
          if (mode === 'editor') {
            editor.cameraToWorld[12] = offset;
            editor.poseRevision++;
            submit();
          }
          if (mode === 'camera') selected.transformRuntime.setPosition(offset, 0, 0);
          const start = performance.now();
          flushSync(notify);
          elapsed += performance.now() - start;
        }
        if (pass >= 2) samples.push(elapsed * 1000 / batch);
        const mutations = observer.takeRecords().length;
        check(mode === 'stationary' || !count ? !mutations : mutations > 0, 'Unexpected DOM changes: ' + mode);
      }
      observer.disconnect();
      row[mode] = +samples.sort((a, b) => a - b)[3].toFixed(2);
    }
    if (selected) {
      // Count button renders separately from the timings. Every camera button reads its title on render.
      let renders = 0;
      for (const node of scene.cameraPlacements) {
        const name = node.sceneObject.name;
        const get = name.get.bind(name);
        name.get = () => { renders++; return get(); };
      }
      flushSync(notify);
      check(renders === 0, 'Stationary camera button rendered');
      selected.transformRuntime.setPosition(0.2, 0, 0);
      flushSync(notify);
      check(renders === 1, 'Moving a camera rendered ' + renders + ' buttons');
    }
    rows.push(row);
    scene.dispose();
  }
  const cached = [await build(1), await build(10)];
  for (let i = 0; i < 100; i++) mount(cached[i % 2], 'cached-' + i % 2);
  root.unmount();
  host.remove();
  check(listeners.size === 0, 'Overlay retained a frame listener after unmount');
  for (const scene of cached) scene.dispose();
  verifyAuthoring();
  return rows;
};

window.verifyCameraLifetime = () => {
  const retained = watched.filter(ref => ref.deref()).length;
  check(!retained, 'Retained camera nodes or runtimes: ' + retained);
  return 'Released ' + watched.length + ' placement and runtime references after disposal';
};
