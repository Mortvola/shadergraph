/* global window, crypto, document */
import { environmentMemory } from '../../src/Environment/EnvironmentManager';
import { probeSettings } from '../../src/Scene/SceneProbeRuntime';
import { check } from '../inspector/input.mjs';
import { names } from './room-fixture.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import { displayPixels } from './calibration-room.mjs';
import { measure, regions, round, sampleRegions } from './calibration-metrics.mjs';
import { tableSignal } from './table-signal.mjs';
import { gpuSamples } from './frame-times.mjs';
import { measureRefresh } from './probe-timing.mjs';

const digest = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data)).toHex();
const imageHash = async draw => digest(Uint8Array.fromBase64((await draw(true)).split(',')[1]));

function contribution(off, on) {
  let pixels = 0, sum = 0;
  for (let i = 0; i < on.length; i += 4) {
    const delta = Math.max(Math.abs(on[i] - off[i]), Math.abs(on[i + 1] - off[i + 1]),
      Math.abs(on[i + 2] - off[i + 2]));
    if (delta > 0) pixels++;
    sum += delta;
  }
  return { pixels, meanMaxRGB: round(sum / (on.length / 4)) };
}

// Reuse the R8.4 camera poses and tabletop plane, now on the saved copy.
async function views(room) {
  const { renderer, study } = room;
  const frames = [], signals = [];
  const direct = new Map();
  for (const mode of ['off', 'on']) {
    if (mode === 'on') await study.scene.probeRuntime.refresh();
    const binding = renderer.probeBinding;
    check(!!binding === (mode === 'on'), 'Unexpected probe state');
    for (const [i, name] of names.entries()) {
      study.select(name);
      async function read(dx) {
        const { image, metadata } = await captureFrame(room);
        const png = await digest(await image.arrayBuffer());
        const linear = await scenePixels(room);
        const patches = dx ? undefined : sampleRegions(await displayPixels(image, false), linear, regions[i].patches);
        if (i === 2) {
          const signal = tableSignal(linear, metadata, dx);
          if (binding) signals.push(signal.map((v, j) => v - direct.get(dx)[j]));
          else direct.set(dx, signal);
        }
        check(renderer.probeBinding === binding, 'Camera changed binding');
        frames.push({ mode, i, dx, png, patches });
        return metadata.pose;
      }
      const pose = await read(0);
      if (i === 1) continue;
      const preview = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      const { translate, rotate } = study.cameras[i];
      try {
        for (const dx of [-0.035, 0.035]) {
          check(preview.update(translate.map((v, j) => v + dx * pose[j]), rotate), 'Pose failed');
          await read(dx);
        }
      } finally {
        preview.release();
      }
    }
  }
  const mean = a => round(a.reduce((s, v) => s + v, 0) / a.length);
  const [middle, left, right] = signals;
  return { frames, motion: { mean: signals.map(mean), pixels: middle.length,
    difference: mean(left.map((v, j) => Math.abs(v - right[j]))) } };
}

window.probeSurfaceStudy = async () => {
  const room = await openProjectRoom(22, 261);
  const { study, device, renderer, draw, copy } = room;
  const { scene } = study;
  const probe = scene.probeRuntime;
  const box = probeSettings(probe.node.sceneObject.components.ReflectionProbe);
  const table = scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
  try {
    await draw();
    const quality = await views(room);
    const binding = renderer.probeBinding;
    const controls = study.nodes.filter(n => n.isAncestor(table))
      .map(n => (n.meshRuntime ?? n.cubeRuntime).material?.parameter('CoatRoughness')).filter(Boolean);
    check(controls.length, 'No table coat controls');
    const rows = {};
    const sheet = document.createElement('canvas');
    sheet.width = 3 * 400;
    sheet.height = 2 * 260;
    const ctx = sheet.getContext('2d');
    async function tile(index) {
      await draw(true);
      ctx.drawImage(copy, 725, 555, 400, 260, (index % 3) * 400, Math.floor(index / 3) * 260, 400, 260);
    }
    const pixels = async settings => {
      renderer.updateProbeSettings(settings);
      const { image } = await captureFrame(room);
      // Match the Display P3 weights and 8-bit decoding used for the R8.4 patches.
      return displayPixels(image, false);
    };
    async function sample(off, settings, index) {
      const on = await pixels(settings);
      const coverage = contribution(off, on);
      await tile(index);
      const region = regions[2].patches.tableHighlights[0].map(n => Math.round(n * 1400 / 420));
      const patch = image => measure(image, null, 1400, region).Y;
      const directY = patch(off);
      const tableY = patch(on);
      const samples = await gpuSamples(renderer, () => draw(), 15);
      const times = samples.map(s => [s.frameMs, s.passes.find(p => p.name === 'Deferred lighting').ms]);
      return { ...coverage, directY, tableY, times };
    }
    for (const value of [null, 0.1, 0.65]) {
      if (value !== null) for (const handle of controls) handle.value = value;
      const off = await pixels({ ...box, enabled: false });
      if (value === null) await tile(0);
      rows[value ?? 'original'] = await sample(off, box, value === null ? 1 : value === 0.1 ? 4 : 5);
      if (value === null) {
        rows.small = await sample(off, { ...box, sizeX: 1, sizeZ: 1 }, 2);
        rows.large = await sample(off, { ...box, sizeX: 4, sizeZ: 5 }, 3);
      }
      check(renderer.probeBinding === binding, 'Sampling edits recaptured');
    }
    for (const handle of controls) handle.reset();
    renderer.updateProbeSettings(box);
    const restored = await imageHash(draw);
    return { ...quality, rows, box, restored, controls: controls.length,
      image: sheet.toDataURL('image/webp', 0.97), adapter: device.adapterInfo.architecture };
  } finally {
    await room.close();
  }
};

