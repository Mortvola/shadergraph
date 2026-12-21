/* global window */
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { candidate, modes } from './finite-emitter.mjs';
import { gpuSamples, summarize } from './frame-times.mjs';
import { difference, regions } from './room-pixels.mjs';

window.emitterRoom = async () => {
  const { renderer, study, device, draw, close, copy, env } = await openRoom(true);
  const images = {}, views = {}, timings = [];
  const pixels = () => copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
  try {
    check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Expected night');
    const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K')
      .sceneObject.components.Light;
    lamp.applyModifications({ ...lamp.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
      useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
    await draw();
    const pass = renderer.combinePass;
    const pipelines = pass.environment;
    const key = pipelines.coat ? 'coat' : 'plain';
    const variants = { point: pipelines[key] };
    for (const mode of [...modes.slice(1), 'vertical']) {
      const shader = device.createShaderModule({ code: mode === 'vertical'
        ? candidate('disk32', true) : candidate(mode) });
      variants[mode] = await device.createRenderPipelineAsync(pass.descriptor(false, false, key === 'coat',
        { shader, layout: pipelines.layout }));
    }
    try {
      for (const [i, name] of names.entries()) {
        study.select(name);
        let reference, disk;
        const patches = { ...regions[i] };
        if (!i) Object.assign(patches, { score: [605, 315, 165, 72], pianoShadow: [380, 408, 45, 95],
          standFeet: [149, 775, 168, 166] });
        for (const [mode, pipeline] of Object.entries(variants)) {
          pipelines[key] = pipeline;
          const label = mode + '-' + (i + 1);
          images[label] = await draw(true);
          const data = pixels();
          reference ??= data;
          views[label] = { frame: difference(reference, data) };
          for (const [patch, rect] of Object.entries(patches)) views[label][patch] = difference(reference, data, rect);
          if (mode === 'disk8') disk = data;
          if (mode === 'disk32') views[label].vsEight = difference(disk, data);
        }
      }
      // Interleave candidates so temperature and GPU clock changes affect all four.
      for (const reverse of [false, true]) {
        const order = reverse ? [...modes].reverse() : modes;
        for (const name of reverse ? [...names].reverse() : names) {
          study.select(name);
          for (let i = 0; i < 32; i++) {
            pipelines[key] = variants[order[i % order.length]];
            await draw();
          }
          const samples = await gpuSamples(renderer, i => {
            pipelines[key] = variants[order[i % order.length]];
            return draw();
          }, 21 * order.length);
          check(samples.every(s => [...s.pointShadows, s.spotShadow].every(p => p?.rebuildMs === undefined)),
            'Unexpected shadow redraw');
          const row = { name, reverse };
          for (const [i, mode] of order.entries()) {
            row[mode] = summarize(samples.filter((_, j) => j % order.length === i), true);
          }
          timings.push(row);
        }
      }
    } finally {
      pipelines[key] = variants.point;
    }
    return { images, views, timings, adapter: device.adapterInfo.architecture };
  } finally {
    await close();
  }
};
