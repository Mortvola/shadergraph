/* global window, performance */
import { names } from './room-fixture.mjs';
import { compareField } from '../rendering/indirect-gpu.mjs';
import { captureRoom } from './bake-room.mjs';
import { time } from './receiver-study.mjs';
import { box, origin } from './environment-room.mjs';
import { counters } from './render-counters.mjs';
import { measureTable } from './table-baseline.mjs';
import { check } from '../inspector/input.mjs';
import { bakeIndirect } from '../../src/Renderer/Indirect/Bake';

async function review(room, reverse, smoke) {
  const { renderer, device, draw, copy, study } = room;
  study.scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({
    colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0,
    whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
  }, true);
  const { root, table, scene, grid } = await captureRoom(room);
  await renderer.refreshProbe(origin, () => true, box);
  check(renderer.probeBinding && renderer.environment.binding, 'Expected full lighting layout');
  const start = performance.now();
  const bake = await bakeIndirect(scene, { grid, samples: smoke ? 1 : 12, probeSamples: smoke ? 16 : 128 });
  const bakeMs = performance.now()-start;
  const points = Array.from({ length: 128 }, (_,i) => [[0.15*i/127,0.4572,0.6], [0,1,0]]);
  const comparison = await compareField(device,scene,bake,points);
  const pixels = async () => {
    await draw(true);
    return copy.getContext('2d').getImageData(0,0,copy.width,copy.height).data;
  };
  const changed = (a,b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2]) n++;
    return n;
  };
  const control = await pixels();
  const results = {}, images = {};
  const modes = ['disabled','probes','hybrid'];
  for (const mode of reverse ? modes.reverse() : modes) {
    const begin = performance.now();
    if (mode !== 'disabled') {
      check(await renderer.setIndirectLighting(root,bake,mode === 'hybrid'), 'Stale installation');
    }
    const setupMs = performance.now()-begin;
    const image = images[mode] = await pixels();
    const delta = changed(control,image);
    check(mode === 'disabled' ? !delta : delta > 0, 'Unexpected pixel change ' + mode);
    const counts = await counters(device.queue,draw);
    const motion = [];
    if (!smoke) for (const moving of [false,true]) motion.push(await time(room,table.transformRuntime,moving));
    check(!changed(image,await pixels()), 'Changed after playback ' + mode);
    const active = renderer.indirectLighting;
    results[mode] = { setupMs, delta, counts, motion, bytes: active?.residentBytes ?? 0, draws: active?.draws ?? 0 };
    renderer.clearIndirectLighting();
    check(!changed(control,await pixels()), 'Changed after clear');
  }
  const difference = changed(images.probes,images.hybrid);
  check(difference > 0, 'Missing lightmap contribution');
  if (smoke) await lifecycle(room,root,bake);
  return { results, difference, bakeMs, comparison };
}

window.runtimeStudy = async (reverse, smoke) => {
  const { views, results, difference, bakeMs, comparison } =
    await measureTable(1205, room => review(room,reverse,smoke));
  return { results, difference, bakeMs, comparison, views: views.map(({ image }) => ({ image })) };
};

async function lifecycle(room,root,bake) {
  const { study, renderer, draw, device } = room;
  const install = async (data = bake) => check(await renderer.setIndirectLighting(root,data), 'Failed to install');
  await install();
  const active = renderer.indirectLighting;
  for (const name of names) {
    study.select(name);
    const counts = await counters(device.queue,draw);
    check(renderer.indirectLighting === active && !counts.textureWrites, 'Camera rebuilt indirect data');
  }
  const resize = async (width,height) => {
    const { canvas } = renderer.context;
    canvas.width = width;
    canvas.height = height;
    renderer.setViewportPixelSize(width,height,4/3);
    await draw();
    check(renderer.indirectLighting === active && active.residentBytes <= 32*1024*1024, 'Resize budget');
  };
  await resize(2000,1500);
  check(!active.draws, 'Expected probe fallback');
  await resize(1400,1050);
  check(active.draws === 6, 'Missing restored atlas');
  renderer.clearProbe();
  renderer.environment.intensity = 1;
  const additive = await draw(true);
  await install({ ...bake, replacesEnvironmentDiffuse: true });
  check(await draw(true) !== additive, 'Sky diffuse persisted under replacement');
  renderer.clearIndirectLighting();
  const sky = await draw(true);
  const empty = { ...bake, replacesEnvironmentDiffuse: true, visibility: new Uint32Array(bake.visibility.length) };
  check(await renderer.setIndirectLighting(root,empty,false), 'Missing probe-only binding');
  check(await draw(true) === sky, 'Invalid probes suppressed live lighting');
  renderer.environment.intensity = 0;
  renderer.environment = undefined;
  await draw();
  await install({ ...bake, field: undefined, visibility: new Uint32Array() });
  await draw();
  const receiver = study.nodes.find(n => n.sceneObject.name.get() === 'West wall');
  receiver.transformRuntime.translateBy(0.1,0,0);
  await draw();
  check(!renderer.indirectLighting, 'Moved receiver left stale lighting');
  await renderer.setIndirectLighting(root,bake).then(
    () => check(false,'Stale receiver installed'), e => check(e.message.includes('Stale'),e.message));
  receiver.resetRuntime();
}

window.managementStudy = async () => {
  const { views, management } = await measureTable(1205, async room => {
    const { study, renderer, draw, device } = room;
    const { scene } = study;
    await captureRoom(room);
    const control = await draw(true);
    const start = performance.now();
    const original = scene.indirectRuntime;
    await original.bake();
    check(original.status === 'Ready', original.error || 'Bake ' + original.status + ' ' + original.blocked);
    const bakeMs = performance.now()-start;
    const image = await draw(true);
    check(image !== control && renderer.indirectLighting.draws === 6, 'Missing managed lightmaps');
    const counts = await counters(device.queue,draw);
    const reopen = performance.now();
    const playback = renderer.playback;
    scene.removeScene();
    renderer.playback = playback;
    scene.renderScene();
    const runtime = scene.indirectRuntime;
    while (runtime.status === 'Loading' || runtime.status === 'Stale') {
      check(performance.now()-reopen < 10000, runtime.error || 'Restore ' + runtime.status);
      await draw();
    }
    const restoreMs = performance.now()-reopen;
    check(runtime.status === 'Ready', runtime.error || runtime.status);
    check(await draw(true) === image, 'Saved indirect lighting did not reproduce the image');
    await runtime.clear();
    check(await draw(true) === control, 'Clear did not restore live lighting');
    return { management: { bakeMs, restoreMs, counts } };
  });
  return { management, views: views.map(({ image }) => ({ image })) };
};
