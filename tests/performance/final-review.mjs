/* global window, performance, crypto */
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { names } from './room-fixture.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { inventory } from './table-baseline.mjs';
import { captureFrame } from './capture-frame.mjs';
import { presets } from './workflow-review.jsx';
import { displayPixels } from './calibration-room.mjs';
import { scenePixels } from './camera-review.mjs';
import { regions, sampleRegions } from './calibration-metrics.mjs';
import { time } from './receiver-study.mjs';

const elapsed = start => +(performance.now() - start).toFixed(2);

window.finalReview = async (mode, reverse, benchmark) => {
  const start = performance.now();
  const control = mode === 'control';
  const room = control ? await openProjectRoom(21, 260) : await openProjectRoom(22, 261);
  const { renderer, study, draw, device } = room;
  const { scene } = study;
  const history = () => [scene.editRevision, scene.sceneUndo.length, scene.sceneRedo.length];
  const find = name => scene.root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  const lamp = find('Entrance fixture 3000 K');
  function select(i) {
    study.select(names[i]);
    // Reproduce the original R8.0 control in memory only.
    if (control) scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({
      colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0,
      whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
    }, true);
  }
  try {
    if (control) lamp.sceneObject.components.Light.applyModifications({
      ...lamp.sceneObject.components.Light.toDescriptor(),
      lightingMode: 'Physical', luminousFlux: 1800, useTemperature: true,
      temperatureK: 3000, color: [1,1,1,1],
    }, true);
    select(0);
    await draw();
    const coldMs = elapsed(start);
    const before = history();
    const edits = await presets(room, await draw(true), reverse);
    const setup = {};
    if (mode === 'probe') {
      const begin = performance.now();
      await scene.probeRuntime.refresh();
      check(scene.probeRuntime.status === 'Ready', scene.probeRuntime.error || 'Probe failed');
      setup.refreshMs = elapsed(begin);
    } else if (mode === 'unassigned') {
      scene.bindActiveProbe({ activeProbe: null, activeProbeRevision: scene.activeProbeRevision });
    } else if (mode === 'full' || mode === 'static') {
      // Disposable profile only. Match the R8.3 static selection, excluding the table and spill lights.
      for (const n of [...study.nodes, lamp]) if (n !== table && !n.isAncestor(table)) {
        n.sceneObject.updateComponent('Transform', { static: true }, false);
      }
      if (mode === 'full') {
        const begin = performance.now();
        await scene.indirectRuntime.bake('Full');
        check(scene.indirectRuntime.status === 'Ready', scene.indirectRuntime.error || 'Bake failed');
        setup.bakeMs = elapsed(begin);
      }
    }
    const frames = [];
    for (let i = 0; i < names.length; i++) {
      select(i);
      const begin = performance.now();
      const { image, metadata } = await captureFrame(room);
      const captureMs = elapsed(begin);
      const png = new Uint8Array(await crypto.subtle.digest('SHA-256', await image.arrayBuffer())).toHex();
      frames.push({ captureMs, png, camera: metadata.camera.nodeId, ev: metadata.actualEV,
        reflections: metadata.reflections, bake: metadata.bake });
    }
    const reference = await draw(true);
    const resources = { ...inventory(study.nodes), cubes: environmentCubes.usage,
      indirect: renderer.indirectLighting?.residentBytes ?? 0 };
    const motion = {};
    const order = benchmark?.tasks ?? ['still', 'table', 'camera'];
    for (const task of reverse ? order.reverse() : order) {
      const node = task === 'camera' ? scene.defaultCameraNode : table;
      motion[task] = benchmark ? await benchmark.motion(room, node.transformRuntime, task)
        : await time(room, node.transformRuntime, task !== 'still');
      check(reference === await draw(true), 'Playback changed ' + mode + ' ' + task);
      check(!!renderer.probeBinding === (mode === 'probe') && !!renderer.indirectLighting === (mode === 'full'),
        'Lighting changed during playback');
      check(history().join() === before.join(), 'Preview or playback changed history');
    }
    // Only Full needs new review images. All other images already exist in R8.0 and R8.5.
    // Run the extra readbacks after timing and verify that playback restored the original PNGs.
    if (!benchmark && mode === 'full' && !reverse) {
      for (const [i, frame] of frames.entries()) {
        select(i);
        const { image } = await captureFrame(room);
        const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
        check(new Uint8Array(digest).toHex() === frame.png, 'Changed Full output');
        const patches = sampleRegions(await displayPixels(image, false), await scenePixels(room), regions[i].patches);
        frame.luminance = Object.fromEntries(Object.entries(patches).map(([key, value]) => [key, value.Y]));
        frame.webp = await draw(true);
      }
    }
    return { mode, reverse, adapter: device.adapterInfo.architecture, coldMs, edits, setup, frames,
      resources, motion, before, after: history() };
  } finally {
    await room.close();
  }
};
