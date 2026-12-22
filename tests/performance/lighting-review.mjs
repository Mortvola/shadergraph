/* global window, performance */
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { brdfBytes, environmentLimits } from '../../src/Environment/EnvironmentMemory';
import { probeResidentBytes } from '../../src/Renderer/ProbeCapture';
import { check } from '../inspector/input.mjs';
import { cleanSurfaces } from './clean-surfaces.mjs';
import { box, openRoom, origin } from './environment-room.mjs';
import { captureRoomMotion, drawable, names } from './room-fixture.mjs';
import { difference } from './room-pixels.mjs';
import { recordLayers } from './shadow-updates.mjs';
import { counters } from './render-counters.mjs';

export const patches = [
  { piano: [320, 260, 124, 300], stand: [108, 780, 228, 210], score: [605, 315, 165, 72] },
  { stool: [675, 529, 85, 90], foot: [473, 822, 105, 136] },
  { blinds: [0, 40, 370, 250], table: [956, 847, 99, 58], mirrorWall: [1260, 40, 95, 130] },
];
const memory = () => environmentCubes.usage;
const round = value => +value.toFixed(3);

export function measure(data, [x, y, w, h]) {
  let sum = 0, square = 0, clipped = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = 4 * (1400*j + x); i < 4 * (1400*j + x + w); i += 4) {
      const mean = (data[i] + data[i+1] + data[i+2]) / 3;
      sum += mean;
      square += mean * mean;
      if (Math.max(data[i], data[i+1], data[i+2]) === 255) clipped++;
    }
  }
  const rgb = sum / (w*h);
  return { rgb: round(rgb), deviation: round(Math.sqrt(Math.max(0, square / (w*h) - rgb*rgb))), clipped, pixels: w*h };
}

export async function retired(bytes) {
  const start = performance.now();
  while (memory().allocatedBytes !== bytes) {
    check(performance.now() - start < 5000, 'Retained allocations ' + JSON.stringify(memory()));
    await new Promise(resolve => window.setTimeout(resolve, 10));
  }
  return memory();
}

// Compare identical geometry with and without only the table subtree's
// shadow submissions. A moving silhouette alone cannot pass this check.
export async function tableStudy({ study, draw }, capture, pixels, prefix) {
  const node = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
  const casters = [];
  function visit(child) {
    const component = drawable(child);
    if (component?.castShadows) casters.push(component);
    child.children.forEach(visit);
  }
  visit(node);
  check(casters.length, 'Missing table casters');
  const table = node.transformRuntime;
  const [x, y, z] = table.position;
  const rotation = [...table.rotation];
  const pose = table.beginPosePreview();
  const masks = [];
  const result = { casters: casters.length };
  try {
    for (const dx of [0, 0.15]) {
      check(pose.update([x + dx, y, z], rotation), 'Lost table preview');
      const label = dx ? 'moved' : 'rest';
      await capture(prefix + '-' + label + '-3');
      const shadowed = pixels();
      for (const c of casters) c.castShadows = false;
      await capture(prefix + '-' + label + '-off-3');
      const lit = pixels();
      for (const c of casters) c.castShadows = true;
      await draw(true);
      check(!difference(shadowed, pixels()).changed, 'Restoring table casting changed the frame');
      const mask = new Set();
      let sumX = 0;
      for (let j = 810; j < 1050; j++) for (let i = 350; i < 1400; i++) {
        const k = (1400*j + i) * 4;
        if (lit[k] + lit[k+1] + lit[k+2] - shadowed[k] - shadowed[k+1] - shadowed[k+2] >= 24) {
          mask.add(k);
          sumX += i;
        }
      }
      check(mask.size > 0, 'No visible table shadow');
      result[label] = { count: mask.size, centerX: round(sumX / mask.size) };
      masks.push(mask);
    }
  } finally {
    for (const c of casters) c.castShadows = true;
    pose.release();
  }
  result.departed = [...masks[0]].filter(k => !masks[1].has(k)).length;
  result.entered = [...masks[1]].filter(k => !masks[0].has(k)).length;
  return result;
}

async function liveStudy({ study, draw, renderer, device }, lamp, capture, pixels) {
  const authored = lamp.sceneObject.components.Light;
  const snapshot = () => JSON.stringify([authored.toDescriptor(), study.scene.undoSceneLabel,
    study.scene.redoSceneLabel, study.scene.environmentRevision]);
  const before = snapshot();
  const live = lamp.lightRuntime;
  const results = {};
  await draw(true);
  const control = pixels();
  renderer.playback.play();
  try {
    for (const [field, value] of Object.entries({ luminousFlux: 900, temperatureK: 5000, sourceRadius: 1 })) {
      live[field] = value;
      const layers = await recordLayers(renderer, () => capture(field + '-3'));
      const delta = difference(control, pixels());
      const writes = await counters(device.queue, draw);
      check(!layers.length && delta.changed > 0 && snapshot() === before, 'Unexpected live edit ' + field);
      results[field] = { delta, writes, layers: layers.length };
      lamp.resetRuntime();
      await draw(true);
      check(!difference(control, pixels()).changed, 'Failed to reset ' + field);
    }
    live.luminousFlux = 0;
    await draw(true);
    check(difference(control, pixels()).changed > 0, 'Zero flux had no effect');
  } finally {
    renderer.playback.stop();
  }
  await draw(true);
  check(snapshot() === before && !difference(control, pixels()).changed, 'Stop did not restore light or history');
  return results;
}

