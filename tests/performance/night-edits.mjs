/* global window, document, performance */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, names, room, waitForMeshes } from './room-fixture.mjs';
import { gpuTimes, playbackTimes } from './frame-times.mjs';

window.nightEdits = async () => {
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const start = performance.now();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const study = await room(renderer, 19, 258, 1205);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  const images = {};
  async function draw(label) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (label) {
      ctx.drawImage(canvas, 0, 0);
      images[label] = copy.toDataURL('image/webp', 0.97);
    }
    await device.queue.onSubmittedWorkDone();
  }
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing panorama');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    study.select(names[2]);
    await draw('original');
    const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table').transformRuntime;
    const [x, y, z] = table.position;
    const rotate = [...table.rotation];
    const results = {};
    for (const mode of ['stationary', 'moving']) {
      renderer.playback.play();
      const pose = table.beginPosePreview();
      try {
        // 15 cm excursion per 60 frames. Each moving sample invalidates the caster cache.
        const edit = i => {
          const dx = mode === 'moving' ? 0.075 * (1 - Math.cos(i * Math.PI / 30)) : 0;
          check(pose.update([x + dx, y, z], rotate), 'Lost table preview');
        };
        edit(30);
        await draw(mode);
        let i = 0;
        const timing = await gpuTimes(renderer, () => { edit(i++); return draw(); }, 21, true);
        check(timing, 'GPU timestamps required');
        results[mode] = { timing, playback: await playbackTimes(renderer, device, 30, 180, edit) };
      } finally {
        pose.release();
        renderer.playback.stop();
      }
    }
    await draw('restored');
    check(images.original === images.restored && images.moving !== images.original, 'Table restoration failed');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { images, results };
  } finally {
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
