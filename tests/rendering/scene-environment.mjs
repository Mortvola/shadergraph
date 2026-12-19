/* global window, document, Response, performance, setTimeout */
import { display } from './diffuse-reference.mjs';
import { close, withDiffusePass } from './diffuse-pass.mjs';
import { backgroundPixel, verifyBackground, verifyDirections } from './background.mjs';
import { verifyDiffuseLighting } from './diffuse-lighting.mjs';
import { runInAction } from 'mobx';
import Playback from '../../src/Animation/Playback';
import { brdfBytes } from '../../src/Environment/EnvironmentMemory.ts';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import Project from '../../src/Project/Types/Project';
import { cameraProperties } from '../../src/Properties/Components';
import { gpu } from '../../src/Renderer/Gpu';
import Renderer from '../../src/Renderer/Renderer';
import { store } from '../../src/State/store';
import { check } from '../inspector/input.mjs';

async function until(condition, message) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    check(performance.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

window.verifyRuntime = async (projectId, sceneId, first, second, constant) => {
  const project = store.project = new Project();
  await project.open(projectId);
  const renderer = store.mainView = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(160, 90);
  const scene = store.scene = await project.getItemByItemId(sceneId, 'scene').getItem();
  await scene.setComponentPresence(scene.root, 'Camera', cameraProperties.decode());
  await scene.setDefaultCamera(scene.root);
  check(scene.defaultCameraRuntime, 'Missing Output camera');
  const asset = project.getItemByItemId(first, 'environment');
  const find = project.getItemByItemId.bind(project);
  let lookups = 0;
  project.getItemByItemId = (...args) => {
    lookups++;
    return find(...args);
  };
  const device = gpu.device;
  const write = device.queue.writeBuffer;
  const settings = [];
  device.queue.writeBuffer = function(buffer, offset, data, ...args) {
    if (buffer.label === 'Scene environment settings') settings.push([...data]);
    write.call(this, buffer, offset, data, ...args);
  };
  const original = window.fetch;
  let writes = 0;
  let files = 0;
  let hold = false;
  let blocked;
  let fail = false;
  let metadataRequests = 0;
  window.fetch = (url, options) => {
    if (options?.method && options.method !== 'GET') writes++;
    if (url === '/api/environments/' + first && ++metadataRequests === 1) {
      return Promise.resolve(new Response('{"message":"Metadata unavailable"}',
        { status: 404, headers: { 'Content-Type': 'application/json' } }));
    }
    if (url.endsWith('/file')) {
      files++;
      if (hold) {
        blocked = options.signal;
        return new Promise((_, reject) => {
          blocked.addEventListener('abort', () => reject(blocked.reason), { once: true });
        });
      }
      if (fail) return Promise.resolve(new Response('{"message":"Test failure"}',
        { status: 404, headers: { 'Content-Type': 'application/json' } }));
    }
    return original(url, options);
  };
  const draw = () => renderer.drawScene(performance.now());
  device.pushErrorScope('validation');
  try {
    scene.renderScene();
    const runtime = scene.environmentRuntime;
    check(runtime && renderer.environment === runtime && runtime.status === 'unassigned', 'Wrong runtime');
    await draw();
    check(!files && !settings.length && !lookups && !runtime.binding, 'Unassigned scene prepared an HDR');
    check(!renderer.combinePass.environment, 'Unassigned scene created an environment pipeline');
    scene.setEnvironmentAsset(first);
    await scene.pendingSaves;
    await until(() => runtime.status === 'error', 'Missing metadata failure');
    check(runtime.error === 'Metadata unavailable' && runtime.canRetry && !files, 'Unexpected metadata failure');
    const create = device.createTexture;
    device.createTexture = function(descriptor) {
      if (descriptor.label === 'Environment BRDF') throw new Error('Injected BRDF failure');
      return create.call(this, descriptor);
    };
    try {
      runtime.retry();
      await until(() => runtime.error === 'Injected BRDF failure', 'Missing table failure');
      check(runtime.canRetry && !runtime.binding && files === 1, 'Failed table retained binding');
    } finally {
      device.createTexture = create;
    }
    runtime.retry();
    await until(() => runtime.status === 'ready', 'Environment not ready');
    check(metadataRequests === 2, 'Duplicate metadata requests');
    const initial = runtime.binding;
    const preview = environmentCubes.acquire(asset.item, () => {});
    check(preview.state.resource === initial.cube && files === 1, 'Scene and preview did not share');
    preview.release();
    await draw();
    check(settings.length === 1 && settings[0].join() === '1,1,0,-1', 'Initial settings not uploaded');
    const before = lookups;
    const history = scene.undoSceneLabel;
    const playback = renderer.playback = new Playback(scene.root, project.clips);
    playback.play();
    runtime.intensity = 2;
    runtime.intensity = 3;
    runtime.rotation = Math.PI / 2;
    runtime.backgroundIntensity = 0.5;
    for (const [field, value] of [
      ['backgroundIntensity', -1], ['backgroundIntensity', NaN], ['rotation', NaN],
      ['intensity', -1], ['intensity', Infinity],
    ]) {
      let rejected = false;
      try { runtime[field] = value; } catch { rejected = true; }
      check(rejected, 'Accepted invalid runtime setting');
    }
    playback.pause();
    renderer.viewMode = 'output';
    await draw();
    check(settings.length === 2 && settings[1][0] === 3 && Math.abs(settings[1][1]) < 1e-6 &&
      settings[1][2] === 1, 'Output did not coalesce live updates');
    playback.play();
    renderer.viewMode = 'scene';
    await draw();
    check(runtime.intensity === 3 && runtime.rotation === Math.PI / 2, 'Pause or resume lost live values');
    runtime.intensity = 0;
    runtime.rotation = 0;
    for (let i = 0; i < 100; i++) {
      runtime.intensity = 3;
      runtime.rotation = Math.PI / 2;
      runtime.flush();
    }
    check(settings.length === 2 && runtime.binding === initial && files === 1 && lookups === before,
      'Unchanged frames repeated environment work');
    check(runtime.backgroundIntensity === 0.5 && scene.toDescriptor().environment.backgroundIntensity === 1 &&
      settings.at(-1)[3] === -1, 'Hidden live brightness changed the descriptor or uniform');
    check(scene.toDescriptor().environment.intensity === 1 && !scene.environment.rotation &&
      scene.undoSceneLabel === history && writes === 1, 'Runtime edits reached authoring');
    scene.previewEnvironment('intensity', 4);
    check(runtime.intensity === 4 && runtime.rotation === Math.PI / 2, 'Inspector reset an unrelated live field');
    scene.finishEnvironmentEdit('intensity');
    await scene.pendingSaves;
    playback.stop();
    await draw();
    check(runtime.intensity === 4 && runtime.rotation === 0 && runtime.backgroundIntensity === 1 &&
      settings.at(-1).join() === '4,1,0,-1',
      'Stop failed to restore authored settings');
    await scene.stepSceneHistory('undo');
    check(runtime.intensity === 1 && files === 1 && runtime.binding === initial, 'Undo rebuilt cube');
    await scene.stepSceneHistory('redo');
    check(runtime.intensity === 4 && lookups === before, 'Numeric edits looked up assets');

    const prior = settings.length;
    scene.previewEnvironment('backgroundIntensity', 0);
    scene.finishEnvironmentEdit('backgroundIntensity');
    await scene.pendingSaves;
    runtime.flush();
    check(runtime.backgroundIntensity === 0 && settings.length === prior, 'Hidden brightness caused an upload');
    scene.setEnvironmentBackgroundMode('Environment');
    await scene.pendingSaves;
    runtime.flush();
    check(settings.at(-1)[3] === 0, 'Visible black confused with default');
    const savedRevision = scene.environmentRevision;
    const savedWrites = writes;
    playback.play();
    runtime.backgroundIntensity = 0.25;
    runtime.intensity = 2;
    runtime.rotation = 1;
    runtime.flush();
    runtime.flush();
    check(settings.length === prior + 2 && settings.at(-1)[3] === 0.25 && settings.at(-1)[0] === 2 &&
      runtime.binding === initial && lookups === before && files === 1, 'Repeated background work');
    renderer.previewCamera = scene.defaultCameraRuntime;
    for (const mode of ['camera', 'output', 'scene']) {
      renderer.viewMode = mode;
      await draw();
      check(runtime.backgroundIntensity === 0.25 && runtime.backgroundMode === 'Environment' &&
        runtime.binding === initial && settings.length === prior + 2, 'View switch changed background settings');
    }
    renderer.previewCamera = undefined;
    playback.stop();
    runtime.flush();
    check(settings.at(-1)[3] === 0 && scene.environmentRevision === savedRevision && writes === savedWrites,
      'Playback changed authored brightness');
    await scene.stepSceneHistory('undo');
    runtime.flush();
    check(runtime.backgroundMode === 'Default' && settings.at(-1)[3] === -1, 'Mode undo failed');
    await scene.stepSceneHistory('undo');
    check(runtime.backgroundIntensity === 1, 'Brightness undo failed');
    await scene.stepSceneHistory('redo');
    await scene.stepSceneHistory('redo');
    runtime.flush();
    check(runtime.backgroundMode === 'Environment' && settings.at(-1)[3] === 0, 'Background redo failed');

    playback.play();
    await verifyBackground(renderer, device, draw);
    await verifyDiffuseLighting(renderer, device, draw);
    // Exercise a new combine pass after a portrait resize and a rolled camera.
    const node = scene.root.renderNode;
    node.setPosition(9, -7, 12);
    node.setFromAngles(0, 0, Math.PI / 3);
    renderer.scene.updateTransforms();
    canvas.width = 95;
    canvas.height = 137;
    renderer.setViewportPixelSize(canvas.width, canvas.height);
    await draw();
    await verifyBackground(renderer, device, draw);
    check(Math.abs(renderer.sceneView.cameraToWorld[1]) > 0.8 &&
      renderer.sceneView.cameraToWorld[12] === 9, 'Rolled camera fixture did not move');
    node.setPosition(0, 0, 0);
    node.setFromAngles(0, 0, 0);
    renderer.scene.updateTransforms();
    await verifyDirections(runtime);
    const originalSky = await backgroundPixel(runtime);
    playback.stop();
    async function captureLighting() {
      let result;
      runtime.intensity = 0.125;
      runtime.flush();
      await withDiffusePass(async pixel => { result = await pixel(runtime.binding); });
      return result;
    }
    const beforeReplacement = await captureLighting();
    check(beforeReplacement[2] > beforeReplacement[0] && beforeReplacement[0] > 0, 'Directional HDR control');
    // Reverse the acquisition order. Leave the preview open through the switch.
    const other = await project.getItemByItemId(second, 'environment').getItem();
    const downloads = files;
    const firstOwner = environmentCubes.acquire(other, () => {});
    try {
      await until(() => firstOwner.state.status === 'ready', 'Preview did not prepare replacement');
      scene.setEnvironmentAsset(second);
      await scene.pendingSaves;
      await until(() => runtime.status === 'ready', 'Replacement asset not ready');
      check(runtime.binding.cube === firstOwner.state.resource && files === downloads + 1, 'Preview-first duplicate');
      check(runtime.binding.brdf === initial.brdf && runtime.binding.uniform !== initial.uniform,
        'Replacement must reuse the table and replace scene settings');
    } finally {
      firstOwner.release();
    }
    const replaced = await captureLighting();
    check(runtime.backgroundMode === 'Environment' && settings.at(-1)[3] === 0, 'Swap reset background');
    await verifyDirections(runtime);
    const replacementSky = await backgroundPixel(runtime);
    check(replacementSky.some((v, i) => Math.abs(v - originalSky[i]) > 0.01), 'Replacement retained old sky');
    check(replaced.some((v, i) => Math.abs(v - beforeReplacement[i]) > 0.01), 'Replacement retained stale light');
    scene.setEnvironmentAsset(constant);
    await scene.pendingSaves;
    await until(() => runtime.status === 'ready', 'Constant HDR not ready');
    // RGBE exponent 132, half-bin offset and 1/8 background intensity.
    close(await backgroundPixel(runtime), display([192, 64, 32].map(c => (c + 0.5) / 128)), 'Constant HDR');
    scene.setEnvironmentAsset(null);
    await scene.pendingSaves;
    check(runtime.status === 'unassigned' && runtime.backgroundMode === 'Environment', 'Clear lost mode');
    await backgroundPixel(runtime);
    scene.setEnvironmentAsset(first);
    await scene.pendingSaves;
    await until(() => runtime.status === 'ready', 'Original asset not restored');
    close(await captureLighting(), beforeReplacement, 'Original asset restored');
    hold = true;
    scene.setEnvironmentAsset(second);
    check(!runtime.binding, 'Stale lighting on reassignment');
    await scene.pendingSaves;
    await until(() => blocked, 'Missing download');
    await draw();
    await backgroundPixel(runtime);
    check(!renderer.combinePass.environment.group, 'Loading asset retained previous lighting');
    hold = false;
    fail = true;
    scene.setEnvironmentAsset(first);
    check(blocked.aborted, 'Reassignment did not abort download');
    await scene.pendingSaves;
    await until(() => runtime.status === 'error', 'Missing download failure');
    check(runtime.error === 'Test failure' && !runtime.binding && scene.environment.assetId === first,
      'Failure lost the reference or retained a binding');
    close(await captureLighting(), [0, 0, 0], 'Failed environment still illuminated the scene');
    await backgroundPixel(runtime);
    fail = false;
    runtime.retry();
    await until(() => runtime.status === 'ready', 'Failed retry');
    await draw();
    check(renderer.combinePass.environment.current === runtime.binding, 'Retry did not restore lighting');
    close(await captureLighting(), beforeReplacement, 'Retry changed lighting');
    close(await backgroundPixel(runtime), originalSky, 'Retry changed background');
    const previous = runtime.binding;
    const count = files;
    runInAction(() => { asset.item = { ...asset.item, revision: asset.item.revision + 1 }; });
    await until(() => runtime.status === 'ready' && runtime.binding !== previous, 'Stale revision');
    check(files === count + 1, 'Unexpected revision downloads');
    close(await captureLighting(), beforeReplacement, 'Revision changed lighting');

    const folder = asset.parent;
    runInAction(() => { folder.items = folder.items.filter(item => item !== asset); });
    check(!runtime.binding && runtime.error && !runtime.canRetry && runtime.assetId === first,
      'Missing asset retained stale binding');
    await backgroundPixel(runtime);
    folder.addItem(asset);
    await until(() => runtime.status === 'ready', 'Restored asset did not rebind');
    renderer.clearCanvas(canvas);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    const old = runtime.binding;
    device.destroy();
    await until(() => runtime.status === 'waiting', 'Scene did not invalidate lost device');
    check(!runtime.binding && await gpu.ready(), 'Replacement device unavailable');
    await until(() => runtime.status === 'ready', 'Failed device recovery');
    check(runtime.binding.brdf && runtime.binding.brdf !== old.brdf, 'Stale BRDF table');
    check(runtime.binding.cube !== old.cube && runtime.binding.uniform !== old.uniform, 'Stale GPU binding');
    close(await captureLighting(), beforeReplacement, 'Replacement GPU changed lighting');
    close(await backgroundPixel(runtime), originalSky, 'Replacement GPU changed background');
    const shared = environmentCubes.acquire(asset.item, () => {});
    scene.removeScene();
    check(!renderer.environment && !scene.environmentRuntime && !runtime.binding && runtime.status === 'released',
      'Scene removal leaked resources');
    check(shared.state.status === 'ready', 'Scene removal invalidated another owner');
    shared.release();
    await until(() => environmentCubes.usage.allocatedBytes === brdfBytes, 'Leaked cubemap');
    check(!scene.saveErrors.size, 'Unexpected persistence error');
  } finally {
    window.fetch = original;
    device.queue.writeBuffer = write;
    project.releaseScenes();
  }
};
