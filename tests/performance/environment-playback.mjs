/* global window */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { drawable, names } from './room-fixture.mjs';
import { box, openRoom, origin } from './environment-room.mjs';
import { recordLayers } from './shadow-updates.mjs';
import { counters } from './render-counters.mjs';
import { gpuSamples, playbackTimes, stats } from './frame-times.mjs';

window.environmentPlayback = async (group, frames, reverse) => {
  const automatic = group === 'automatic';
  const balance = automatic || group === 'balance';
  const tone = balance || group === 'tone';
  const exposure = tone || group === 'exposure';
  const linear = exposure || group === 'linear';
  const physical = linear || group === 'physical';
  const { renderer, device, study, env, draw, close } = await openRoom(physical);
  const modes = physical ? ['saved', 'physical', 'physicalProbe']
    : group === 'global' ? ['direct', 'hdr'] : ['saved', 'local'];
  const views = {}, images = {};
  const pair = values => {
    const { medianMs, p95Ms } = stats(values);
    return [medianMs, p95Ms];
  };
  try {
    const lamp = physical && study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K')
      .sceneObject.components.Light;
    const saved = lamp && lamp.toDescriptor();
    check(env.assetId === (physical ? 7 : 6) && !env.intensity && !renderer.probeBinding, 'Expected night');
    await draw();
    for (const i of reverse ? [2, 1, 0] : [0, 1, 2]) {
      study.select(names[i]);
      if (linear) study.scene.defaultCameraNode.sceneObject.components.Camera
        .applyModifications({ colorPipeline: 'Linear HDR', exposureEV: exposure && !tone ? -2 : 0,
          exposureMode: automatic ? 'Automatic' : 'Manual',
          whiteBalanceK: balance ? 3000 : 6500, toneMapping: tone ? 'Reinhard Shoulder' : 'None' }, true);
      for (const mode of reverse ? [...modes].reverse() : modes) {
        const key = mode + '-' + (i + 1);
        if (physical) lamp.applyModifications(mode === 'saved' ? saved : {
          ...saved, lightingMode: 'Physical', luminousFlux: 1800, useTemperature: true, temperatureK: 3000,
          color: [1, 1, 1, 1],
        }, true);
        renderer.environment = mode === 'direct' ? undefined : env;
        env.intensity = mode === 'hdr' ? 0.12 : 0;
        await draw();
        if (mode === 'local' || mode === 'physicalProbe') {
          await renderer.refreshProbe(origin, () => true, box);
          check(renderer.probeBinding, 'Missing probe');
        }
        const probe = renderer.probeBinding;
        await draw();
        let edit;
        if (exposure) {
          const camera = study.scene.defaultCameraRuntime;
          const layers = await recordLayers(renderer, async () => {
            camera.exposureMode = 'Manual';
            camera.colorPipeline = 'Legacy';
            images['legacy-' + key] = await draw(true);
            camera.colorPipeline = 'Linear HDR';
            camera.whiteBalanceK = 6500;
            camera.toneMapping = 'None';
            camera.exposureEV = 0;
            images['neutral-' + key] = await draw(true);
            camera.exposureEV = -2;
            if (tone) {
              images['exposure-' + key] = await draw(true);
              camera.exposureEV = 0;
              await draw();
              camera.toneMapping = 'Reinhard Shoulder';
              if (balance) {
                images['tone-' + key] = await draw(true);
                camera.whiteBalanceK = 3100;
                await draw();
                camera.whiteBalanceK = 3000;
              }
            }
            edit = await counters(device.queue, draw);
            if (automatic) {
              images['balance-' + key] = await draw(true);
              camera.exposureMode = 'Automatic';
              await draw();
            }
          });
          check(!layers.length && probe === renderer.probeBinding, 'Camera edit rebuilt lighting');
        }
        images[key] = await draw(true);
        const writes = await counters(device.queue, draw);
        const samples = await gpuSamples(renderer, () => draw(), 21);
        check(samples && samples.every(s => [...s.pointShadows, s.spotShadow].every(p => p?.rebuildMs === undefined)),
          'Missing GPU timestamps or static shadow rebuild');
        const passes = Object.fromEntries(samples[0].passes.map(({ name }) =>
          [name, pair(samples.map(s => s.passes.find(p => p.name === name)?.ms))]));
        renderer.playback.play();
        // Play resets live settings to the saved night values.
        if (mode === 'hdr') env.intensity = 0.12;
        let playback;
        try {
          if (linear) check(renderer.playback.outputCameraRuntime.colorPipeline === 'Linear HDR', 'Lost HDR at Play');
          playback = await playbackTimes(renderer, device, 30, frames);
          check(probe === renderer.probeBinding && images[key] === await draw(true), 'Playback changed ' + key);
        } finally {
          renderer.playback.stop();
        }
        views[key] = { writes, edit, gpu: pair(samples.map(s => s.frameMs)), passes, playback,
          resident: environmentCubes.usage.residentBytes };
        renderer.clearProbe();
        await device.queue.onSubmittedWorkDone();
      }
    }
    return { adapter: device.adapterInfo.architecture, cameras: study.cameras, images,
      batches: new Set(study.nodes.map(n => drawable(n).drawable)).size, views };
  } finally {
    await close();
  }
};
