/* global document, performance, setTimeout */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, room, waitForMeshes } from './room-fixture.mjs';

export const box = { enabled: true, sizeX: 3.7084, sizeY: 2.8194, sizeZ: 4.8387, intensity: 1, fadeDistance: 0.15 };
export const origin = [0, 1.4097, 0.70935];

export function openRoom(calibration = false, placements = 1205) {
  return openProjectRoom(calibration ? 21 : 20, calibration ? 260 : 259, placements);
}

export async function openProjectRoom(projectId, sceneId, placements = 1205) {
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const { device } = gpu;
  device.pushErrorScope('validation');
  const start = performance.now();
  const study = await room(renderer, projectId, sceneId, placements);
  await waitForMeshes(study.nodes, start);
  const env = renderer.environment;
  while (env.assetId !== null && !env.binding) {
    check(performance.now() - start < 30000, 'Missing panorama');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  async function draw(image = false, timestamp = 0) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(timestamp);
    if (image) ctx.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
    if (image) return copy.toDataURL('image/webp', 0.97);
  }
  async function close() {
    renderer.clearProbe();
    renderer.environment = env;
    study.dispose();
    renderer.clearCanvas(canvas);
    await device.queue.onSubmittedWorkDone();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
  return { renderer, device, study, env, draw, close, copy };
}
