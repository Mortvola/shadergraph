/* global document, window, performance */
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { createMirror } from '../rendering/planar-pass.mjs';
import { installTrace } from '../rendering/ssr-pass.mjs';
import { createViewport, drawable, names, room, waitForMeshes } from './room-fixture.mjs';
import { counters } from './render-counters.mjs';
import { gpuSamples, playbackTimes, stats } from './frame-times.mjs';

function summarize(samples) {
  const summary = list => {
    const { medianMs, p95Ms } = stats(list);
    return [medianMs, p95Ms];
  };
  const passes = {};
  for (const { name } of samples[0].passes) {
    passes[name] = summary(samples.map(s => s.passes.find(p => p.name === name)?.ms));
  }
  const shadow = samples.map(s => [...s.pointShadows, s.spotShadow].filter(p => p?.rebuildMs !== undefined));
  return { gpu: summary(samples.map(s => s.frameMs)), passes,
    shadowPasses: shadow.flat().length, shadows: summary(shadow.map(s => s.reduce((v, p) => v + p.rebuildMs, 0))) };
}

async function setup(mode) {
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  document.body.append(canvas);
  device.pushErrorScope('validation');
  const start = performance.now();
  const positive = mode === 'hdr';
  const study = positive ? await room(renderer, 18, 257) : await room(renderer, 19, 258, 1205);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const draw = async (capture = false) => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (capture) ctx.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
    if (capture === true) return copy.toDataURL();
  };
  await waitForMeshes(study.nodes, start);
  while (!renderer.environment?.binding) {
    check(performance.now() - start < 30000, 'Missing panorama');
    await new Promise(resolve => window.setTimeout(resolve, 10));
  }
  if (positive) check(study.scene.environmentRuntime.intensity > 0, 'Expected the positive HDR control');
  else check(study.scene.environmentRuntime.intensity === 0 && renderer.scene.getLights().length === 3,
    'Expected night');
  const base = environmentCubes.usage.residentBytes;
  const environment = renderer.environment;
  if (mode === 'none') renderer.environment = undefined;
  await draw();
  if (mode === 'local') {
    await renderer.refreshProbe([0, 1.4097, 0.70935], () => true,
      { enabled: true, sizeX: 3.7084, sizeY: 2.8194, sizeZ: 4.8387, intensity: 1, fadeDistance: 0.15 });
    check(renderer.probeBinding, 'Probe failed');
  }
  const insert = study.nodes.find(n => n.sceneObject.id === 224055);
  if (mode === 'mirror') check(insert.cubeRuntime.materialId === 503, 'Unexpected mirror material');
  const install = async () => {
    if (mode === 'mirror') return createMirror(renderer, insert);
    const effect = await installTrace(renderer);
    effect.select('combined');
    return effect;
  };
  const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table').transformRuntime;
  const [x, y, z] = table.position;
  const rotation = [...table.rotation];
  function move(pose, i) {
    const dx = 0.075 * (1 - Math.cos(i * Math.PI / 30));
    check(pose.update([x + dx, y, z], rotation), 'Lost table pose');
  }
  async function close() {
    renderer.clearProbe();
    renderer.environment = environment;
    await device.queue.onSubmittedWorkDone();
    check(environmentCubes.usage.residentBytes === base, 'Probe retained');
    study.dispose();
    renderer.clearCanvas(canvas);
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
  return { renderer, device, study, canvas, draw, install, table, move, close, ctx };
}

window.reflectionSetup = setup;
window.reflectionTrial = async (mode, frames, reverse) => {
  const { renderer, device, study, draw, install, table, move, close } = await setup(mode);
  const views = {};
  let effect;
  try {
    const batches = new Set(study.nodes.map(n => drawable(n).drawable)).size;
    const resident = environmentCubes.usage.residentBytes;
    const bytes = mode === 'mirror' ? 192 * 240 * 52 : 700 * 525 * 8;
    check(resident + bytes <= 24 * 1024 ** 2, 'Exceeded steady budget');
    study.select(names[2]);
    await draw();
    const baseline = await draw(true);
    const steady = await counters(device.queue, draw);
    const start = performance.now();
    effect = await install();
    const prepared = performance.now();
    await draw();
    const first = performance.now();
    const firstUse = { prepareMs: +(prepared - start).toFixed(2), drawMs: +(first - prepared).toFixed(2) };
    const toggle = on => {
      if (mode === 'mirror') renderer.planar = on ? effect : undefined;
      else effect.select(on ? 'combined' : 'off');
    };
    toggle(false);
    await draw();
    check(await draw(true) === baseline, 'Off pixels changed');
    check(JSON.stringify(await counters(device.queue, draw)) === JSON.stringify(steady), 'Off counts changed');
    for (const index of reverse ? [3, 2, 1, 0] : [0, 1, 2, 3]) {
      study.select(names[Math.min(index, 2)]);
      const key = ['piano', 'map', 'entrance', 'moving'][index];
      toggle(false);
      await draw();
      const control = await draw(true);
      for (const on of reverse ? [true, false] : [false, true]) {
        toggle(on);
        const expected = on && (mode !== 'mirror' || index >= 2);
        const count = () => effect.frames ?? effect.captures;
        const before = count();
        const image = await draw(true);
        check(count() === before + Number(expected), 'Wrong pass count ' + key);
        if (!expected) check(control === image, 'Hidden or disabled changed image');
        const writes = await counters(device.queue, draw);
        renderer.playback.play();
        const pose = index === 3 ? table.beginPosePreview() : undefined;
        try {
          const edit = pose && (i => move(pose, i));
          const samples = await gpuSamples(renderer, async i => {
            edit?.(i + 1);
            await draw();
          }, 21);
          const timing = summarize(samples);
          const extra = mode === 'mirror' ? 'Mirror geometry' : 'SSR source';
          check(!!timing.passes[extra] === expected,
            mode + ' ' + key + ' ' + on + ' pass timestamps ' + JSON.stringify(timing));
          const played = count();
          const playback = await playbackTimes(renderer, device, 30, frames, edit);
          check(count() === played + (expected ? frames + 31 : 0), 'Effect skipped in playback');
          views[key + (on ? 'On' : 'Off')] = { ...timing, writes, playback };
        } finally {
          pose?.release();
          renderer.playback.stop();
        }
        check(image === await draw(true), 'Pose not restored ' + key);
      }
    }
    effect.dispose();
    effect = undefined;
    study.select(names[2]);
    check(await draw(true) === baseline, 'Disposal changed pixels');
    return { adapter: device.adapterInfo.architecture, cameras: study.cameras, batches,
      resident, bytes, firstUse, views };
  } finally {
    effect?.dispose();
    await close();
  }
};
