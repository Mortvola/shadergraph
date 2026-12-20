/* global document, window, performance, Response, setTimeout */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { lightingReference } from '../rendering/lighting-reference.mjs';
import { names, room, createViewport, waitForMeshes } from './room-fixture.mjs';

const sources = ['Entrance fixture 3000 K', 'Adjoining room above partition', 'Adjoining room through passage'];
// World geometry and texture bindings are unchanged. Replace the payloads of
// the piano/window walls, hall plaster and both carpets only in the clean run.
const textures = [658, 659, 711, 657, 712];
const regions = {
  1: { wall: [210, 215, 90, 100], pianoShadow: [380, 408, 45, 95], score: [605, 315, 165, 72],
    standFeet: [149, 775, 168, 166] },
  2: { carpet: [300, 851, 144, 120], tableFoot: [473, 822, 105, 136] },
  3: { mirrorWall: [1260, 40, 95, 130], underTable: [956, 847, 99, 58] },
};

// Approximate 3000 K Planckian xy (Kang 2002), XYZ at Y=1, linear sRGB.
// This is a fixed test illuminant, independent of the saved artistic RGB.
function warmWhite() {
  const x = 0.43658, y = 0.40417;
  const X = x / y, Z = (1 - x - y) / y;
  const rgb = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z,
    0.0557 * X - 0.204 + 1.057 * Z];
  const Y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return rgb.map(value => value / Y);
}

function measure(pixels, [x, y, w, h], mask) {
  let sum = 0, sum2 = 0, clipped = 0, count = 0;
  for (let j = y; j < y + h; j++) for (let i = (1400 * j + x) * 4; i < (1400 * j + x + w) * 4; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (mask && !mask[i / 4]) continue;
    const value = (r + g + b) / 3;
    sum += value;
    sum2 += value * value;
    clipped += Number(Math.max(r, g, b) === 255);
    count++;
  }
  check(count > 0, 'Empty measurement');
  const mean = sum / count;
  return { count, mean: +mean.toFixed(2), deviation: +Math.sqrt(Math.max(0, sum2 / count - mean ** 2)).toFixed(2),
    clipped };
}

window.lightingCalibration = async clean => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  const start = performance.now();
  const fetch = window.fetch;
  const replaced = new Set();
  if (clean) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const ctx = tile.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 16, 16);
    const gray = await new Promise(resolve => tile.toBlob(resolve));
    window.fetch = (url, options) => {
      const id = Number(/^\/api\/textures\/(\d+)\/file$/.exec(url)?.[1]);
      if (!textures.includes(id)) return fetch(url, options);
      replaced.add(id);
      return Promise.resolve(new Response(gray, { headers: { 'Content-Type': 'image/png' } }));
    };
  }
  const study = await room(renderer, 21, 260, 1205);
  const images = window.calibrationImages = {};
  const measures = {}, settings = {};
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const draw = async key => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    if (key) images[key] = copy.toDataURL('image/webp', 0.97);
    return ctx.getImageData(0, 0, 1400, 1050).data;
  };
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing assigned HDR');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    check(renderer.environment.intensity === 0 && !renderer.probeBinding, 'Expected nighttime control');
    check(replaced.size === (clean ? textures.length : 0), 'Unexpected textures ' + [...replaced]);
    const lights = study.scene.root.children.filter(n => n.lightRuntime && n.active);
    const nodes = sources.map(name => lights.find(n => n.sceneObject.name.get() === name));
    check(lights.length === 3 && nodes.every(Boolean), 'Unexpected active sources');
    const fixture = nodes[0].lightRuntime;
    const saved = { color: [...fixture.color], constant: fixture.constant, linear: fixture.linear,
      quadratic: fixture.quadratic };
    const bowl = study.nodes.find(n => n.sceneObject.name.get() === 'Frosted bowl').renderNode;
    let bowlMask;
    async function views(label, mask, transmission, reference = 100) {
      nodes.forEach((node, i) => { node.renderNode.enabled = !!(mask & (1 << i)); });
      if (transmission) {
        const flux = 3000 * transmission;
        const cd = flux / (4 * Math.PI);
        fixture.color = warmWhite().map(channel => channel * cd / reference);
        fixture.constant = fixture.linear = 0;
        fixture.quadratic = 1;
        settings[label] = { flux, cd, reference, transmission };
      } else Object.assign(fixture, saved);
      settings[label] = { ...settings[label], sources: sources.filter((_, i) => mask & (1 << i)) };
      for (const [i, name] of names.entries()) {
        study.select(name);
        const key = label + '-' + (i + 1);
        const pixels = await draw(key);
        measures[key] = Object.fromEntries(Object.entries(regions[i + 1]).map(([k, rect]) =>
          [k, measure(pixels, rect)]));
      }
      const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      const { translate, rotate } = study.cameras[2];
      try {
        check(pose.update(translate, [rotate[0] - 0.2, rotate[1], rotate[2]]), 'Lost bowl view');
        const key = label + '-4';
        const pixels = await draw(key);
        // Build the mask once. A saturated bowl and ceiling can become
        // identical in a brighter trial, hiding the most important pixels.
        if (!bowlMask) {
          bowl.enabled = false;
          const hidden = await draw();
          bowlMask = new Uint8Array(1400 * 300);
          for (let i = 0; i < bowlMask.length; i++) {
            const j = 4 * i;
            bowlMask[i] = Number(pixels[j] !== hidden[j] || pixels[j + 1] !== hidden[j + 1] ||
              pixels[j + 2] !== hidden[j + 2]);
          }
        }
        measures[key] = { bowl: measure(pixels, [0, 0, 1400, 300], bowlMask) };
      } finally {
        bowl.enabled = true;
        pose.release();
      }
    }
    await views('saved', 7);
    await views('fixture', 1);
    await views('upper', 3);
    await views('passage', 5);
    await views('ambient', 0);
    for (const { lightRuntime: light } of nodes) light.pointCastShadows = light.spotCastShadows = false;
    await views('unshadowed', 7);
    for (const { lightRuntime: light } of nodes) {
      if (light.lightType === 'point') light.pointCastShadows = true;
      else light.spotCastShadows = true;
    }
    const card = await lightingReference(device);
    for (const percent of [40, 60, 80]) await views('flux' + percent, 1, percent / 100);
    await views('halfScale', 1, 0.6, 50);
    await views('doubleScale', 1, 0.6, 200);
    await views('fluxUpper', 3, 0.6);
    await views('fluxPassage', 5, 0.6);
    await views('combined', 7, 0.6);
    await views('restored', 7);
    for (let i = 1; i <= 4; i++) {
      check(images['restored-' + i] === images['saved-' + i], 'Failed to restore view ' + i);
      delete images['restored-' + i];
      delete measures['restored-' + i];
    }
    delete settings.restored;
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { keys: Object.keys(images), measures, settings, card, regions, white: warmWhite(),
      replaced: [...replaced].sort(), cameras: study.cameras, adapter: device.adapterInfo.architecture };
  } finally {
    window.fetch = fetch;
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
