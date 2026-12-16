/* global window, document, performance, setTimeout */
import { verifyParticleAnimation } from './particle-animation.jsx';
import { verifyRendererRetry } from './particle-renderer.jsx';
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

  const exposed = window.structuredClone(litDescriptor);
  exposed.properties = [{ propertyId: 'tint', name: 'Tint', dataType: 'color', value: [1, 1, 1, 1] }];
  const stage = exposed.graphDescriptor.fragment;
  stage.nodes.push({ id: 2, type: 'property', name: 'Tint' });
  stage.edges.push([{ id: 2, port: 'Tint' }, { id: 1, port: 'rgb' }]);
  shaderManager.shaders.set(2, { id: 2, descriptor: exposed });
  const item = new MaterialItem(materialManager, { id: 2, name: 'Live', shaderId: 2, properties: [] });
  item.syncShader(exposed);
  materialManager.materialItems.set(2, item);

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
  const writes = new WeakMap();
  const queue = device.queue;
  const write = queue.writeBuffer.bind(queue);
  queue.writeBuffer = (buffer, ...args) => {
    writes.set(buffer, (writes.get(buffer) ?? 0) + 1);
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
  const track = { ...tint.tracks[0], target: { nodeId: null, instancePath: [], component: 'Cube',
    property: 'material:Cube:2:color:tint' } };
  cube.materialId = 2;
  const cached = cube.material.parameter('tint');
  const renamed = window.structuredClone(exposed);
  renamed.properties[0].name = 'SurfaceTint';
  renamed.graphDescriptor.fragment.nodes[1].name = 'SurfaceTint';
  renamed.graphDescriptor.fragment.edges[0][0].port = 'SurfaceTint';
  item.syncShader(renamed);
  item.properties[0].value.value = [0, 0, 1, 1];
  materialManager.refreshMaterial(2);
  check(cached.value[0] === 0 && cube.material.parameter('SurfaceTint') === cached, 'Cached handle missed asset edit');
  item.syncShader(exposed);
  item.properties[0].value.value = [1, 1, 1, 1];
  materialManager.refreshMaterial(2);
  await draw(0, true);
  const motion = new Playback(box, { find: () => ({ clip: { ...tint, tracks: [track] } }) });
  motion.play();
  cube.materialId = 2;
  await draw(0, true);
  motion.seek(0.5);
  const color = cube.material.parameter('Tint');
  check(color && color === cube.material.parameter('tint'), 'Tint lookup failed');
  color.value = [1, 0, 0, 1];
  color.value = [1, 1, 0, 1];
  expectPixel('masked material', await draw(0, true), [0, 255, 0]);
  const buffer = box.cubeDrawable.material.fragBindings.uniformsBuffer;
  check(writes.get(buffer) === 1, 'Expected a single coalesced material upload');
  motion.seek(0.5);
  color.value = [0, 1, 0, 1];
  await draw(0, true);
  check(writes.get(buffer) === 1, 'Masked or unchanged values triggered a write');
  color.value = [1, 0, 1, 1];
  expectPixel('paused live material', await draw(0, true), [0, 0, 255]);
  // Two placements share one asset. Switch visibility to read the same
  // pixel from each while retaining both GPU allocations.
  const sibling = makeNode(5, { Transform: {}, Cube: { materialId: 2, castShadows: false } });
  parent.addNode(sibling);
  const siblingColor = sibling.cubeRuntime.material.parameter('Tint');
  siblingColor.value = [1, 0, 0, 1];
  const readyBy = performance.now() + 10000;
  while (!sibling.cubeDrawable && !scene.treeError && performance.now() < readyBy) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  check(sibling.cubeDrawable, scene.treeError || 'Timed out loading sibling material');
  transform.enabled = false;
  expectPixel('independent sibling material', await draw(0, false), [255, 0, 0]);
  const siblingMaterial = sibling.cubeDrawable.material;
  const siblingBuffer = siblingMaterial.fragBindings.uniformsBuffer;
  check(siblingMaterial.pipeline === box.cubeDrawable.material.pipeline && siblingBuffer !== buffer,
    'Expected a shared pipeline with independent placement buffers');
  check(writes.get(siblingBuffer) === 1 && writes.get(buffer) === 2, 'Sibling contaminated material uploads');
  sibling.detachSelf();
  sibling.releaseBindings();
  check(!siblingColor.valid && color.valid, 'Removing a placement released the wrong handle');
  transform.enabled = true;
  expectPixel('original after sibling removal', await draw(0, true), [0, 0, 255]);
  check(writes.get(buffer) === 2, 'Unchanged original material was uploaded again');

  const preview = { position: [0, 0, 0], pinnedMaterials: true,
    components: { [track.target.property]: [1, 1, 0, 1] } };
  motion.pin({ node: box, clip: { ...tint, tracks: [track] }, time: 0, overlays: [{ node: box, preview }] });
  await motion.frame(0, renderer.scene, async () => {});
  expectPixel('pinned material', await draw(0, true), [255, 255, 0]);
  color.value = [1, 1, 0, 1];
  await motion.frame(0, renderer.scene, async () => {});
  expectPixel('pinned material after live write', await draw(0, true), [255, 255, 0]);
  check(writes.get(buffer) === 3, 'Pinned preview uploaded unchanged values');
  motion.pin();
  expectPixel('unpin restores masked material', await draw(0, true), [0, 255, 0]);
  check(writes.get(buffer) === 4, 'Restoring the suspended pose did not update its buffer');
  color.value = [1, 0, 1, 1];
  box.animationPlayerRuntime.stop();
  await motion.frame(0, renderer.scene, async () => {});
  expectPixel('released material', await draw(0, true), [255, 0, 255]);
  check(writes.get(buffer) === 5, 'Expected one upload per changed material');
  motion.stop();
  check(!color.valid, 'Stale handle after material reset');
  expectPixel('reset material', await draw(0, true), [255, 255, 255]);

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
  emitter.particleRuntime.update({ renderer: { mode: 'Mesh', meshId: 10, materialId: 2 } });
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
  emitter.particleRuntime.material.parameter('tint').value = [0, 1, 0, 1];
  await batchDraw(mesh, 4);
  const instance = particles[0].drawable.material;
  check(particles.every(p => p.drawable.material === instance), 'Emitter split its material instance');
  await batchDraw(mesh, 4);
  check(writes.get(instance.fragBindings.uniformsBuffer) === 1, 'Expected one upload across all particles');
  await verifyRendererRetry(renderer, box.renderNode, check);
  await verifyParticleAnimation(renderer, check);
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
