/* global window, crypto */
import { check } from '../inspector/input.mjs';
import { probeSettings } from '../../src/Scene/SceneProbeRuntime';
import { openProjectRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import { displayPixels } from './calibration-room.mjs';
import { regions, sampleRegions } from './calibration-metrics.mjs';

window.reviewCalibrated = async () => {
  const room = await openProjectRoom(22, 261);
  try {
    const { renderer, study, draw } = room;
    await draw();
    const probe = study.scene.probeRuntime;
    check(probe.node && probe.status === 'Needs capture' && !renderer.probeBinding, 'Expected a cold probe');
    const box = probeSettings(probe.node.sceneObject.components.ReflectionProbe);
    const center = Array.from(probe.node.renderNode.transform).slice(12, 15);
    const frames = [];
    for (const mode of ['direct', 'probe']) {
      if (mode === 'probe') {
        await probe.refresh();
        check(probe.status === 'Ready' && renderer.probeBinding, probe.error || probe.blocked || probe.status);
      }
      for (const [i, name] of names.entries()) {
        study.select(name);
        const { image, metadata } = await captureFrame(room);
        const png = new Uint8Array(await crypto.subtle.digest('SHA-256', await image.arrayBuffer())).toHex();
        const patches = sampleRegions(await displayPixels(image, false), await scenePixels(room), regions[i].patches);
        frames.push({ mode, i, png, metadata, patches, webp: await draw(true) });
      }
    }
    return { box, center, frames };
  } finally {
    await room.close();
  }
};
