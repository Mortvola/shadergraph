/* global window, document, performance, setTimeout */
import { modelManager } from '../../src/Renderer/Models/ModelManager';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import Renderer from '../../src/Renderer/Renderer';
import Playback from '../../src/Animation/Playback';
import { gpu } from '../../src/Renderer/Gpu';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

window.verifyBuiltins = async () => {
  check(await gpu.ready(), 'WebGPU adapter unavailable. Run with a WebGPU-enabled Chrome.');
  const device = gpu.device;
  const errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  device.pushErrorScope('validation');
  const renderer = await Renderer.create();
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.camera.rotateX = 0;
  renderer.camera.position[1] = 1;
  renderer.setCanvas(canvas);
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sampleCanvas.height = 1;
  const pixels = sampleCanvas.getContext('2d', { willReadFrequently: true });
  const blue = window.structuredClone(litDescriptor);
  blue.graphDescriptor.fragment.nodes[0].portValues[0].value = [0, 0, 1, 1];
  shaderManager.shaders.set(1, { id: 1, descriptor: blue });
  materialManager.materialItems.set(1, new MaterialItem(materialManager,
    { id: 1, name: 'Blue', shaderId: 1, properties: [] }));

  const scene = {};
  function makeNode(id, components) {
    const object = SceneObject.fromDescriptor({ id, name: 'Node ' + id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    return new SceneNode(id, 1, object, scene);
  }
  const parent = makeNode(1, { Transform: { translate: [0, 1, 0] } });
  scene.root = parent;
  const box = makeNode(2, { Transform: {}, Cube: {},
    AnimationPlayer: { clips: [{ alias: 'Slide', clipId: 1 }], autoplay: 'Slide', speed: 1 } });
  const lamp = makeNode(3, { Transform: {}, Light: { lightType: 'directional', castShadows: true },
    AnimationPlayer: { clips: [{ alias: 'Tint', clipId: 2 }], autoplay: 'Tint', speed: 1 } });
  parent.addNode(box);
  parent.addNode(lamp);
  renderer.scene.addNode(parent.renderNode);
  const light = lamp.lightRuntime;
  const cube = box.cubeRuntime;
  const transform = box.transformRuntime;
  const pick = x => box.renderNode.modelHitTest(new Float32Array([x, 1, 4, 1]), new Float32Array([0, 0, -1, 0]));

  let uploads = 0, frames = 0, casts;
  const queue = device.queue;
  const write = queue.writeBuffer.bind(queue);
  queue.writeBuffer = (buffer, ...args) => {
    if (buffer.label === 'lights') uploads++;
    return write(buffer, ...args);
  };
  // The deferred pass clears the caster list after submitting the frame.
  const shadows = renderer.directionalShadows;
  const render = shadows.render.bind(shadows);
  shadows.render = (encoder, casters, ...args) => {
    casts = casters.has(box.cubeDrawable.drawable);
    return render(encoder, casters, ...args);
  };

  async function draw(expectedUploads, expectedCaster) {
    const deadline = performance.now() + 10000;
    while (!box.cubeDrawable && !scene.treeError && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    check(box.cubeDrawable, scene.treeError || 'Timed out loading cube material');
    const before = uploads;
    casts = undefined;
    renderer.scene.updateTransforms();
    await renderer.drawScene(++frames * 16);
    // Read the submitted canvas before the browser presents and discards it.
    pixels.drawImage(canvas, 160, 100, 1, 1, 0, 0, 1, 1);
    const rgb = [...pixels.getImageData(0, 0, 1, 1).data].slice(0, 3);
    await queue.onSubmittedWorkDone();
    check(uploads - before === expectedUploads, 'Frame ' + frames + ' light uploads ' + (uploads - before));
    check(casts === expectedCaster, 'Frame ' + frames + ' shadow caster ' + casts);
    return rgb;
  }

  const white = await draw(1, true);
  const repeat = await draw(0, true);
  light.color = [1, 0, 0, 1];
  const red = await draw(1, true);
  cube.castShadows = false;
  await draw(0, false);
  light.castShadows = false;
  light.color = [1, 1, 1, 1];
  cube.materialId = 1;
  const tinted = await draw(1, undefined);
  parent.transformRuntime.setPosition(2, 1, 0);
  check(transform.worldMatrix[12] === 2 && !pick(0) && pick(2), 'Stale parent transform');
  cube.materialId = undefined;
  const background = await draw(0, undefined);
  parent.transformRuntime.setScale(0, 1, 1);
  check(!transform.worldInverse && !pick(2), 'Singular cube was pickable');
  await draw(0, undefined);
  parent.transformRuntime.setScale(1, 1, 1);
  check(pick(2), 'Picking did not recover');
  const clip = { duration: 2, loop: false, tracks: [{
    target: { nodeId: null, instancePath: [], component: 'Transform', property: 'translate' },
    channels: { x: [{ time: 0, value: 0, interpolation: 'linear' }, { time: 2, value: 2, interpolation: 'linear' }] },
  }] };
  const tint = { duration: 2, loop: false, tracks: [{
    target: { nodeId: null, instancePath: [], component: 'Light', property: 'color' },
    channels: { x: [{ time: 0, value: 0, interpolation: 'step' }] },
  }] };
  const playback = new Playback(parent, { find: id => ({ clip: id === 1 ? clip : tint }) });
  playback.play();
  const reset = await draw(1, true);
  box.animationPlayerRuntime.speed = 2;
  await playback.frame(0, renderer.scene, async () => {});
  playback.pause();
  light.color = [1, 1, 0, 1];
  const green = await draw(1, true);
  playback.play();
  await playback.frame(0, renderer.scene, async () => {});
  await playback.frame(500, renderer.scene, async () => {});
  check(transform.worldMatrix[12] === 1 && pick(1), 'Animation did not move cube');
  const moved = await draw(0, true);
  playback.stop();
  const restored = await draw(1, true);
  transform.enabled = false;
  check(!pick(0), 'Disabled cube was pickable');
  const disabled = await draw(0, false);
  transform.enabled = true;
  check(pick(0), 'Re-enabled cube was not pickable');
  const enabled = await draw(0, true);
  // Exercise actual GPU batches without advancing the particles between draws.
  const emitter = makeNode(4, { Transform: {}, ParticleSystem: {
    emissions: { rate: 0, bursts: [{ time: 0, count: { value: [4, 4] }, cycles: 1, probability: 1 }] },
    shape: { type: 'Box' }, renderer: { enabled: true },
  } });
  renderer.scene.addNode(emitter.renderNode);
  const system = emitter.particleSystem;
  await system.update(0, 0, renderer.camera);
  const particles = [...system.particles.values()];
  check(particles.length === 4, 'Expected four particle instances');
  const billboard = particles[0].drawable.drawable;
  const batchDraw = async (geometry, expected) => {
    let instances = 0;
    const render = geometry.render;
    geometry.render = function(pass) {
      instances += this.numInstances;
      return render.call(this, pass);
    };
    renderer.scene.updateTransforms();
    await renderer.drawScene(++frames * 16);
    await queue.onSubmittedWorkDone();
    geometry.render = render;
    check(instances === expected, 'Expected ' + expected + ' particle instances, got ' + instances);
  };
  await batchDraw(billboard, 4);
  emitter.particleRuntime.update({ renderer: { enabled: false } });
  await system.present(renderer.camera);
  await batchDraw(billboard, 0);
  emitter.particleRuntime.update({ renderer: { enabled: true, mode: 'Vertical Billboard' } });
  await system.present(renderer.camera);
  await batchDraw(billboard, 4);
  modelManager.modelMap.set(10, box.renderNode);
  emitter.particleRuntime.update({ renderer: { mode: 'Mesh', meshId: 10, materialId: 1 } });
  const deadline = performance.now() + 10000;
  do {
    await system.present(renderer.camera);
    if (particles[0].drawable.drawable !== billboard) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  } while (performance.now() < deadline);
  const mesh = particles[0].drawable.drawable;
  check(mesh !== billboard && mesh !== box.cubeDrawable.drawable, 'Particle mesh did not get an independent batch');
  check(particles.every(p => p.drawable.drawable === mesh && p.drawable.emitter === system),
    'Mesh instances did not share the emitter batch');
  await batchDraw(mesh, 4);
  const error = await device.popErrorScope();
  check(!error, error?.message);
  check(!errors.length, errors.join('\n'));
  // Allow small differences between color spaces and GPU backends.
  function expectPixel(name, actual, expected) {
    check(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 25),
      name + ' expected RGB ' + expected + ', received ' + actual);
  }
  for (const [name, sample] of Object.entries({ white, repeat, reset, restored, enabled })) {
    expectPixel(name, sample, [255, 255, 255]);
  }
  expectPixel('light change', red, [255, 0, 0]);
  expectPixel('live channels under a red track', green, [0, 255, 0]);
  expectPixel('material change', tinted, [0, 0, 255]);
  for (const [name, sample] of Object.entries({ background, moved, disabled })) {
    expectPixel(name, sample, [0, 0, 0]);
  }
  return { frames, uploads };
};
