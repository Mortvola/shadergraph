/* global window, performance, GPUShaderModule */
import { vec4 } from 'wgpu-matrix';
import { check } from '../inspector/input.mjs';
import { counters } from './render-counters.mjs';
import { names } from './room-fixture.mjs';
import './reflection-review.mjs';

// Original 1400x1050 Output pixels. These rectangles are inspection patches,
// not semantic masks. Use the full-frame difference for other camera poses.
const regions = {
  0: { piano: [460, 357, 375, 62], bench: [608, 568, 199, 34], leather: [1170, 440, 102, 62] },
  1: { tabletop: [600, 688, 80, 62] },
  2: { tabletop: [878, 651, 149, 58], leather: [414, 395, 126, 53], bench: [612, 782, 82, 59] },
};

function difference(a, b, [x, y, width, height] = [0, 0, 1400, 1050]) {
  let changed = 0, strong = 0, peak = 0, energy = 0;
  for (let j = y; j < y + height; j++) {
    for (let i = (j * 1400 + x) * 4, end = i + width * 4; i < end; i += 4) {
      const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (delta) changed++;
      if (delta >= 8) strong++;
      peak = Math.max(peak, delta);
      energy += delta;
    }
  }
  return { changed, strong, peak, mean: +(energy / (width * height)).toFixed(4) };
}

// Count only targets created by the experiment. The shared G-buffer belongs
// to the renderer and is rebuilt independently on resize.
function trackTargets(device) {
  const original = device.createTexture;
  let live = 0, peak = 0;
  device.createTexture = function(desc) {
    const texture = original.call(this, desc);
    if (desc.label?.startsWith('Planar ') || desc.label === 'SSR linear source') {
      const bytes = texture.width * texture.height * ({ depth24plus: 4, rgba16float: 8, rgba32float: 16 }[desc.format]);
      live += bytes;
      peak = Math.max(peak, live);
      const destroy = texture.destroy;
      texture.destroy = function() {
        live -= bytes;
        this.destroy = destroy;
        destroy.call(this);
      };
    }
    return texture;
  };
  return { live: () => live, peak: () => peak, restore() { device.createTexture = original; } };
}

// Run outside timed playback. Pipeline creation can overlap, so report wall
// time and each wait separately rather than adding individual durations.
async function profileInstall(device, install, samples) {
  const start = performance.now();
  const pipelines = device.createRenderPipelineAsync;
  const info = GPUShaderModule.prototype.getCompilationInfo;
  const profile = { compilationMs: [], pipelines: [] };
  const elapsed = begin => +(performance.now() - begin).toFixed(2);
  GPUShaderModule.prototype.getCompilationInfo = async function() {
    const begin = performance.now();
    const messages = await info.call(this);
    profile.compilationMs.push(elapsed(begin));
    return messages;
  };
  device.createRenderPipelineAsync = async function(desc) {
    const begin = performance.now();
    const record = { label: desc.label };
    profile.pipelines.push(record);
    const pipeline = await pipelines.call(this, desc);
    record.ms = elapsed(begin);
    return pipeline;
  };
  try {
    const effect = await install();
    profile.totalMs = elapsed(start);
    samples.push(profile);
    return effect;
  } finally {
    device.createRenderPipelineAsync = pipelines;
    GPUShaderModule.prototype.getCompilationInfo = info;
  }
}

