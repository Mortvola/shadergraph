/* global document, window, performance */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { gpuTimes, playbackTimes } from './frame-times.mjs';
import { names } from './room-fixture.mjs';
import { showBackground } from './background-mode.mjs';

// Interior planes in the study copy: X ±2.085, Y 0..2.444, Z -1.71..3.69.
export const center = [0, 1.222, 0.99];
export const fitted = { enabled: true, sizeX: 4.17, sizeY: 2.444, sizeZ: 5.4, intensity: 1, fadeDistance: 0.15 };
const oversized = { ...fitted, sizeX: 5.2, sizeY: 3, sizeZ: 6.4, fadeDistance: 0.3 };

export async function review(fixture, renderer, canvas, device, options) {
  const { frames, reverse, samples } = options;
  const images = {};
  const views = {};
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const draw = async key => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (key) ctx.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
    if (key) images[key] = copy.toDataURL('image/webp', 0.97);
  };
  const refresh = async () => {
    window.probeTimes = { faces: [] };
    await renderer.refreshProbe(center, () => true, fitted);
  };
  const indices = reverse ? [2, 1, 0] : [0, 1, 2];
  if (!reverse && frames === 180) {
    window.probeTimes = { faces: [] };
    await renderer.refreshProbe([0, 1.25, 0], () => true, oversized);
    for (const i of indices) {
      fixture.select(names[i]);
      await draw('oversized-' + (i + 1));
    }
    await refresh();
  } else renderer.updateProbeSettings(fitted);
  const measure = async (index, label) => {
    fixture.select(names[index]);
    const camera = fixture.scene.defaultCameraNode.renderNode;
    const [x, y, z] = fixture.cameras[index].translate;
    const binding = renderer.probeBinding;
    for (const mode of reverse ? ['local', 'global'] : ['global', 'local']) {
      renderer.updateProbeSettings({ ...fitted, enabled: mode === 'local' });
      const key = mode + '-' + label;
      const start = performance.now();
      await draw();
      const firstMs = performance.now() - start;
      await draw(key);
      const timing = await gpuTimes(renderer, draw, samples, true);
      check(timing, 'GPU timestamps required');
      renderer.playback.play();
      try {
        const playback = await playbackTimes(renderer, device, 30, frames);
        views[key] = { firstMs, timing, playback };
      } finally {
        renderer.playback.stop();
      }
      if (!reverse && frames === 180) {
        for (const dx of [-0.18, 0.18]) {
          camera.setPosition(x + dx, y, z);
          await draw(key + (dx < 0 ? '-left' : '-right'));
        }
        camera.setPosition(x, y, z);
      }
      check(renderer.probeBinding === binding, 'Camera change or playback replaced the cube');
    }
  };
  for (const i of indices) await measure(i, i + 1);
  // Remove the shell and hall in this in-memory copy, keeping the furniture,
  // lights and camera. Recapture so open rays actually see the distant map.
  const shell = fixture.scene.root.children.filter(n =>
    ['Architecture', 'Entrance hall'].includes(n.sceneObject.name.get()));
  check(shell.length === 2, 'Unexpected room hierarchy');
  for (const node of shell) {
    node.enabledProperty.replace(false);
    node.resetRuntime();
  }
  check(shell.every(node => !node.active), 'Shell still visible');
  showBackground(fixture.scene, true);
  await refresh();
  await measure(0, 'open');
  check(shell.every(node => !node.active), 'Playback restored the shell');
  renderer.clearProbe();
  await device.queue.onSubmittedWorkDone();
  const released = environmentCubes.usage.residentBytes;
  return { center, fitted, oversized, views, images, released };
}
