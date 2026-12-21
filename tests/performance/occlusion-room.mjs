/* global window */
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { cleanSurfaces } from './clean-surfaces.mjs';
import { names } from './room-fixture.mjs';
import { candidate } from './occlusion-shader.mjs';
import { gpuSamples, summarize } from './frame-times.mjs';
import { difference } from './room-pixels.mjs';

const patches = [
  { piano: [320, 260, 124, 300], stand: [108, 780, 228, 210], blinds: [1210, 20, 180, 320],
    wall: [210, 215, 90, 100] },
  { stool: [675, 529, 85, 90], stand: [410, 632, 168, 115], foot: [473, 822, 105, 136] },
  { blinds: [0, 40, 370, 250], table: [956, 847, 99, 58], mirrorWall: [1260, 40, 95, 130] },
];
const modes = ['control', 'ssao', 'gtao', 'dense', 'contact'];

function measure(a, b, rect) {
  const [x, y, w, h] = rect;
  let sum = 0, lost = 0, black = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = (j * 1400 + x) * 4; i < (j * 1400 + x + w) * 4; i += 4) {
      const base = a[i] + a[i + 1] + a[i + 2];
      const value = b[i] + b[i + 1] + b[i + 2];
      sum += value;
      lost += base - value;
      if (base > 0 && !value) black++;
    }
  }
  return { ...difference(a, b, rect), rgb: +(sum / (w*h*3)).toFixed(3), drop: +(lost / (w*h*3)).toFixed(3), black };
}

window.occlusionRoom = async trial => {
  const { replaced, expected, restore } = await cleanSurfaces(trial !== 'original');
  const { renderer, study, device, draw, close, copy, env } = await openRoom(true);
  const images = {}, views = {}, timings = [], motion = [];
  const pixels = () => copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
  try {
    check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Expected night');
    check(replaced.size === expected, 'Unexpected surfaces ' + [...replaced]);
    const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K')
      .sceneObject.components.Light;
    lamp.applyModifications({ ...lamp.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
      useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
    await draw();
    const pass = renderer.combinePass;
    const pipelines = pass.environment;
    const key = pipelines.coat ? 'coat' : 'plain';
    const variants = { control: pipelines[key] };
    for (const mode of modes.slice(1)) {
      const shader = device.createShaderModule({ code: candidate(mode) });
      variants[mode] = await device.createRenderPipelineAsync(pass.descriptor(false, false, key === 'coat',
        { shader, layout: pipelines.layout }));
    }
    try {
      if (trial === 'forward' || trial === 'reverse') {
        const reverse = trial === 'reverse';
        const order = reverse ? [...modes].reverse() : modes;
        // Match the illumination across every timed candidate, including contact.
        env.intensity = 0.12;
        for (const i of reverse ? [2, 1, 0] : [0, 1, 2]) {
          study.select(names[i]);
          const frame = j => {
            pipelines[key] = variants[order[j % order.length]];
            return draw();
          };
          for (let j = 0; j < 30; j++) await frame(j);
          const samples = await gpuSamples(renderer, frame, 21 * order.length);
          check(samples.every(s => [...s.pointShadows, s.spotShadow].every(p => p?.rebuildMs === undefined)),
            'Unexpected local shadow redraw');
          const row = { name: names[i], reverse };
          for (const [j, mode] of order.entries()) {
            row[mode] = summarize(samples.filter((_, k) => k % order.length === j), true);
            pipelines[key] = variants[mode];
            images['hdr-' + mode + '-' + (i + 1)] = await draw(true);
          }
          timings.push(row);
        }
      } else {
        for (const i of [0, 1, 2]) {
          study.select(names[i]);
          for (const rig of ['night', 'hdr']) {
            env.intensity = rig === 'night' ? 0 : 0.12;
            let reference;
            for (const mode of modes) {
              pipelines[key] = variants[mode];
              const label = rig + '-' + mode + '-' + (i + 1);
              images[label] = await draw(true);
              const data = pixels();
              reference ??= data;
              views[label] = { frame: difference(reference, data) };
              for (const [patch, rect] of Object.entries(patches[i])) {
                views[label][patch] = measure(reference, data, rect);
              }
            }
          }
        }
        if (trial === 'clean') {
          study.select(names[0]);
          const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
          const { translate: [x, y, z], rotate } = study.cameras[0];
          try {
            for (const mm of [-6, -4, -2, 0, 2, 4, 6, 0]) {
              check(pose.update([x + mm / 1000, y, z], rotate), 'Lost camera');
              let reference;
              const row = { mm };
              for (const mode of modes) {
                pipelines[key] = variants[mode];
                await draw(true);
                const data = pixels();
                reference ??= data;
                const { stand, blinds } = patches[0];
                row[mode] = { stand: measure(reference, data, stand), blinds: measure(reference, data, blinds) };
                await draw(true);
                check(!difference(data, pixels()).changed, 'Unstable static frame');
                const crop = copy.ownerDocument.createElement('canvas');
                const [left, top, w, h] = stand;
                crop.width = w;
                crop.height = h;
                crop.getContext('2d').drawImage(copy, left, top, w, h, 0, 0, w, h);
                const id = mode + '-motion-' + mm;
                const image = crop.toDataURL();
                if (images[id]) check(images[id] === image, 'Contact changed on return');
                images[id] = image;
              }
              motion.push(row);
            }
          } finally {
            pose.release();
          }
        }
      }
    } finally {
      pipelines[key] = variants.control;
      env.intensity = 0;
    }
    return { images, views, motion, timings, textures: [...replaced].sort(), adapter: device.adapterInfo.architecture };
  } finally {
    restore();
    await close();
  }
};
