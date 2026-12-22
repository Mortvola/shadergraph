/* global window, performance */
import { check } from '../inspector/input.mjs';
import { measureTable } from './table-baseline.mjs';
import { box, origin } from './environment-room.mjs';
import { prepare } from './receiver-pass.mjs';
import { counters } from './render-counters.mjs';
import { gpuSamples, summarize, playbackTimes } from './frame-times.mjs';

export async function time(room, table, moving) {
  const { renderer, device, draw } = room;
  const [x, y, z] = table.position;
  const rotation = [...table.rotation];
  renderer.playback.play();
  const pose = table.beginPosePreview();
  try {
    function edit(i) {
      const dx = moving ? 0.075 * (1 - Math.cos(i * Math.PI / 30)) : 0;
      check(pose.update([x + dx, y, z], rotation), 'Lost pose');
    }
    edit(30);
    await draw();
    await draw();
    const samples = await gpuSamples(renderer, i => { edit(i); return draw(); }, 21);
    const playback = await playbackTimes(renderer, device, 30, 180, edit);
    const writes = await counters(device.queue, () => { edit(0); return draw(); });
    return { timing: summarize(samples, true), playback, writes };
  } finally {
    pose.release();
    renderer.playback.stop();
  }
}

async function review(room, table, reverse, smoke) {
  const { renderer, study, draw, device, copy } = room;
  // Persist the manual control across playback resets in this isolated scene.
  study.scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({
    colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0,
    whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
  }, true);
  const fixed = study.nodes.filter(node => node !== table && !node.isAncestor(table));
  for (const node of fixed) node.sceneObject.updateComponent('Transform', { static: true }, false);
  await draw();
  await renderer.refreshProbe(origin, () => true, box);
  check(renderer.probeBinding && renderer.environment.binding, 'Expected full lighting layout');
  await draw(true);
  const pixels = () => copy.getContext('2d').getImageData(0, 0, copy.width, copy.height).data;
  const reference = pixels();
  const changed = (a, b) => {
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2]) count++;
    }
    return count;
  };
  const control = await counters(device.queue, draw);
  const modes = ['disabled', 'probes', 'selective', 'hybrid'];
  const results = {};
  const images = {};
  for (const mode of reverse ? modes.reverse() : modes) {
    const start = performance.now();
    const enabled = mode !== 'disabled';
    const candidate = enabled && await prepare(room, mode !== 'probes', mode === 'selective');
    const target = candidate && candidate.attach();
    try {
      const setupMs = +(performance.now() - start).toFixed(2);
      await draw(true);
      const image = pixels();
      const delta = changed(reference, image);
      check(enabled ? delta > 0 : !delta, 'Unexpected pixels for ' + mode);
      if (enabled) {
        images[mode] = image;
      }
      const counts = await counters(device.queue, draw);
      const motion = [];
      if (!smoke) for (const moving of [false, true]) motion.push(await time(room, table.transformRuntime, moving));
      await draw(true);
      check(!changed(image, pixels()), 'Playback changed ' + mode);
      results[mode] = { setupMs, delta, counts, motion,
        ...(enabled && candidate.stats), target: target ? target.bytes : 0 };
    } finally {
      if (candidate) {
        target.detach();
        target.destroy();
        candidate.destroy();
      }
    }
    await draw(true);
    check(!changed(reference, pixels()), 'Failed to restore ' + mode);
  }
  const difference = changed(images.hybrid, images.probes);
  const selectiveDifference = changed(images.selective, images.probes);
  check(selectiveDifference > 0 && difference > 0, 'No difference between receivers');
  const restored = await counters(device.queue, draw);
  const lifecycle = await resizeAndReplace(room);
  return { control, restored, difference, selectiveDifference, results, lifecycle };
}

async function resizeAndReplace(room) {
  const { renderer, draw } = room;
  const { canvas } = renderer.context;
  const current = await prepare(room, true);
  const first = current.attach();
  await draw();
  first.detach();
  canvas.width = 1600;
  canvas.height = 1200;
  renderer.setViewportPixelSize(1600, 1200, 4/3);
  await draw();
  const second = current.attach();
  await draw();
  first.destroy();
  second.detach();
  const next = await prepare(room, true);
  const replacement = next.attach();
  await draw();
  replacement.detach();
  replacement.destroy();
  second.destroy();
  current.destroy();
  next.destroy();
  return { resize: current.stats.bytes + first.bytes + second.bytes,
    replacement: current.stats.bytes + next.stats.bytes + second.bytes + replacement.bytes,
    sharedTarget: current.stats.bytes + next.stats.bytes + second.bytes };
}

window.receiverStudy = async (reverse, smoke) => {
  const { views, ...report } = await measureTable(1205, (room, table) => review(room, table, reverse, smoke));
  return { ...report, views: views.map(({ image }) => ({ image })) };
};
