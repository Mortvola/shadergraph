/* global window, document, crypto */
import { gpu } from '../../src/Renderer/Gpu';
import { captureLighting } from './lighting-capture.mjs';
import { check } from '../inspector/input.mjs';
import { loads, seed } from './arena-model.mjs';
import { build } from './fixture-arena.mjs';
import { createViewport } from './room-fixture.mjs';
import { extraPasses, arenaModes, arenaOptions, lightingOrder } from './lighting-plan.mjs';
import { samplePlayback } from './sustained-playback.mjs';
import { counters } from './render-counters.mjs';

function changedPixels(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) count++;
  }
  return count;
}

window.studyArenaLighting = async (smoke, block) => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  renderer.camera.offset = 16;
  renderer.camera.rotateX = -50;
  const { width, height } = canvas;
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const warmup = smoke ? 2 : 120, frames = smoke ? 6 : 600;
  const trials = [];
  const preview = smoke ? captureLighting(renderer,
    ['base', 'single', 'narrow', 'unshadowed', 'legacy', 'mixed', 'noBloom', 'noParticles'], 4) : undefined;
  const images = {};
  const effectFrames = {};
  const readPixels = () => {
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const hashPixels = async pixels => new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).toHex();
  const draw = () => renderer.renderFrame(renderer.framesRendered * 1000 / 60, 1 / 60);
  for (const mode of lightingOrder(arenaModes, block)) {
    const load = { ...loads.stress, emitters: mode === 'noParticles' ? 0 : 16, lights: mode === 'single' ? 1 : 8 };
    const lighting = arenaOptions(mode);
    const scene = await build(renderer, load, { stationaryLights: true, lighting });
    let restore;
    try {
      await draw();
      if (mode === 'noBloom') {
        const bloom = renderer.bloomPass;
        const render = bloom.render;
        bloom.render = function(view, encoder, enabled, ...rest) {
          return render.call(this, view, encoder, false, ...rest);
        };
        restore = () => { bloom.render = render; };
      }
      // Compare the full cycle separately from the timed series. Tick 0
      // creates the pass, so include the next cycle's first tick instead.
      const trace = smoke && (mode === 'base' || mode === 'noBloom');
      const next = trace ? async () => {
        await draw();
        effectFrames[mode].push(await hashPixels(readPixels()));
      } : draw;
      if (trace) effectFrames[mode] = [];
      for (let i = 1; i < 35; i++) await next();
      let pixels;
      const writes = await counters(device.queue, async () => {
        await draw();
        pixels = readPixels();
      });
      const hash = await hashPixels(pixels);
      if (trace) effectFrames[mode].push(hash);
      preview?.add(mode, copy, hash);
      if (['single', 'narrow', 'base'].includes(mode)) images[mode] = pixels;
      const peak = scene.inspect();
      const lights = renderer.scene.getLights().map(l => l.props.lightType);
      for (let i = 36; i < 120; i++) await next();
      const idle = scene.inspect();
      if (trace) await next();
      const trial = await samplePlayback({ renderer, device }, undefined, mode, warmup, frames, extraPasses);
      const outcome = { actors: scene.model.actors, events: scene.model.events, bursts: scene.bursts };
      trials.push({ block, hash, size: [width, height], lighting, lights, peak, idle, end: scene.inspect(),
        outcome, writes, ...trial });
    } finally {
      restore?.();
      scene.dispose();
    }
  }
  await device.queue.onSubmittedWorkDone();
  const error = await device.popErrorScope();
  check(!error, error?.message);
  const coverage = {
    narrow: changedPixels(images.single, images.narrow),
    base: changedPixels(images.single, images.base),
  };
  return { seed, warmup, frames, trials, coverage, effectFrames: smoke ? effectFrames : undefined,
    preview: preview?.finish(), adapter: device.adapterInfo.architecture };
};
