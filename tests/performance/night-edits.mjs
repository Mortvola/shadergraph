/* global window, document, performance */
import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, names, room, waitForMeshes } from './room-fixture.mjs';
import { recordLayers, verifyShadows } from './shadow-updates.mjs';
import { counters } from './render-counters.mjs';
import { gpuSamples, summarize, playbackTimes } from './frame-times.mjs';

// Alternate pipelines within one session to separate branch cost from machine load.
// Only remove the physical falloff paths. Keep the same scene, buffers and layout.
async function compareFalloff(renderer, study, device, draw, images) {
  const code = deferredCombineShader(true)
    .replaceAll(/var attenuation: f32;[^]*?} else \{\s*attenuation = ([^;]+);\s*}/g, 'let attenuation = $1;')
    .replaceAll('spotFalloff(distance, spotLight.range, spotLight.radiusSquared)',
      '1.0 - smoothstep(0.0, spotLight.range, distance)');
  check(!code.includes('Light.radiusSquared'), 'Physical branch remained in control');
  await draw('current');
  const pass = renderer.combinePass;
  const env = pass.environment;
  const key = env.coat ? 'coat' : 'plain';
  const current = env[key];
  const shader = device.createShaderModule({ code });
  const control = await device.createRenderPipelineAsync(pass.descriptor(false, false, key === 'coat',
    { shader, layout: env.layout }));
  const results = [];
  try {
    for (const name of [...names, ...names.slice().reverse()]) {
      const reverse = results.length >= names.length;
      study.select(name);
      env[key] = current;
      await draw('current');
      env[key] = control;
      await draw('control');
      check(images.current === images.control, 'Branch changed saved pixels');
      const samples = await gpuSamples(renderer, i => {
        env[key] = (i % 2 === 0) === reverse ? control : current;
        return draw();
      }, 42);
      results.push({ name, reverse,
        control: summarize(samples.filter((_, i) => (i % 2 === 0) === reverse), true),
        current: summarize(samples.filter((_, i) => (i % 2 === 0) !== reverse), true) });
    }
  } finally {
    env[key] = current;
    study.select(names[2]);
    delete images.current;
    delete images.control;
  }
  return results;
}

window.nightEdits = async (physical = false, shadows = false, linear = false,
  exposureEV = 0, tone = false, balance = false, automatic = false) => {
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const start = performance.now();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const study = await room(renderer, physical ? 21 : 19, physical ? 260 : 258, 1205);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  const images = {};
  async function draw(label) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (label) {
      ctx.drawImage(canvas, 0, 0);
      images[label] = copy.toDataURL('image/webp', 0.97);
    }
    await device.queue.onSubmittedWorkDone();
  }
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing panorama');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    if (linear) {
      for (const name of names) {
        study.select(name);
        study.scene.defaultCameraNode.sceneObject.components.Camera
          .applyModifications({ colorPipeline: 'Linear HDR', exposureEV,
            exposureMode: automatic ? 'Automatic' : 'Manual',
            whiteBalanceK: balance ? 3000 : 6500, toneMapping: tone ? 'Reinhard Shoulder' : 'None' }, true);
      }
    }
    study.select(names[2]);
    const results = {};
    if (physical) {
      if (!shadows) results.branch = await compareFalloff(renderer, study, device, draw, images);
      const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
      lamp.sceneObject.components.Light.applyModifications({
        lightingMode: 'Physical', luminousFlux: 1800, useTemperature: true, temperatureK: 3000,
        color: [1, 1, 1, 1],
      }, false);
      await draw();
      const live = lamp.lightRuntime;
      const samples = await gpuSamples(renderer, i => {
        live.temperatureK = 3000 + i;
        live.luminousFlux = 1800 + i;
        live.sourceRadius = 0.05 + i / 100;
        live.color[0] = 1 - i / 100;
        return draw();
      }, 3);
      check(samples.every(s => [...s.pointShadows, s.spotShadow].every(p => p.rebuildMs === undefined)),
        'Photometry invalidated shadow depth');
      lamp.resetRuntime();
    }
    await draw('original');
    const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table').transformRuntime;
    const [x, y, z] = table.position;
    const rotate = [...table.rotation];
    for (const mode of ['stationary', 'moving']) {
      renderer.playback.play();
      const pose = table.beginPosePreview();
      try {
        // 15 cm excursion per 60 frames. Each moving sample invalidates the caster cache.
        const edit = i => {
          const dx = mode === 'moving' ? 0.075 * (1 - Math.cos(i * Math.PI / 30)) : 0;
          check(pose.update([x + dx, y, z], rotate), 'Lost table preview');
        };
        edit(30);
        await draw(mode);
        let i = 0;
        const samples = await gpuSamples(renderer, () => { edit(i++); return draw(); }, 21);
        check(samples, 'GPU timestamps required');
        const timing = summarize(samples, true);
        const playback = await playbackTimes(renderer, device, 30, 180, edit);
        results[mode] = { timing, playback };
        if (physical) {
          // Playback finishes at frame 210, the same pose as frame 30.
          // Measure a full return to the starting position on the next draw.
          let layers;
          const writes = await counters(device.queue, async () => {
            edit(0);
            layers = await recordLayers(renderer, draw);
          });
          const { pointShadows, spotShadow } = samples[1];
          results[mode] = { timing, playback, writes, pointShadows, spotShadow, layers };
        }
      } finally {
        pose.release();
        renderer.playback.stop();
      }
    }
    await draw('restored');
    check(images.original === images.restored && images.moving !== images.original, 'Table restoration failed');
    if (shadows) {
      results.comparisons = await verifyShadows(renderer, study, table, draw, copy);
      delete images.check;
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { images, results };
  } finally {
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