// The two extra cube slots are unowned in this room. Returning to two
// must destroy the extra depths and face uniforms, leaving the original slots intact.
async function shadowPool({ renderer, study, draw }, control) {
  const owners = [...renderer.pointShadowOwners, renderer.spotShadowOwner];
  const labels = owners.map(o => study.scene.root.children.find(n => n.lightRuntime === o.runtime)
    ?.sceneObject.name.get());
  check(owners.length === 3 && new Set(owners).size === 3, 'Missing shadow owners');
  const destroyed = new Set();
  renderer.pointShadowSlotCount = 4;
  const layers = await recordLayers(renderer, draw);
  const extra = renderer.pointShadows.slice(2);
  check(extra.length === 2 && !layers.length, 'Expanding shadow pool changed existing maps');
  for (const pass of extra) {
    for (const item of [pass.texture, ...pass.layers.map(l => l.matrixBuffer)]) {
      const destroy = item.destroy.bind(item);
      item.destroy = () => { destroyed.add(item); destroy(); };
    }
  }
  renderer.pointShadowSlotCount = 2;
  check(await draw(true) === control, 'Pool resize changed output');
  check(destroyed.size === 14 && [...renderer.pointShadowOwners, renderer.spotShadowOwner]
    .every((o, i) => owners[i] === o), 'Shadow pool lifetime failure');
  return { owners: labels, destroyed: destroyed.size };
}

window.reviewLighting = async clean => {
  const { replaced, expected, restore } = await cleanSurfaces(clean);
  const { room, spot } = await openLightingRoom();
  const spotView = room.renderer.spotShadows.bindings.view;
  const { renderer, study, device, env, draw, close, copy } = room;
  const images = window.reviewImages = {};
  const pixels = () => copy.getContext('2d').getImageData(0, 0, 1400, 1050).data;
  const capture = async key => { images[key] = await draw(true); };
  const views = {}, resources = { global: memory(), refresh: [] };
  const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
  const settings = lamp.sceneObject.components.Light;
  const saved = settings.toDescriptor();
  const casts = () => [...renderer.pointShadows.map(p => p.texture), spot];
  try {
    check(env.assetId === 7 && !env.intensity && !renderer.probeBinding, 'Unexpected night setup');
    check(replaced.size === expected, 'Unexpected surface controls');
    await draw();
    const textures = casts();
    resources.depth = textures.map(t => ({ width: t.width, height: t.height, layers: t.depthOrArrayLayers,
      bytes: t.width * t.height * t.depthOrArrayLayers * 4 }));
    for (const mode of clean ? ['clean'] : ['saved', 'physical', 'physicalProbe']) {
      if (mode === 'physical' || mode === 'clean') {
        settings.applyModifications({ ...saved, lightingMode: 'Physical', luminousFlux: 1800,
          useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
        await draw();
      }
      if (mode === 'physicalProbe') {
        for (let j = 0; j < 3; j++) {
          const start = performance.now();
          await renderer.refreshProbe(origin, () => true, box);
          await device.queue.onSubmittedWorkDone();
          check(renderer.probeBinding && memory().residentBytes === resources.global.residentBytes + probeResidentBytes,
            'Probe ownership changed');
          resources.refresh.push({ ms: round(performance.now() - start), ...memory() });
        }
      }
      const probe = renderer.probeBinding;
      for (const [i, name] of names.entries()) {
        study.select(name);
        const key = mode + '-' + (i + 1);
        await draw();
        await capture(key);
        const data = pixels();
        const measures = {};
        for (const [label, rect] of Object.entries(patches[i])) measures[label] = measure(data, rect);
        const motion = [];
        const layers = await recordLayers(renderer, async () => {
          await captureRoomMotion(study, i, key, async label => {
            await capture(label);
            motion.push(difference(data, pixels()));
          });
          await draw(true);
        });
        check(!layers.length && renderer.probeBinding === probe, 'Camera move rebuilt lighting');
        check(!difference(data, pixels()).changed, 'Camera did not restore ' + key);
        views[key] = { measures, motion };
      }
      if (mode === 'physical' || mode === 'clean') {
        resources.table = await tableStudy(room, capture, pixels, mode);
        check(await draw(true) === images[mode + '-3'], 'Lost table pose');
        if (!clean) resources.live = await liveStudy(room, lamp, capture, pixels);
      }
    }
    renderer.clearProbe();
    resources.cleared = await retired(resources.global.residentBytes);
    check(memory().peakBytes <= environmentLimits.peakBytes && memory().residentBytes <= environmentLimits.steadyBytes,
      'Environment budget exceeded');
    check(casts().every((t, i) => t === textures[i]) && renderer.spotShadows.bindings.view === spotView,
      'Shadow textures replaced');
    if (!clean) {
      resources.pool = await shadowPool(room, images['physical-3']);
      check(await draw(true) === images['physical-3'], 'Probe release changed physical control');
      settings.applyModifications(saved, true);
      check(await draw(true) === images['saved-3'], 'Legacy restoration failed');
    }
  } finally {
    restore();
    await close();
  }
  resources.released = await retired(brdfBytes);
  return { keys: Object.keys(images), views, resources, textures: [...replaced].sort(),
    cameras: study.cameras, adapter: device.adapterInfo.architecture };
};

export async function openLightingRoom() {
  // SpotShadowPass keeps only the view. Record the actual allocation at creation.
  check(await gpu.ready(), 'GPU unavailable');
  const create = gpu.device.createTexture;
  let spot, room;
  gpu.device.createTexture = function(descriptor) {
    const texture = create.call(this, descriptor);
    if (texture.label === 'Spot light shadow map' && texture.width > 1) spot = texture;
    return texture;
  };
  try {
    room = await openRoom(true);
  } finally {
    gpu.device.createTexture = create;
  }
  check(spot, 'No spot depth allocation');
  return { room, spot };
}
