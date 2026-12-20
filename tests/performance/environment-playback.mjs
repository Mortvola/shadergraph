/* global window */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { drawable, names } from './room-fixture.mjs';
import { box, openRoom, origin } from './environment-room.mjs';
import { counters } from './render-counters.mjs';
import { gpuSamples, playbackTimes, stats } from './frame-times.mjs';

window.environmentPlayback = async (group, frames, reverse) => {
  const { renderer, device, study, env, draw, close } = await openRoom();
  const modes = group === 'global' ? ['direct', 'hdr'] : ['saved', 'local'];
  const views = {}, images = {};
  const pair = values => {
    const { medianMs, p95Ms } = stats(values);
    return [medianMs, p95Ms];
  };
  try {
    check(env.assetId === 6 && !env.intensity && !renderer.probeBinding, 'Expected night');
    await draw();
    for (const i of reverse ? [2, 1, 0] : [0, 1, 2]) {
      study.select(names[i]);
      for (const mode of reverse ? [...modes].reverse() : modes) {
        const key = mode + '-' + (i + 1);
        renderer.environment = mode === 'direct' ? undefined : env;
        env.intensity = mode === 'hdr' ? 0.12 : 0;
        await draw();
        if (mode === 'local') {
          await renderer.refreshProbe(origin, () => true, box);
          check(renderer.probeBinding, 'Missing probe');
        }
        const probe = renderer.probeBinding;
        await draw();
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
          playback = await playbackTimes(renderer, device, 30, frames);
          check(probe === renderer.probeBinding && images[key] === await draw(true), 'Playback changed ' + key);
        } finally {
          renderer.playback.stop();
        }
        views[key] = { writes, gpu: pair(samples.map(s => s.frameMs)), passes, playback,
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