window.probeRefreshStudy = async () => {
  const room = await openProjectRoom(22, 261);
  const { renderer, study, draw, device } = room;
  const { scene } = study;
  const probe = scene.probeRuntime;
  const owner = probe.node;
  const saved = { activeProbe: scene.activeProbe, activeProbeRevision: scene.activeProbeRevision };
  const bind = activeProbe => scene.bindActiveProbe({ ...saved, activeProbe });
  const memory = environmentMemory(device);
  const usage = async () => {
    await memory.waitForRetirement();
    return { ...memory.usage, available: memory.availableResidentBytes };
  };
  const states = {};
  async function sample(name) {
    const hash = await imageHash(draw);
    states[name] = { hash, status: probe.status, reference: scene.activeProbeStatus,
      bound: !!renderer.probeBinding, memory: await usage() };
  }
  async function move(node, dx) {
    const position = [...node.sceneObject.components.Transform.translate.get()];
    const edit = async translate => {
      node.sceneObject.updateComponent('Transform', { translate }, false);
      await draw();
    };
    await edit([position[0] + dx, ...position.slice(1)]);
    return () => edit(position);
  }
  try {
    study.select(names[2]);
    await draw();
    await sample('assigned');
    const refreshes = [];
    for (let i = 0; i < 11; i++) {
      const timing = await measureRefresh(room);
      const memory = await usage();
      refreshes.push({ ...timing, memory, hash: await imageHash(draw) });
    }
    const binding = renderer.probeBinding;
    renderer.playback.play();
    await probe.refresh();
    renderer.playback.pause();
    await probe.refresh();
    renderer.playback.stop();
    check(renderer.probeBinding === binding, 'Playback replaced probe');
    await draw();
    await sample('ready');
    const table = scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
    const restore = await move(table, 0.15);
    await sample('stale');
    check(renderer.probeBinding === binding, 'Lost stale binding');
    await probe.refresh();
    await sample('changed');
    await restore();
    await sample('restoring');
    await probe.refresh();
    await sample('restored');
    const reset = await move(owner, 0.1);
    await sample('displaced');
    await reset();
    await sample('returned');
    await probe.refresh();
    await sample('recaptured');
    bind({ ...saved.activeProbe, nodeId: 2147483646 });
    await probe.refresh();
    await sample('missing');
    bind(saved.activeProbe);
    await draw();
    // Deselect after six faces are submitted but before filtering. The obsolete
    // generation must release both temporary targets and its reservation.
    const encode = renderer.encodeProbeFaces;
    let cancelled = false;
    renderer.encodeProbeFaces = async function(...args) {
      const faces = await encode.apply(this, args);
      bind(null);
      cancelled = true;
      return faces;
    };
    try {
      await probe.refresh();
      check(cancelled, 'Cancellation hook was skipped');
    } finally {
      renderer.encodeProbeFaces = encode;
    }
    await sample('cancelled');
    bind(saved.activeProbe);
    await draw();
    await probe.refresh();
    await sample('recovered');
    bind(null);
    await sample('unassigned');
    bind(saved.activeProbe);
    await sample('reassigned');
    check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed room history');
    return { states, refreshes, adapter: device.adapterInfo.architecture };
  } finally {
    await room.close();
  }
};
