/* global window, document, performance, setTimeout */
import { vec4 } from 'wgpu-matrix';
import { verifyMeshBatches } from './mesh-batches.mjs';
import { RenderView } from '../../src/Renderer/RenderView';
import { verifyPlaybackCamera } from './playback-camera.mjs';
import { verifyViewport } from './viewport.jsx';
import { verifyCamera } from './camera.mjs';
import { verifyParticleAnimation } from './particle-animation.jsx';
import { verifyRendererRetry } from './particle-renderer.jsx';
import { modelManager } from '../../src/Renderer/Models/ModelManager';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import Renderer from '../../src/Renderer/Renderer';
import Playback from '../../src/Animation/Playback';
import { bindGroups } from '../../src/Renderer/BindGroups';
import { gpu } from '../../src/Renderer/Gpu';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

window.verifyBuiltins = async () => {
  verifyCamera(check);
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
    AnimationPlayer: { autoplay: 1, speed: 1 } });
  const lamp = makeNode(3, { Transform: {}, Light: { lightType: 'directional', castShadows: true },
    AnimationPlayer: { autoplay: 2, speed: 1 } });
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
  let rejectBuffer;
  const failure = new Error('Injected synchronous queue write failure');
  async function rejectOnce(target, submit) {
    rejectBuffer = target;
    try {
      await submit();
      throw new Error('Expected an upload to ' + target.label);
    } catch (error) {
      if (error !== failure) throw error;
    } finally {
      rejectBuffer = undefined;
    }
  }
  queue.writeBuffer = (buffer, ...args) => {
    if (buffer === rejectBuffer) throw failure;
    write(buffer, ...args);
    writes.set(buffer, (writes.get(buffer) ?? 0) + 1);
    if (buffer.label === 'lights') uploads++;
  };
  // The deferred pass clears the caster list after submitting the frame.
  const shadows = renderer.directionalShadows;
  const render = shadows.render.bind(shadows);
  shadows.render = (encoder, casters, ...args) => {
    casts = casters.has(box.cubeDrawable.drawable);
    return render(encoder, casters, ...args);
  };

  async function draw(expectedUploads, expectedCaster, sampleRow) {
    const deadline = performance.now() + 10000;
    while ((!box.cubeDrawable || box.meshLoading) && !scene.treeError && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    check(box.cubeDrawable && !box.meshLoading, scene.treeError || 'Timed out loading cube material');
    const before = uploads;
    casts = undefined;
    renderer.scene.updateTransforms();
    await renderer.drawScene(++frames * 16);
    // Read the submitted canvas before the browser presents and discards it.
    pixels.drawImage(canvas, 160, 100, 1, 1, 0, 0, 1, 1);
    const rgb = [...pixels.getImageData(0, 0, 1, 1).data].slice(0, 3);
    sampleRow?.(x => {
      const clip = vec4.transformMat4([x, 1, 0, 1], renderer.view.viewProjection);
      const column = Math.floor((1 + clip[0] / clip[3]) * canvas.width / 2);
      pixels.drawImage(canvas, column, 100, 1, 1, 0, 0, 1, 1);
      return [...pixels.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, canvas);
    await queue.onSubmittedWorkDone();
    check(uploads - before === expectedUploads, 'Frame ' + frames + ' light uploads ' + (uploads - before));
    check(casts === expectedCaster, 'Frame ' + frames + ' shadow caster ' + casts);
    return rgb;
  }

  const cameraWrites = expected => {
    const counts = renderer.frameBindGroup.buffer.slice(0, 5).map(buffer => writes.get(buffer) ?? 0);
    check(counts.join() === expected.join(), 'Unexpected camera writes ' + counts + ' expected ' + expected);
  };
  let submitted;
  const unsubscribe = renderer.addFrameListener(view => { submitted = view; });
  const white = await draw(1, true);
  const repeat = await draw(0, true);
  cameraWrites([1, 1, 1, 1, 1]);
  check(submitted && submitted.viewProjection !== renderer.view.viewProjection, 'Missing submitted snapshot');
  const originalLights = renderer.frameBindGroup.buffer[5];
  renderer.createCameraBindGroups(bindGroups.getBindGroupLayout0());
  const lights = renderer.frameBindGroup.buffer[5];
  check(originalLights !== lights, 'Camera bindings retained the old light buffer');
  await draw(1, true);
  await draw(0, true);
  check(writes.get(originalLights) === 1 && writes.get(lights) === 1, 'Replacement light initialization');
  cameraWrites([1, 1, 1, 1, 1]);
  renderer.camera.rotateY = 15;
  await draw(1, true);
  await draw(0, true);
  cameraWrites([1, 2, 2, 2, 1]);
  renderer.camera.rotateY = 0;
  await draw(1, true);
  light.castShadows = false;
  await draw(1, undefined);
  light.castShadows = true;
  await draw(1, true);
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
  cameraWrites([1, 3, 3, 3, 1]);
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
  await rejectOnce(lights, () => renderer.drawScene(frames * 16));
  const green = await draw(1, true);
  light.color[0] = 0.5;
  expectPixel('paused masked light', await draw(0, true), [0, 255, 0]);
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
  const shared = box.cubeDrawable.material;
  const base = shared.fragBindings.uniformsBuffer;
  const fragment = window.GPUShaderStage.FRAGMENT;
  const initialWrites = writes.get(base);
  check(initialWrites === 1, 'Expected one upload for the initialized shared material');
  shared.setPropertyValues(fragment, item.properties);
  shared.updateProperty(fragment, 'Tint', [1, 1, 1, 1]);
  check(writes.get(base) === initialWrites, 'Identical material defaults triggered a write');
  await rejectOnce(base, () => shared.updateProperty(fragment, 'Tint', [0, 0, 1, 1]));
  expectPixel('retried default', await draw(0, true), [0, 0, 255]);
  shared.setPropertyValues(fragment, item.properties);
  expectPixel('restored default', await draw(0, true), [255, 255, 255]);
  check(writes.get(base) === initialWrites + 2, 'Default retry or restoration wrote more than once');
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
  await rejectOnce(buffer, () => box.cubeDrawable.material);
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
  const geometry = box.cubeDrawable.drawable;
  await materialManager.get(2, geometry.type, geometry.vertexProperties, true);
  expectPixel('replacement material', await draw(0, true), [255, 0, 255]);
  const replacement = box.cubeDrawable.material.fragBindings.uniformsBuffer;
  await draw(0, true);
  check(replacement !== buffer && writes.get(replacement) === 1 && writes.get(buffer) === 5,
    'Replacement instance missed initialization or reused an obsolete buffer');
  motion.stop();
  check(!color.valid, 'Stale handle after material reset');
  expectPixel('reset material', await draw(0, true), [255, 255, 255]);

  // Keep an active cube override on the same asset as the paused mesh emitter.
  cube.materialId = 2;
  await verifyMeshBatches({ makeNode, parent, box, draw, expectPixel, renderer, device, writes });
  cube.material.parameter('tint').value = [1, 0, 0, 1];
  expectPixel('shared asset cube', await draw(0, true), [255, 0, 0]);
  const cubeBuffer = box.cubeDrawable.material.fragBindings.uniformsBuffer;
  // Returning to the same asset can reuse the placement buffer from before Stop.
  const cubeWrites = writes.get(cubeBuffer);
  check(cubeWrites === (cubeBuffer === replacement ? 2 : 1), 'Unexpected cube uploads on reassignment');

  // A procedural mesh can override the same material as a Cube without
  // changing the other placement or rebuilding the surface for a material swap.
  const panel = makeNode(12, { Transform: { translate: [0, 1, 1.5] },
    Mesh: { geometry: { bevelRadius: 0.15 }, materialId: 2, castShadows: false } });
  renderer.scene.addNode(panel.renderNode);
  const waitForPanel = async () => {
    const deadline = performance.now() + 10000;
    while (panel.meshLoading && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    check(panel.meshDrawable && !panel.meshLoading && !scene.treeError, scene.treeError || 'Mesh loading timed out');
  };
  await waitForPanel();
  const surface = panel.meshDrawable.drawable.vertexBuffer;
  const panelTint = panel.meshRuntime.material.parameter('tint');
  panelTint.value = [0, 1, 0, 1];
  expectPixel('Mesh live tint', await draw(0, true), [0, 255, 0]);
  const panelBuffer = panel.meshDrawable.material.fragBindings.uniformsBuffer;
  check(panelBuffer !== cubeBuffer && writes.get(panelBuffer) === 1, 'Mesh shared Cube parameter storage');
  await draw(0, true);
  check(writes.get(panelBuffer) === 1, 'Unchanged Mesh tint uploaded again');
  panel.meshRuntime.materialId = 1;
  await waitForPanel();
  check(!panelTint.valid && panel.meshDrawable.drawable.vertexBuffer === surface,
    'Mesh material swap rebuilt geometry');
  expectPixel('Mesh changed material', await draw(0, true), [0, 0, 255]);
  panel.resetRuntime();
  await waitForPanel();
  expectPixel('Mesh restored material', await draw(0, true), [255, 255, 255]);
  renderer.scene.removeNode(panel.renderNode);
  panel.releaseBindings();
  expectPixel('Cube retained tint', await draw(0, true), [255, 0, 0]);

  // Exercise actual GPU batches without advancing the particles between draws.
  const emitter = makeNode(4, { Transform: {}, ParticleSystem: {
    emissions: { rate: 0, bursts: [{ time: 0, count: { value: [4, 4] }, cycles: 1, probability: 1 }] },
    shape: { type: 'Box' }, renderer: { enabled: true },
  } });
  renderer.scene.addNode(emitter.renderNode);
  const system = emitter.particleSystem;
  await system.update(0, 0, renderer.view);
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
  await system.present(renderer.view);
  await batchDraw(billboard, 0);
  emitter.particleRuntime.update({ renderer: { enabled: true, mode: 'Vertical Billboard' } });
  await system.present(renderer.view);
  await batchDraw(billboard, 4);
  modelManager.modelMap.set(10, box.renderNode);
  emitter.particleRuntime.update({ renderer: { mode: 'Mesh', meshId: 10, materialId: 2 } });
  const deadline = performance.now() + 10000;
  do {
    await system.present(renderer.view);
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
  const emitterBuffer = instance.fragBindings.uniformsBuffer;
  const tintHandle = emitter.particleRuntime.material.parameter('tint');
  tintHandle.value = [1, 0, 0, 1];
  tintHandle.value = [0, 0, 1, 1];
  await rejectOnce(emitterBuffer, () => particles[0].drawable.material);
  await batchDraw(mesh, 4);
  tintHandle.value = [0, 0, 1, 1];
  await batchDraw(mesh, 4);
  check(emitterBuffer !== cubeBuffer, 'Emitter reused the cube uniform buffer');
  check(writes.get(emitterBuffer) === 2, 'Paused emitter retry duplicated a write');
  check(writes.get(cubeBuffer) === cubeWrites && writes.get(buffer) === 5, 'Emitter edit affected a cube buffer');
  await verifyRendererRetry(renderer, box.renderNode, check);
  await verifyParticleAnimation(renderer, check);
  const oldFrame = [...submitted.viewProjection];
  renderer.camera.position[0] += 1;
  await rejectOnce(renderer.frameBindGroup.buffer[2], () => renderer.drawScene(1000));
  check(submitted.viewProjection.every((v, i) => v === oldFrame[i]), 'Failed frame changed picking');
  cameraWrites([1, 4, 3, 3, 1]);
  await renderer.drawScene(1001);
  cameraWrites([1, 4, 4, 4, 1]);
  renderer.view.lens.verticalFov = 50;
  await renderer.drawScene(1002);
  cameraWrites([2, 4, 4, 4, 1]);
  canvas.width = 400;
  await renderer.drawScene(1003);
  cameraWrites([3, 4, 4, 4, 2]);
  const external = new RenderView();
  const shot = makeNode(100, { Transform: { translate: [0, 0, 1.4] }, Camera: {} });
  check(shot.cameraRuntime.prepareView(external), 'Camera component was inactive');
  await renderer.drawScene(1004, external);
  cameraWrites([4, 5, 5, 5, 3]);
  const externalProjection = [...submitted.viewProjection];
  renderer.camera.changeRotation(15, 0);
  shot.cameraRuntime.prepareView(external);
  await renderer.drawScene(1005, external);
  check(submitted.viewProjection.every((v, i) => v === externalProjection[i]),
    'Editor navigation changed external view');
  cameraWrites([4, 5, 5, 5, 3]);
  shot.transformRuntime.setRotation(0, 0.4, 0);
  shot.cameraRuntime.prepareView(external);
  await renderer.drawScene(1006, external);
  cameraWrites([4, 6, 6, 5, 3]);
  shot.cameraRuntime.setLens({ projection: 'Orthographic', orthographicSize: 4, nearClip: -5 });
  shot.cameraRuntime.prepareView(external);
  await renderer.drawScene(1007, external);
  cameraWrites([5, 6, 6, 5, 3]);
  unsubscribe();
  await verifyPlaybackCamera(check, writes);
  await verifyViewport(check);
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
