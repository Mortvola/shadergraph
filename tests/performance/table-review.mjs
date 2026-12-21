/* global window */
import { check } from '../inspector/input.mjs';
import { editTable } from './table-editing.mjs';
import { measureTable, bounds } from './table-baseline.mjs';
import { gpuSamples, summarize, playbackTimes } from './frame-times.mjs';
import { counters } from './render-counters.mjs';
import { recordLayers, verifyShadows } from './shadow-updates.mjs';
import { names } from './room-fixture.mjs';

export async function measureMotion(room, node, includeSubmissions = false) {
  const { study, renderer, device, draw, copy } = room;
  const table = node.transformRuntime;
  const [x, y, z] = table.position;
  const rotation = [...table.rotation];
  const motion = [];
  for (const name of names) {
    study.select(name);
    study.scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({
      colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0,
      whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
    }, true);
  }
  const original = await draw(true);
  const controls = await verifyShadows(renderer, study, table, draw, copy);
  study.select(names[2]);
  for (const moving of [false, true]) {
    renderer.playback.play();
    const pose = table.beginPosePreview();
    try {
      const edit = i => {
        const dx = moving ? 0.075 * (1 - Math.cos(i * Math.PI / 30)) : 0;
        check(pose.update([x + dx, y, z], rotation), 'Lost table pose');
      };
      edit(30);
      await draw();
      const samples = await gpuSamples(renderer, i => { edit(i); return draw(); }, 21);
      check(samples, 'GPU timestamps required');
      const playback = await playbackTimes(renderer, device, 30, 180, edit);
      let layers;
      const writes = await counters(device.queue, async () => {
        edit(0);
        layers = await recordLayers(renderer, draw);
      });
      motion.push({ timing: summarize(samples, true), playback, writes, layers: layers.length,
        ...(includeSubmissions && { submissions: layers }) });
    } finally {
      pose.release();
      renderer.playback.stop();
    }
  }
  check(original === await draw(true), 'Playback failed to restore table');
  return { controls: controls.length, motion };
}

async function review(room, node, top) {
  return { ...await measureMotion(room, node), editing: await editTable(room, node, top, bounds) };
}

window.tableReview = (candidate, timed) => measureTable(candidate ? 1191 : 1205, timed ? review : undefined, true);
