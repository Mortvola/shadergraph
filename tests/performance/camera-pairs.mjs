/* global window */
import { check } from '../inspector/input.mjs';
import { box, openRoom, origin } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { gpuSamples, playbackTimes, stats } from './frame-times.mjs';

// Alternate the two modes so device load or run order cannot systematically
// favor the first mode. Measure continuous playback separately from cuts.
window.compareCameras = async (keys, repeatPlayback) => {
  const { renderer, study, device, draw, close } = await openRoom(true);
  const results = [];
  try {
    await draw();
    const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K')
      .sceneObject.components.Light;
    const original = lamp.toDescriptor();
    const settings = {
      colorPipeline: 'Linear HDR', exposureEV: 0, toneMapping: 'Reinhard Shoulder', whiteBalanceK: 3000,
    };
    for (const reverse of [false, true]) {
      const order = reverse ? ['Automatic', 'Manual'] : ['Manual', 'Automatic'];
      for (const key of reverse ? [...keys].reverse() : keys) {
        const [light, index] = key.split('-');
        study.select(names[Number(index) - 1]);
        lamp.applyModifications(light === 'saved' ? original : { ...original, lightingMode: 'Physical',
          luminousFlux: 1800, useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
        const props = study.scene.defaultCameraNode.sceneObject.components.Camera;
        props.applyModifications({ ...settings, exposureMode: order[0] }, true);
        const camera = study.scene.defaultCameraRuntime;
        camera.exposureMode = order[0];
        await draw();
        if (light === 'physicalProbe') {
          await renderer.refreshProbe(origin, () => true, box);
          check(renderer.probeBinding, 'Missing probe');
        }
        const image = await draw(true);
        camera.exposureMode = order[1];
        check(await draw(true) !== image, 'No exposure change');
        const samples = await gpuSamples(renderer, i => {
          camera.exposureMode = order[i % 2];
          return draw();
        }, 42);
        const pair = { key, reverse };
        for (const [j, exposureMode] of order.entries()) {
          const selected = samples.filter((_, i) => i % 2 === j);
          const mode = pair[exposureMode] = {
            frame: stats(selected.map(s => s.frameMs)),
            composite: stats(selected.map(s => s.passes.find(p => p.name === 'Final composite').ms)),
          };
          if (!repeatPlayback.includes(key)) continue;
          props.applyModifications({ ...settings, exposureMode }, true);
          renderer.playback.play();
          try {
            check(renderer.playback.outputCameraRuntime.exposureMode === exposureMode, 'Lost camera mode');
            mode.playback = await playbackTimes(renderer, device, 30, 180);
          } finally {
            renderer.playback.stop();
          }
        }
        results.push(pair);
        renderer.clearProbe();
      }
    }
    return results;
  } finally {
    await close();
  }
};
