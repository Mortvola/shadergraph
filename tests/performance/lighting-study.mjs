/* global window, crypto */
import { deferredCombineShader } from '../../src/Renderer/shaders/deferredCombine';
import { captureLighting } from './lighting-capture.mjs';
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { extraPasses, lightingOrder, roomModes } from './lighting-plan.mjs';
import { samplePlayback } from './sustained-playback.mjs';
import { counters } from './render-counters.mjs';

async function digest(url) {
  const data = Uint8Array.fromBase64(url.split(',')[1]);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data)).toHex();
}

// Install a diagnostic pipeline on this disposable renderer only. Keep the
// G-buffer, bind groups, local depth generation and postprocessing intact.
async function diagnostic({ renderer, device, draw }, mode) {
  const combine = renderer.combinePass;
  const render = combine.render;
  let coat;
  combine.render = function(...args) {
    coat = args[6];
    return render.apply(this, args);
  };
  try { await draw(); } finally { combine.render = render; }
  const env = renderer.environment?.binding && combine.environment;
  const target = env || combine;
  const key = env ? (coat ? 'coat' : 'plain') : (coat ? 'coatPipeline' : 'lightingPipeline');
  const original = target[key];
  const code = deferredCombineShader(!!env);
  const source = mode === 'noPointFilter'
    ? code.replaceAll('if (pointLight.shadowSlot >= 0)', 'if (false)')
    : code.replaceAll(/i < lights\.(numDirectional|numPointLights|numSpotLights)/g, 'i < 0u');
  check(original && source !== code && (mode !== 'noDirect' || !source.includes('i < lights.')),
    'Diagnostic mismatch ' + mode + ' ' + key);
  const descriptor = combine.descriptor(false, false, coat, env || undefined);
  descriptor.fragment.module = device.createShaderModule({ code: source });
  target[key] = await device.createRenderPipelineAsync(descriptor);
  return () => { target[key] = original; };
}

window.studyLighting = async smoke => {
  const room = await openProjectRoom(22, 261);
  const { renderer, study, device, draw, copy } = room;
  const { scene } = study;
  const canvas = renderer.context.canvas;
  const warmup = smoke ? 2 : 120, frames = smoke ? 6 : 600;
  const trials = [];
  const preview = smoke ? captureLighting(renderer, ['base', 'half', 'noPointFilter', 'noDirect'], 2) : undefined;
  async function cameras() {
    const images = [];
    for (const name of names) {
      study.select(name);
      await draw();
      images.push(await digest(await draw(true)));
    }
    return images;
  }
  function resize(scale) {
    if (canvas.width === 1400 * scale) return;
    canvas.width = copy.width = 1400 * scale;
    canvas.height = copy.height = 1050 * scale;
    renderer.setViewportPixelSize(canvas.width, canvas.height, 4 / 3);
  }
  try {
    scene.bindActiveProbe({ activeProbe: null, activeProbeRevision: scene.activeProbeRevision });
    const before = await cameras();
    for (let block = 0; block < (smoke ? 1 : 6); block++) for (const mode of lightingOrder(roomModes, block)) {
      resize(mode === 'half' ? 0.5 : 1);
      await draw();
      const restore = mode.startsWith('no') && await diagnostic(room, mode);
      try {
        const hash = await digest(await draw(true));
        preview?.add(mode, copy, hash);
        check((hash === before[2]) === (!restore && mode !== 'half'), 'Unexpected output for ' + mode);
        const writes = await counters(device.queue, () => draw());
        renderer.playback.play();
        const trial = await samplePlayback(room, undefined, mode, warmup, frames, extraPasses);
        renderer.playback.stop();
        check(hash === await digest(await draw(true)), 'Changed playback image');
        trials.push({ block, hash, size: [canvas.width, canvas.height], writes, ...trial });
      } finally {
        if (restore) restore();
      }
    }
    resize(1);
    const after = await cameras();
    check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed history');
    return { before, after, warmup, frames, trials, preview: preview?.finish(),
      adapter: device.adapterInfo.architecture };
  } finally {
    await room.close();
  }
};