window.reflectionVisuals = async mode => {
  const setup = await window.reflectionSetup(mode);
  const { renderer, device, study, canvas, draw, install, table, move, close, ctx } = setup;
  const mirror = mode === 'mirror';
  const images = window.reviewFrames = {};
  const measurements = {};
  const preparation = [];
  const targets = trackTargets(device);
  let effect;
  const select = enabled => {
    if (mirror) renderer.planar = enabled ? effect : undefined;
    else effect.select(enabled ? 'combined' : 'off');
  };
  const pixels = () => ctx.getImageData(0, 0, 1400, 1050).data;
  const pair = async (key, index) => {
    select(false);
    await draw('pixels');
    const off = pixels();
    images[key + '-off'] = ctx.canvas.toDataURL('image/webp', 0.97);
    select(true);
    const before = effect.frames ?? effect.captures;
    await draw('pixels');
    const on = pixels();
    images[key + '-on'] = ctx.canvas.toDataURL('image/webp', 0.97);
    const passes = (effect.frames ?? effect.captures) - before;
    const result = measurements[key] = { passes, ...difference(off, on) };
    const diff = ctx.createImageData(1400, 1050);
    for (let i = 0; i < on.length; i++) diff.data[i] = i % 4 === 3 ? 255 : 8 * Math.abs(off[i] - on[i]);
    ctx.putImageData(diff, 0, 0);
    images[key + '-difference'] = ctx.canvas.toDataURL('image/webp', 0.97);
    if (index !== undefined) {
      for (const [name, rect] of Object.entries(regions[index])) result[name] = difference(off, on, rect);
    }
    if (!passes) check(mirror && !result.changed, 'Unexpected bypass ' + key);
    if (mirror && index !== undefined) check(passes === Number(index === 2), 'Mirror visibility ' + key);
    if (!mirror) {
      effect.select('confidence');
      await draw('pixels');
      images[key + '-confidence'] = ctx.canvas.toDataURL('image/webp', 0.97);
      const confidence = pixels();
      let nonzero = 0, zeroChanged = 0;
      for (let i = 0; i < confidence.length; i += 4) {
        if (confidence[i]) nonzero++;
        else if (on[i] !== off[i] || on[i + 1] !== off[i + 1] || on[i + 2] !== off[i + 2]) zeroChanged++;
      }
      result.nonzero = nonzero;
      result.zeroChanged = zeroChanged;
      select(true);
    }
    return on;
  };
  try {
    effect = await profileInstall(device, install, preparation);
    const allocated = targets.live();
    check(allocated === (mirror ? 192 * 240 * 52 : 700 * 525 * 8), 'Target allocation ' + allocated);
    const centers = [];
    const bowl = study.nodes.find(n => n.sceneObject.name.get() === 'Frosted bowl');
    for (const [i, name] of names.entries()) {
      study.select(name);
      const { translate: [x, y, z], rotate } = study.cameras[i];
      const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      try {
        for (let step = -3; step <= 3; step++) {
          check(pose.update([x + step * 0.06, y, z], rotate), 'Lost camera preview');
          const key = i + '-' + step;
          const image = await pair(key, step === 0 ? i : undefined);
          if (!step) centers.push(image);
          if (bowl) {
            const center = bowl.renderNode.transform.subarray(12);
            const [a, b, , w] = vec4.transformMat4(center, renderer.sceneView.viewProjection);
            measurements[key].fixture = [Math.round(700 * (1 + a / w)), Math.round(525 * (1 - b / w))];
          }
        }
      } finally {
        pose.release();
      }
    }
    // Cut directly between disjoint cameras with the effect enabled.
    for (const i of [0, 2]) {
      study.select(names[i]);
      await draw('pixels');
      check(!difference(centers[i], pixels()).changed, 'Stale frame after camera cut');
    }
    const tablePose = table.beginPosePreview();
    try {
      move(tablePose, 30);
      await pair('moving');
      for (const enabled of [false, true]) {
        select(enabled);
        move(tablePose, 0);
        await draw();
        move(tablePose, 30);
        measurements.moving[enabled ? 'onWrites' : 'offWrites'] = await counters(device.queue, draw);
      }
    } finally {
      tablePose.release();
    }
    const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
    try {
      const { translate: [x, y, z], rotate } = study.cameras[2];
      if (!mirror && mode !== 'hdr') {
        // The fixture geometry has no shadow casters. Its light is a sibling.
        // Keep the light and any already captured probe fixed. Only the top
        // 300 rows can see the fixture directly along this pitch sweep.
        const fixture = bowl.parent;
        check(fixture.sceneObject.id === 224704 && fixture.renderNode.enabled, 'Unexpected fixture');
        measurements.fixtureExit = [];
        for (const pitch of [-0.2, -0.12, -0.08, -0.06, -0.04, -0.02, 0]) {
          const angles = [rotate[0] + pitch, rotate[1], rotate[2]];
          check(pose.update([x, y, z], angles), 'Lost fixture pose');
          const sample = async enabled => {
            select(enabled);
            await draw('pixels');
            const lit = pixels();
            fixture.renderNode.enabled = false;
            try {
              await draw('pixels');
              const hidden = pixels();
              return { direct: difference(lit, hidden, [0, 0, 1400, 300]).changed,
                lower: difference(lit, hidden, [0, 300, 1400, 750]) };
            } finally {
              fixture.renderNode.enabled = true;
            }
          };
          const control = await sample(false);
          const live = await sample(true);
          check(!control.lower.changed, 'Direct fixture escaped upper strip');
          if (!control.direct) check(!live.lower.changed, 'Off-screen fixture leaked');
          measurements.fixtureExit.push({ pitch, visible: control.direct, ...live.lower });
        }
        check(measurements.fixtureExit[0].visible && !measurements.fixtureExit.at(-1).visible, 'No fixture exit');
      }
      for (const dx of [0.75, 1.35, 1.95]) {
        check(pose.update([x + dx, y, z], rotate), 'Lost lateral pose');
        await pair('exit-' + dx);
      }
      if (mirror) check(!measurements['exit-1.95'].passes, 'Mirror remained visible');
      check(pose.update([1.54, 1.43, 1.08], [0, Math.PI / 2, 0]), 'Lost opening pose');
      await pair('opening');
    } finally {
      pose.release();
    }
    await draw('pixels');
    check(!difference(centers[2], pixels()).changed, 'Failed to restore entrance');
    const resize = [];
    for (const [width, height] of [[700, 525], [1400, 1050]]) {
      const start = performance.now();
      canvas.width = width;
      canvas.height = height;
      renderer.setViewportPixelSize(width, height, 4 / 3);
      const count = effect.frames ?? effect.captures;
      await draw();
      check((effect.frames ?? effect.captures) === count, 'Old effect survived resize');
      effect.dispose();
      check(!targets.live(), 'Retained old targets');
      effect = await profileInstall(device, install, preparation);
      await draw(width === 1400 && 'pixels');
      check((effect.frames ?? effect.captures) === 1, 'Missing resized view');
      resize.push({ width, height, bytes: targets.live(), ms: +(performance.now() - start).toFixed(2) });
    }
    check(!difference(centers[2], pixels()).changed, 'Resize changed entrance');
    effect.dispose();
    effect = undefined;
    check(!targets.live(), 'Leaked targets');
    return { keys: Object.keys(images), measurements, preparation, resize,
      peakBytes: targets.peak(), released: !targets.live() };
  } finally {
    effect?.dispose();
    targets.restore();
    await close();
  }
};
