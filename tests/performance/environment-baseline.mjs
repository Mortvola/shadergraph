/* global window, document, performance, setTimeout */
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { createViewport, drawable, names, room, waitForMeshes } from './room-fixture.mjs';
import { counters } from './render-counters.mjs';

window.environmentBaseline = async (project, scene, reverse) => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  const start = performance.now();
  const study = await room(renderer, project, scene, 1205);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  const images = window.baselineImages = {};
  const writes = {};
  const draw = async capture => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (capture) ctx.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
  };
  const environment = renderer.environment;
  try {
    await waitForMeshes(study.nodes, start);
    while (!environment?.binding) {
      check(performance.now() - start < 30000, 'Missing panorama');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    check(environment.intensity === 0 && !renderer.probeBinding, 'Expected the night baseline');
    const lights = study.scene.root.children.filter(n => n.lightRuntime && n.active).map(n => n.sceneObject.name.get());
    await draw(true);
    const saved = copy.toDataURL();
    for (const i of reverse ? [2, 1, 0] : [0, 1, 2]) {
      study.select(names[i]);
      for (const mode of reverse ? ['direct', 'global'] : ['global', 'direct']) {
        // Keep the HDR resident. Only detach the binding in this browser.
        renderer.environment = mode === 'global' ? environment : undefined;
        const key = mode + '-' + (i + 1);
        await draw();
        await draw(true);
        images[key] = copy.toDataURL();
        if (mode === 'global') images['archive-' + (i + 1)] = copy.toDataURL('image/webp', 0.97);
        writes[key] = await counters(device.queue, draw);
      }
    }
    renderer.environment = environment;
    study.select(names[0]);
    await draw(true);
    check(saved === images['global-1'] && saved === copy.toDataURL(), 'Default camera did not restore');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { adapter: device.adapterInfo.architecture, width: canvas.width, height: canvas.height,
      cameras: study.cameras, lights, placements: study.nodes.length,
      batches: new Set(study.nodes.map(n => drawable(n).drawable)).size,
      residentBytes: environmentCubes.usage.residentBytes, writes };
  } finally {
    renderer.environment = environment;
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
