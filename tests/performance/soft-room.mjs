/* global window */
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { softShader } from './soft-shadow.mjs';
import { gpuSamples, summarize } from './frame-times.mjs';
import { difference } from './room-pixels.mjs';

const patches = [
  { piano: [320, 260, 124, 300], stand: [108, 780, 228, 210], blinds: [1210, 20, 180, 320] },
  { stool: [675, 529, 85, 90], stand: [410, 632, 168, 115] },
  { blinds: [0, 40, 370, 250], table: [956, 847, 99, 58] },
];

function changes(a, b, rect) {
  const [x, y, w, h] = rect;
  let brighter = 0, darker = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = (j * 1400 + x) * 4; i < (j * 1400 + x + w) * 4; i += 4) {
      const delta = b[i] + b[i + 1] + b[i + 2] - a[i] - a[i + 1] - a[i + 2];
      if (delta >= 24) brighter++;
      if (delta <= -24) darker++;
    }
  }
  return { ...difference(a, b, rect), brighter, darker };
}

window.softRoom = async directional => {
  const { renderer, study, device, draw, close, copy, env } = await openRoom(true);
  const images = {}, views = {}, timings = [], motion = {};
  const modes = directional ? ['control', 'fixed', 'contact']
    : ['control', 'fixed', 'small', 'contact', 'point', 'spot'];
  const cameras = directional ? [0] : [0, 1, 2];
  const getLights = renderer.scene.getLights;
  const pixels = () => copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
  try {
    check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Expected night');
    if (directional) {
      // Stress the real cascade fitter without changing project data.
      renderer.scene.getLights = () => [{
        props: { lightType: 'directional', castShadows: true },
        directionToLight: [0.36, 0.48, 0.8, 0], renderColor: [1, 1, 1, 1],
      }];
    } else {
      const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K')
        .sceneObject.components.Light;
      lamp.applyModifications({ ...lamp.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
        useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
    }
    await draw();
    const pass = renderer.combinePass;
    const pipelines = pass.environment;
    const key = pipelines.coat ? 'coat' : 'plain';
    const variants = { control: pipelines[key] };
    for (const mode of modes.slice(1)) {
      const shader = device.createShaderModule({ code: softShader(mode) });
      variants[mode] = await device.createRenderPipelineAsync(pass.descriptor(false, false, key === 'coat',
        { shader, layout: pipelines.layout }));
    }
    try {
      for (const i of cameras) {
        study.select(names[i]);
        let reference;
        for (const mode of modes) {
          pipelines[key] = variants[mode];
          const label = mode + '-' + (i + 1);
          images[label] = await draw(true);
          const data = pixels();
          reference ??= data;
          if (i === 2) {
            let clipped = 0;
            for (let y = 40; y < 170; y++) for (let x = 1260; x < 1355; x++) {
              const k = (y * 1400 + x) * 4;
              if (Math.max(data[k], data[k + 1], data[k + 2]) === 255) clipped++;
            }
            views[label] = { clipped };
          }
          views[label] = { ...views[label], frame: difference(reference, data) };
          for (const [patch, rect] of Object.entries(patches[i])) views[label][patch] = changes(reference, data, rect);
        }
      }
      for (const reverse of [false, true]) {
        const order = reverse ? [...modes].reverse() : modes;
        for (const i of reverse ? [...cameras].reverse() : cameras) {
          study.select(names[i]);
          for (let j = 0; j < 30; j++) {
            pipelines[key] = variants[order[j % order.length]];
            await draw();
          }
          const samples = await gpuSamples(renderer, j => {
            pipelines[key] = variants[order[j % order.length]];
            return draw();
          }, 21 * order.length);
          check(samples.every(s => [...s.pointShadows, s.spotShadow].every(p => p?.rebuildMs === undefined)),
            'Unexpected local shadow redraw');
          const row = { name: names[i], reverse };
          for (const [j, mode] of order.entries()) {
            row[mode] = summarize(samples.filter((_, k) => k % order.length === j), true);
          }
          timings.push(row);
        }
      }
      study.select(names[0]);
      const controls = new Map();
      const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      const { translate: [x, y, z], rotate } = study.cameras[0];
      try {
        for (const mode of modes.slice(0, directional ? 3 : 4)) {
          pipelines[key] = variants[mode];
          const frames = motion[mode] = [];
          for (const cm of [-6, -4, -2, 0, 2, 4, 6, 0]) {
            check(pose.update([x + cm / 100, y, z], rotate), 'Lost camera preview');
            await draw(true);
            const a = pixels();
            await draw(true);
            if (mode === 'control') controls.set(cm, a);
            frames.push({ cm, repeat: difference(a, pixels(), patches[0].blinds).changed,
              vsControl: difference(controls.get(cm), a, patches[0].blinds) });
            const [bx, by, w, h] = patches[0].blinds;
            const crop = copy.ownerDocument.createElement('canvas');
            crop.width = w;
            crop.height = h;
            crop.getContext('2d').drawImage(copy, bx, by, w, h, 0, 0, w, h);
            const image = crop.toDataURL();
            const id = mode + '-blinds-' + cm;
            if (images[id]) check(images[id] === image, 'Blinds changed after return');
            images[id] = image;
          }
        }
      } finally {
        pose.release();
      }
    } finally {
      pipelines[key] = variants.control;
    }
    return { images, views, motion, timings, adapter: device.adapterInfo.architecture };
  } finally {
    renderer.scene.getLights = getLights;
    await close();
  }
};
