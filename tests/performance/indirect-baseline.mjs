/* global window */
import { check } from '../inspector/input.mjs';
import { scenePixels } from './camera-review.mjs';
import { measure, patches } from './lighting-review.mjs';
import { names } from './room-fixture.mjs';
import { measureTable } from './table-baseline.mjs';
import { measureMotion } from './table-review.mjs';

export function meanChannels(data, [x, y, w, h]) {
  const sum = [0, 0, 0];
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      for (let c = 0; c < 3; c++) sum[c] += data[(1400 * j + i) * 4 + c];
    }
  }
  return sum.map(v => +(v / (w * h)).toFixed(5));
}

async function review(room, node) {
  const { study, env, renderer, draw, copy } = room;
  check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Expected night environment');
  check(copy.width === 1400 && copy.height === 1050, 'Unexpected patch coordinates');
  const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
  const light = lamp.lightRuntime;
  check(light.luminousFlux === 1800, 'Expected calibrated fixture');
  const samples = [];
  for (const [i, name] of names.entries()) {
    study.select(name);
    Object.assign(study.scene.defaultCameraRuntime, { colorPipeline: 'Linear HDR', exposureMode: 'Manual',
      exposureEV: 0, whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder' });
    const rects = patches[i];
    async function sample() {
      const linear = await scenePixels(room);
      const display = copy.getContext('2d').getImageData(0, 0, copy.width, copy.height).data;
      return Object.fromEntries(Object.entries(rects).map(([label, rect]) => [label, {
        linear: meanChannels(linear, rect), display: measure(display, rect).rgb,
      }]));
    }
    const original = await draw(true);
    const on = await sample();
    try {
      light.luminousFlux = 0;
      await draw(true);
      samples.push({ name, rects, on, off: await sample() });
    } finally {
      light.luminousFlux = 1800;
    }
    check(original === await draw(true), 'Fixture restore changed ' + name);
  }
  return { samples, ...await measureMotion(room, node, true) };
}

window.indirectBaseline = async () => {
  const { samples, controls, motion, views, room } = await measureTable(1205, review);
  return { room, controls, motion, views: views.map(({ name, image }, i) => {
    check(name === samples[i].name, 'Unexpected camera order');
    return { ...samples[i], image };
  }) };
};
