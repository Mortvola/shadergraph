/* global document */
import { check } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import Renderer from '../../src/Renderer/Renderer';
import CameraProps from '../../src/Renderer/Properties/CameraProps';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { display } from './diffuse-reference.mjs';

// A uniform sky gives an independent analytic reference for the meter and
// adaptation. Read the displayed canvas only, never the meter's storage.
export async function verifyAutomaticExposure(binding, set) {
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true, colorSpace: 'display-p3' });
  const settings = { colorPipeline: 'Linear HDR', exposureMode: 'Automatic' };
  const camera = () => new CameraProps(settings).bind(new RenderNode());
  const first = camera(), second = camera();
  const playback = { outputCameraRuntime: first, timelineRevision: 0, active: true, playing: true, shaderTime: 0 };
  canvas.width = 97;
  canvas.height = 65;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(canvas.width, canvas.height);
  renderer.environment = { binding, flush() {} };
  renderer.playback = playback;
  renderer.previewCamera = first;
  renderer.viewMode = 'output';
  async function expect(brightness, seconds, linear, label) {
    playback.shaderTime += seconds;
    set(brightness);
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    const actual = ctx.getImageData(0, 0, 1, 1, { colorSpace: 'display-p3' }).data;
    const code = Math.round(display([linear, linear, linear])[0] * 255);
    check(actual[3] === 255 && actual.slice(0, 3).every(c => Math.abs(c - code) <= 1),
      label + ' expected ' + code + ' got ' + actual);
  }
  const device = gpu.device;
  const create = device.createBuffer;
  const live = new Set();
  device.createBuffer = function(descriptor) {
    const buffer = create.call(this, descriptor);
    if (descriptor.label === 'Exposure interval' || descriptor.label === 'Metered gain and stops') {
      live.add(buffer);
      const destroy = buffer.destroy.bind(buffer);
      buffer.destroy = () => { live.delete(buffer); destroy(); };
    }
    return buffer;
  };
  try {
    await expect(1, 0, 0.18, 'First sample');
    check(live.size === 2 && [...live].reduce((n, b) => n + b.size, 0) === 12, 'Unexpected meter buffers');
    const initial = [...live];
    await expect(4, 0.25, 0.36, 'Bright scene half-life');
    await expect(0.25, 1, 0.25 * Math.sqrt(0.09 * 0.72), 'Dark scene half-life');
    playback.playing = false;
    first.exposureEV = 1;
    await expect(1, 0, 2 * Math.sqrt(0.09 * 0.72), 'Compensation while paused');
    first.exposureEV = 0;
    playback.timelineRevision++;
    await expect(4, 2, 0.18, 'Seek while paused');
    await expect(1, 0, 0.045, 'Held sample');
    playback.outputCameraRuntime = second;
    await expect(1, 0, 0.18, 'Cut while paused');
    playback.outputCameraRuntime = first;
    await expect(0.25, 0, 0.18, 'Returning cut');
    renderer.viewMode = 'camera';
    await expect(1, 0, 0.18, 'Preview reset');
    renderer.viewMode = 'output';
    await expect(0, 0, 0, 'Black initialization');
    await expect(0.25, 0, 0.25, 'Black starts at unity');
    playback.playing = true;
    playback.timelineRevision++;
    await expect(1, 0, 0.18, 'Restart');
    await expect(0, 10, 0, 'Black holds history');
    await expect(1, 0, 0.18, 'Return from black');
    for (let i = 1; i <= 4; i++) {
      await expect(4, 0.0625, 0.18 * 4 ** (2 ** (-i / 4)), 'Subdivided bright transition');
    }
    first.exposureMode = 'Manual';
    await expect(0.25, 0, 0.25, 'Manual bypass');
    first.exposureMode = 'Automatic';
    await expect(1 / 1024, 0, 1 / 16, 'Maximum gain');
    playback.timelineRevision++;
    first.exposureEV = -2;
    await expect(64, 0, 0.25, 'Minimum gain');
    first.exposureEV = 0;
    canvas.width = 63;
    renderer.setViewportPixelSize(canvas.width, canvas.height);
    await expect(0.25, 0, 0.18, 'Resize reset');
    check(live.size === 2 && initial.every(b => !live.has(b)), 'Resize retained meter buffers');
    renderer.clearCanvas(canvas);
    check(!live.size, 'Detached canvas retained meter buffers');
    renderer.setCanvas(canvas);
    renderer.setViewportPixelSize(canvas.width, canvas.height);
    await expect(4, 0, 0.18, 'Reattach reset');
  } finally {
    device.createBuffer = create;
    renderer.clearCanvas(canvas);
  }
  check(!live.size, 'Meter resource leak');
}
