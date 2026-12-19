/* global window, document, performance, GPURenderPassEncoder */
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { probeResidentBytes } from '../../src/Renderer/ProbeCapture';
import { check } from '../inspector/input.mjs';
import { captureRoomMotion, createViewport, drawable, names, room, waitForMeshes } from './room-fixture.mjs';
import { gpuTimes, playbackTimes } from './frame-times.mjs';

// Count a separate frame so the wrappers cannot perturb the timed samples.
async function counters(queue, draw) {
  const result = { draws: 0, indexed: 0, bufferWrites: 0, bufferBytes: 0, textureWrites: 0 };
  const pass = GPURenderPassEncoder.prototype;
  const restore = [];
  function wrap(target, name, count) {
    const original = target[name];
    target[name] = function(...args) {
      count(...args);
      return original.apply(this, args);
    };
    restore.push(() => { target[name] = original; });
  }
  try {
    wrap(pass, 'draw', () => result.draws++);
    wrap(pass, 'drawIndexed', () => { result.draws++; result.indexed++; });
    wrap(queue, 'writeTexture', () => result.textureWrites++);
    wrap(queue, 'writeBuffer', (_buffer, _offset, data, start = 0, size) => {
      const stride = data.BYTES_PER_ELEMENT ?? 1;
      result.bufferWrites++;
      result.bufferBytes += size === undefined ? data.byteLength - start * stride : size * stride;
    });
    await draw();
    check(result.indexed > 0, 'Missing geometry counters');
    return result;
  } finally {
    restore.forEach(f => f());
  }
}

window.nightReview = async (frames, reverse) => {
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  document.body.append(canvas);
  device.pushErrorScope('validation');
  const start = performance.now();
  const study = await room(renderer, 19, 258, 1205);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d');
  const images = {};
  const views = {};
  const draw = async key => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (key) context.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
    if (key) images[key] = copy.toDataURL('image/webp', 0.97);
  };
  const settings = { enabled: true, sizeX: 3.7084, sizeY: 2.8194, sizeZ: 4.8387, intensity: 1, fadeDistance: 0.15 };
  const memory = () => environmentCubes.usage.residentBytes;
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing panorama');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    check(study.scene.environmentRuntime.intensity === 0, 'Expected nighttime study');
    await draw('saved');
    const coldMs = performance.now() - start;
    const base = memory();
    const refreshMs = [];
    for (let i = 0; i < 3; i++) {
      const begin = performance.now();
      await renderer.refreshProbe([0, 1.4097, 0.70935], () => true, settings);
      await device.queue.onSubmittedWorkDone();
      refreshMs.push(+(performance.now() - begin).toFixed(2));
      check(memory() === base + probeResidentBytes, 'Unexpected probe residency');
    }
    const binding = renderer.probeBinding;
    const order = reverse ? [2, 1, 0] : [0, 1, 2];
    for (const i of order) {
      study.select(names[i]);
      for (const mode of reverse ? ['local', 'global'] : ['global', 'local']) {
        renderer.updateProbeSettings({ ...settings, enabled: mode === 'local' });
        const key = mode + '-' + (i + 1);
        await draw();
        await draw(key);
        const steady = await counters(device.queue, draw);
        const timing = await gpuTimes(renderer, draw, 21, true);
        check(timing, 'Timestamp support required');
        renderer.playback.play();
        try {
          const playback = await playbackTimes(renderer, device, 30, frames);
          views[key] = { steady, timing, playback };
        } finally {
          renderer.playback.stop();
        }
        if (!reverse && frames === 180) {
          await captureRoomMotion(study, i, key, draw);
          views[key].cameraEdit = await counters(device.queue, draw);
        }
        await draw(key + '_restored');
        check(images[key] === images[key + '_restored'], 'Playback or motion changed ' + key);
        delete images[key + '_restored'];
        check(renderer.probeBinding === binding, 'Probe replaced during playback');
      }
    }
    const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table').transformRuntime;
    const pose = table.beginPosePreview();
    const [x, y, z] = table.position;
    pose.update([x + 0.15, y, z], table.rotation);
    const casterEdit = await counters(device.queue, draw);
    pose.release();
    await draw();
    renderer.clearProbe();
    await device.queue.onSubmittedWorkDone();
    check(memory() === base, 'Probe not released');
    const lights = study.scene.root.children.filter(n => n.lightRuntime && n.active);
    check(lights.length === 3, 'Expected three nighttime sources');
    for (const { lightRuntime: light } of lights) {
      light.pointCastShadows = false;
      light.spotCastShadows = false;
    }
    for (const i of order) {
      study.select(names[i]);
      const key = 'unshadowed-' + (i + 1);
      await draw(key);
      views[key] = { steady: await counters(device.queue, draw), timing: await gpuTimes(renderer, draw, 21, true) };
      check(images[key] !== images['global-' + (i + 1)], 'Shadow diagnostic failed');
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { casterEdit, adapter: device.adapterInfo.architecture, cameras: study.cameras, coldMs, refreshMs,
      batches: new Set(study.nodes.map(n => drawable(n).drawable)).size,
      base, probeResidentBytes, peak: environmentCubes.usage.peakBytes, views, images };
  } finally {
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
