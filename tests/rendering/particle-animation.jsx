/* global document, requestAnimationFrame */
import { createRoot } from 'react-dom/client';
import { bind, createClip, insertKey, rootPosition } from '../../src/Animation/Clip';
import Playback from '../../src/Animation/Playback';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import ClipLibrary from '../../src/AnimationEditor/ClipLibrary';
import Inspector from '../../src/Inspector/Inspector';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import { store } from '../../src/State/store';
import { fixture } from '../inspector/fixture.mjs';

export async function verifyParticleAnimation(renderer, check) {
  const clips = new ClipLibrary();
  const rate = bind(rootPosition, 'emissionRate');
  let descriptor = insertKey(insertKey(createClip(30), 'x', 0, 12, rate), 'x', 1, 24, rate);
  descriptor = insertKey(descriptor, 'x', 0, 3, bind(rootPosition, 'startSpeed'));
  descriptor = insertKey(descriptor, 'x', 0, 0, bind(rootPosition, 'gravityModifier'));
  const tint = bind(rootPosition, 'material:ParticleSystem:2:color:tint');
  descriptor = insertKey(descriptor, 'w', 0, 0.5, tint);
  clips.register({ id: 1, projectId: 1, revision: 0, descriptor }, 'Slide');
  store.project = { clips, getAllItemsOfType: () => [] };
  store.mainView = { hasPointShadowSlot: () => false, hasSpotShadowSlot: () => false };
  const server = fixture([{ sceneObjectId: 1, type: 'ParticleSystem', props: {
    emissions: { rate: 2 }, shape: { type: 'Box' }, lifetime: { value: [4, 4] },
    startSpeed: { value: [1, 1] }, renderer: { enabled: true, materialId: 2 },
  } }]);
  const scene = await server.load();
  check(scene.root, scene.treeError);
  const node = scene.root;
  const system = node.particleSystem;
  const runtime = node.particleRuntime;
  const props = node.sceneObject.components.ParticleSystem;
  const serialize = props.toDescriptor;
  const before = JSON.stringify(props.toDescriptor(false));
  const graph = new SceneGraph();
  graph.addNode(node.renderNode);
  const playback = new Playback(node, clips);
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const input = name => container.querySelector('input[aria-label="Preview ' + name + '"]');
  async function click(name) {
    const button = [...container.querySelectorAll('button')].find(el =>
      el.getAttribute('aria-label') === name || el.textContent.trim() === name);
    check(button && !button.disabled, 'Missing or disabled button ' + name);
    button.click();
    await settle();
  }
  async function frame(now) {
    await playback.frame(now, graph, (ms, delta) => system.update(ms, delta, renderer.camera));
    await system.present(renderer.camera);
    await settle();
    const field = input('emission rate');
    check(field && field.readOnly === !playback.solo
      && Math.abs(Number(field.value) - system.preview.emissionRate[0]) < 0.001,
      'Inspector and emitter disagree on rate or editability');
    check(Number(input('start speed').value) === 3 && Number(input('gravity').value) === 0,
      'Missing particle channels');
    return [...system.particles.values()];
  }
  const snapshot = particles => JSON.stringify(particles.map(p => [p.startTime, ...p.renderNode.transform]));
  try {
    view.render(<AnimationDock project={store.project} node={node} playback={playback} open viewport={null}>
      <Inspector selectedNode={node} />
    </AnimationDock>);
    await settle();
    let snapshots = 0;
    props.toDescriptor = function(overridesOnly) {
      snapshots++;
      return serialize.call(this, overridesOnly);
    };
    playback.play();
    runtime.emissionRate = 100;
    runtime.update({ lifetime: { value: [7, 7] } });
    await frame(0);
    const initial = await frame(250);
    check(initial.length > 0 && initial.length < 6 && initial.every(p => p.drawable
      && Math.abs(Math.hypot(...p.velocity.slice(0, 3)) - 3) < 0.001), 'Keyed rate or velocity lost');
    check(initial[0].drawable.material.pipeline.settings.lit, 'Lit billboard fell back to an unlit material');
    check(initial.every(p => p.lifetime === 7) && Number(input('lifetime').value) === 7,
      'Inspector and spawned particles must use the live unkeyed lifetime');
    const pose = snapshot(initial);
    playback.pause();
    check(snapshot(await frame(500)) === pose, 'Paused particles advanced');
    runtime.material.parameter('tint').value = [0.25, 1, 0, 1];
    runtime.update({ lifetime: { value: [9, 9] } });
    await settle();
    check(input('material · tint R')?.value === '0.25' && input('material · tint A')?.value === '0.5',
      'Paused Inspector lost live material channels or keyed alpha');
    check(Number(input('lifetime').value) === 9 && Number(input('emission rate').value) < 100,
      'Paused Inspector missed a live particle write or lost a key');
    runtime.update({ lifetime: { value: [7, 7] } });
    playback.seek(0.5);
    check((await frame(750)).length > initial.length, 'Seek did not spawn particles');
    playback.seek(0.25);
    check(snapshot(await frame(1000)) === pose, 'Backward seek changed seeded particle transforms');
    await click('Preview on selected object');
    const pinned = await frame(1250);
    check(playback.solo && pinned.length === 1 && pinned[0].startTime === 0
      && pinned[0].lifetime === 4 && Number(input('lifetime').value) === 4,
      'Pinned preview did not restart with authored lifetime');
    await click('Next frame');
    await frame(1500);
    check(playback.solo.time > 0 && Number(input('emission rate').value) > 12, 'Scrub missed clip keys');
    await click('Stop');
    check(!playback.solo && snapshot(await frame(1750)) === pose, 'Unpin lost paused scene pose');
    check(runtime.emissionRate === 100 && Number(input('lifetime').value) === 7,
      'Pinned preview replaced live script values');
    check(snapshots === 0, 'Playback serialized the particle component');
    playback.stop();
    await settle();
    check(!input('emission rate') && !system.preview && !system.particles.size && runtime.emissionRate === 2,
      'Stop did not restore authored emitter');
    await scene.pendingSaves;
    check(JSON.stringify(props.toDescriptor(false)) === before
      && !server.writes.length && !scene.canUndoScene && !scene.canRedoScene,
      'Playback persisted changes or created scene history');
  } finally {
    props.toDescriptor = serialize;
    view.unmount();
    container.remove();
  }
}
