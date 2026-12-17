/* global document */
import { mat4, vec3 } from 'wgpu-matrix';
import { rootPosition } from '../../src/Animation/Clip';
import Playback from '../../src/Animation/Playback';
import Renderer from '../../src/Renderer/Renderer';
import { RenderView } from '../../src/Renderer/RenderView';
import { cache, fixture, verifyAuthoring } from '../performance/scene.mjs';

export async function verifyPlaybackCamera(check, writes) {
  const data = fixture(4);
  const add = (sceneObjectId, type, props) => {
    data.objects[sceneObjectId - 1].components.push(type);
    data.components.push({ sceneObjectId, type, props });
  };
  data.components[0].props.translate = [0, 0, 0];
  data.components[1].props.translate = [0, 0, 5];
  data.components[2].props.translate = [3, 0, 4];
  data.components[3].props.translate = [0, 0, 0];
  add(1, 'AnimationPlayer', { autoplay: 1, speed: 1 });
  add(2, 'Camera', { fieldOfView: 60 });
  add(3, 'Camera', { projection: 'Orthographic', orthographicSize: 4, nearClip: -1 });
  add(4, 'ParticleSystem', {
    emissions: { rate: 0, bursts: [{ time: 0, count: { value: [1, 1] }, cycles: 1, probability: 1 }] },
    startRotation: { type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [0, 0] }) },
    shape: { type: 'Box' }, renderer: { enabled: true }, lifetime: { value: [5, 5] },
  });
  const scene = cache(data);
  check(await scene.pushTree(1, 1), scene.treeError);
  const [first, second, emitter] = scene.root.children;
  scene.bindDefaultCamera({ defaultCamera: { instancePath: [], nodeId: first.id }, defaultCameraRevision: 1 });
  const clip = { duration: 1, loop: false, tracks: [{
    target: rootPosition,
    channels: { x: [{ time: 0, value: 0, interpolation: 'linear' }, { time: 1, value: 2, interpolation: 'linear' }] },
  }] };
  const playback = new Playback(scene.root, { find: () => ({ clip }) });
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 100;
  renderer.setCanvas(canvas);
  renderer.addSceneNode(scene.root.renderNode);
  renderer.playback = playback;
  const system = emitter.particleSystem;
  let simulations = 0, presentations = 0, submissions = 0, submitted;
  const simulate = system.simulate.bind(system);
  const present = system.present.bind(system);
  system.simulate = time => { simulations++; return simulate(time); };
  system.present = view => { presentations++; return present(view); };
  const unsubscribe = renderer.addFrameListener(view => { submissions++; submitted = view; });
  const frame = now => renderer.renderFrame(now, 0.016);
  const uploads = () => renderer.frameBindGroup.buffer.slice(0, 5).map(buffer => writes.get(buffer) ?? 0).join();
  const verifyShot = (node, x) => {
    const expected = new RenderView();
    check(node.cameraRuntime.prepareView(expected), 'Expected a valid shot');
    expected.update(canvas.width, canvas.height);
    check(Math.abs(expected.position[0] - x) < 0.0001
      && mat4.equals(expected.viewProjection, submitted.viewProjection), 'Submitted a stale camera pose or lens');
    const [particle] = system.particles.values();
    const world = particle.renderNode.transform;
    const forward = vec3.normalize(mat4.getAxis(world, 2));
    const toCamera = vec3.normalize(vec3.subtract(expected.position, mat4.getTranslation(world)));
    check(vec3.dot(forward, toCamera) > 0.9999, 'Billboard did not face the submitted camera ');
  };
  try {
    const editor = renderer.camera.cameraToWorld.slice();
    renderer.viewMode = 'output';
    await frame(0);
    check(!playback.active && simulations === 1 && presentations === 1, 'Ordinary frame updated twice');
    verifyShot(first, 0);
    playback.play();
    await frame(100);
    await frame(355);
    verifyShot(first, 0.51);
    check(simulations === 17 && presentations === 3, 'Fixed steps presented intermediate poses');
    playback.pause();
    const before = uploads();
    const tick = playback.time;
    const [particle] = system.particles.values();
    const position = particle.position.slice();
    await frame(400);
    check(uploads() === before, 'Stationary camera uploaded uniforms');
    check(playback.setActiveCamera(second), 'Cannot change runtime camera');
    await frame(420);
    verifyShot(second, 3.51);
    check(mat4.equals(editor, renderer.camera.cameraToWorld) && renderer.view.lens.verticalFov === 45,
      'Output camera changed editor navigation');
    renderer.viewMode = 'scene';
    await frame(440);
    check(mat4.equals(submitted.viewProjection, renderer.view.viewProjection), 'Editor view was not restored');
    renderer.viewMode = 'output';
    await frame(460);
    verifyShot(second, 3.51);
    check(playback.time === tick && simulations === 17 && presentations === 7
      && vec3.equals(position, particle.position), 'Paused camera switching advanced simulation');

    second.transformRuntime.enabled = false;
    playback.play();
    await frame(500);
    await frame(550);
    check(playback.time > tick && submissions === 7 && presentations === 7,
      'Unavailable camera stalled playback or silently fell back');
    second.transformRuntime.enabled = true;
    await frame(600);
    verifyShot(second, 3.71);
    playback.pause();
    // Change shots while a presentation is awaiting resources. Discard that frame.
    system.present = async view => { await present(view); playback.setActiveCamera(first); };
    await frame(650);
    check(submissions === 8, 'Superseded camera frame reached picking');
    system.present = present;
    await frame(700);
    verifyShot(first, 0.71);

    const paused = playback.time;
    renderer.viewMode = 'camera';
    const beforePreview = submissions;
    await frame(701);
    check(submissions === beforePreview && !submitted.valid, 'Empty preview fell back to playback');
    renderer.previewCamera = second.cameraRuntime;
    await frame(702);
    verifyShot(second, 3.71);
    check(playback.activeCamera === first && playback.time === paused, 'Preview changed playback');
    system.present = async view => { await present(view); renderer.previewCamera = first.cameraRuntime; };
    await frame(703);
    check(submissions === beforePreview + 1 && !submitted.valid, 'Superseded preview reached picking');
    system.present = present;
    renderer.previewCamera = undefined;

    // Replay the same fixed steps looking through the editor instead.
    const simulated = system.particles.values().next().value.position.slice();
    const time = playback.time;
    renderer.viewMode = 'scene';
    playback.seek(0);
    await frame(710);
    playback.seek(time);
    await frame(720);
    check(vec3.equals(simulated, system.particles.values().next().value.position),
      'View selection changed deterministic particle simulation');
    renderer.viewMode = 'output';
    // A looping emitter intentionally keeps playback alive past the last key.
    emitter.renderNode.detachSelf();
    check(!renderer.scene.particleSystems.size, 'Emitter still drives playback');
    playback.setActiveCamera(second);
    playback.play();
    await frame(750);
    await frame(1800);
    check(!playback.playing && playback.active && playback.activeCamera === second, 'End lost the shot');
    playback.play();
    check(playback.time === 0 && playback.activeCamera === first, 'Restart did not initialize from default');
    playback.stop();
    verifyAuthoring();
  } finally {
    unsubscribe();
    playback.stop();
    renderer.playback = undefined;
    renderer.removeSceneNode(scene.root.renderNode);
    renderer.clearCanvas(canvas);
    scene.dispose();
  }
}
