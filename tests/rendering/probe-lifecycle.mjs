/* global window, document, performance, setTimeout */
import Playback from '../../src/Animation/Playback';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { brdfBytes } from '../../src/Environment/EnvironmentMemory';
import Project from '../../src/Project/Types/Project';
import { cameraProperties, lightProperties, probeProperties } from '../../src/Properties/Components';
import { gpu } from '../../src/Renderer/Gpu';
import Renderer from '../../src/Renderer/Renderer';
import { store } from '../../src/State/store';
import { check } from '../inspector/input.mjs';

async function until(condition, message) {
  const deadline = performance.now() + 10000;
  while (!condition()) {
    check(performance.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

window.verifyProbes = async (first, second, hdr) => {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  const create = async () => {
    const renderer = store.mainView = await Renderer.create(false);
    renderer.setCanvas(canvas);
    renderer.setViewportPixelSize(canvas.width, canvas.height);
    return renderer;
  };
  let renderer = await create();
  let project;
  let scene;
  let lookups = 0;
  let captures = 0;
  let writes = 0;
  const request = window.fetch;
  window.fetch = (url, options) => {
    if (options?.method && options.method !== 'GET') writes++;
    return request(url, options);
  };
  const open = async ([id, sceneId]) => {
    if (project) {
      project.releaseScenes(scene);
      check(!scene.probeRuntime && !renderer.probeBinding, 'Released project retained a probe');
    }
    project = store.project = new Project();
    await project.open(id);
    const find = project.getItemByItemId.bind(project);
    project.getItemByItemId = (...args) => { lookups++; return find(...args); };
    scene = store.scene = await find(sceneId, 'scene').getItem();
    scene.renderScene();
    check(!renderer.probeBinding, 'New scene inherited a cube');
    return scene.probeRuntime;
  };
  const refresh = async probe => {
    await until(() => !probe.blocked, 'Refresh blocked: ' + probe.blocked);
    const history = scene.sceneUndo.length;
    const saves = writes;
    await probe.refresh();
    check(probe.status === 'Ready' && renderer.probeBinding, probe.error || 'Capture did not publish');
    check(scene.sceneUndo.length === history && saves === writes, 'Refresh saved or entered history');
    return renderer.probeBinding;
  };
  const edit = async (field, value) => {
    scene.previewEnvironment(field, value);
    scene.finishEnvironmentEdit(field);
    await scene.pendingSaves;
  };
  const device = gpu.device;
  device.pushErrorScope('validation');
  try {
    const capture = renderer.refreshProbe.bind(renderer);
    renderer.refreshProbe = (...args) => { captures++; return capture(...args); };
    const probe = await open(first);
    await scene.setComponentPresence(scene.root, 'Camera', cameraProperties.decode());
    await scene.setDefaultCamera(scene.root);
    await scene.setComponentPresence(scene.root, 'Light', lightProperties.decode());
    await scene.setLightingPresets([{ id: 'test', name: 'Night', version: 1, lights: [{
      id: 'root', target: { nodeId: null, instancePath: [] }, enabled: false, lightType: 'point',
      lightingMode: 'Legacy', intensity: 1, color: [1,1,1,1], useTemperature: false, temperatureK: 3000,
    }] }]);
    await scene.setComponentPresence(scene.root, 'ReflectionProbe', probeProperties.decode());
    scene.setEnvironmentAsset(hdr);
    await scene.pendingSaves;
    const playback = renderer.playback = new Playback(scene.root, project.clips);
    const cube = await refresh(probe);
    const before = lookups;
    const preview = scene.lightingPreview;
    const saves = writes;
    check(preview.start('test') && probe.status === 'Stale' && probe.blocked, 'Preview did not flag old reflections');
    await probe.refresh();
    preview.exit();
    check(probe.status === 'Ready' && renderer.probeBinding === cube && captures === 1 && writes === saves,
      'Lighting preview saved or replaced the reflection capture');
    probe.setPreview(true);
    await probe.refresh();
    probe.setPreview(false);
    playback.play();
    for (const mode of ['scene', 'output']) {
      renderer.viewMode = mode;
      await renderer.drawScene(0);
      await probe.refresh();
      playback.pause();
      await probe.refresh();
      playback.play();
    }
    playback.stop();
    check(captures === 1 && lookups === before && renderer.probeBinding === cube && probe.status === 'Ready',
      'Playback or a view switch performed probe work');
    scene.setEnvironmentBackgroundMode('Environment');
    await scene.pendingSaves;
    await edit('backgroundIntensity', 0.5);
    check(probe.status === 'Ready', 'Background changed the capture');
    await edit('rotation', 1);
    check(probe.status === 'Stale' && renderer.probeBinding === cube, 'Yaw lost the published cube');
    await refresh(probe);
    await scene.stepSceneHistory('undo');
    check(probe.status === 'Stale', 'Yaw undo did not invalidate');
    await refresh(probe);
    await scene.stepSceneHistory('redo');
    check(probe.status === 'Stale' && captures === 3, 'Redo automatically refreshed or missed yaw');

    const other = await open(second);
    check(!other.node && other.blocked, 'Unassigned scene permitted capture');
    await scene.setComponentPresence(scene.root, 'ReflectionProbe', probeProperties.decode());
    await refresh(other);
    await scene.setComponentPresence(scene.root, 'ReflectionProbe', null);
    check(!other.node && !renderer.probeBinding, 'Component removal retained cube');
    await scene.stepSceneHistory('undo');
    check(other.node === scene.root && other.status === 'Needs capture' && !renderer.probeBinding,
      'Undo failed to restore the selection without pixels');
    await refresh(other);
    const pending = other.refresh();
    check(other.status === 'Capturing' && !renderer.probeBinding, 'Replacement retained old binding');
    const reopened = await open(first);
    await pending;
    check(reopened.node === scene.root && reopened.status === 'Needs capture' && !renderer.probeBinding,
      'Reopen restored pixels or late work crossed projects');
    const old = await refresh(reopened);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    device.destroy();
    await until(() => !gpu.d, 'Device loss was not observed');
    check(!renderer.probeBinding && reopened.status === 'Needs capture' && reopened.blocked,
      'Lost device retained cube');
    renderer.clearCanvas(canvas);
    scene.removeScene();
    renderer = await create();
    gpu.device.pushErrorScope('validation');
    scene.renderScene();
    await until(() => scene.environmentRuntime.status === 'ready', 'HDR did not recover');
    check(!renderer.probeBinding && scene.probeRuntime.status === 'Needs capture',
      'Recovery rebuilt probe automatically');
    const recovered = await refresh(scene.probeRuntime);
    check(recovered.cube !== old.cube && recovered.brdf !== old.brdf, 'Reused lost device resources');
    await renderer.drawScene(0);
    project.releaseScenes(scene);
    check(!renderer.probeBinding, 'Final release retained a binding');
    await until(() => environmentCubes.usage.allocatedBytes === brdfBytes, 'Probe leaked after release');
    const recoveryError = await gpu.device.popErrorScope();
    check(!recoveryError, recoveryError?.message);
  } finally {
    window.fetch = request;
    project?.releaseScenes();
    renderer.clearCanvas(canvas);
  }
};
