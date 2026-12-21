/* global GPURenderPassEncoder, GPUComputePassEncoder, document, GPUShaderStage, performance, structuredClone */
import { vec4 } from 'wgpu-matrix';
import { check, settle } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import Renderer from '../../src/Renderer/Renderer';
import { store } from '../../src/State/store';
import { CameraGuide } from '../../src/Scene/cameraGuide';
import { capture, verifyCapture } from './probe-capture.mjs';
import { display } from './diffuse-reference.mjs';
import { close } from './diffuse-pass.mjs';
import { materialLab } from './material-lab.mjs';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';

// Compare the same warmed view with and without a published local cube.
// The rest of the renderer still uploads camera data and draws the scene.
async function frameWork(renderer) {
  const device = gpu.device;
  const counts = {};
  const restore = [];
  function observe(owner, methods) {
    for (const method of methods) {
      const original = owner[method];
      counts[method] = 0;
      owner[method] = function(...args) {
        counts[method]++;
        return original.apply(this, args);
      };
      restore.push(() => { owner[method] = original; });
    }
  }
  try {
    observe(GPURenderPassEncoder.prototype, ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect']);
    observe(GPUComputePassEncoder.prototype, ['dispatchWorkgroups', 'dispatchWorkgroupsIndirect']);
    observe(device.queue, ['writeBuffer', 'writeTexture', 'copyExternalImageToTexture']);
    observe(device, ['createTexture', 'createBuffer', 'createSampler', 'createBindGroup', 'createBindGroupLayout',
      'createPipelineLayout', 'createShaderModule', 'createRenderPipeline', 'createRenderPipelineAsync',
      'createComputePipeline', 'createComputePipelineAsync']);
    for (let i = 0; i < 3; i++) await renderer.drawScene(0);
    check(counts.draw && counts.writeBuffer, 'Frame counters were not attached');
    return counts;
  } finally {
    for (const reset of restore) reset();
  }
}

function material(id, rgb, alpha, blendMode = 'Alpha') {
  const descriptor = structuredClone(litDescriptor);
  const display = descriptor.graphDescriptor.fragment.nodes[0];
  Object.assign(display.settings, { lit: false, blendMode, transparent: alpha < 1, depthWriteEnabled: alpha === 1 });
  // The additive patch should cover the sample once, even on a closed mesh.
  if (blendMode === 'Additive') display.settings.cullMode = 'back';
  display.portValues[0].value = [...rgb, alpha];
  display.portValues[1].value = alpha;
  shaderManager.shaders.set(id, { id, descriptor });
  materialManager.materialItems.set(id, new MaterialItem(materialManager, { id, shaderId: id, name: 'Test',
    properties: [] }));
}

export async function verifyComposition(binding, set, fill) {
  const renderer = store.mainView = await Renderer.create(false);
  await verifyCapture(renderer, binding, set);
  const canvas = document.createElement('canvas');
  const copy = document.createElement('canvas');
  const width = canvas.width = copy.width = 320;
  const height = canvas.height = copy.height = 200;
  const ctx = copy.getContext('2d', { willReadFrequently: true, colorSpace: 'display-p3' });
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(width, height);
  renderer.environment = { binding, flush() {} };
  const lab = materialLab(renderer, gpu.device, 'standard');
  const camera = renderer.previewCamera;
  renderer.playback = { outputCameraRuntime: camera };
  const [sphere] = lab.nodes;
  let submitted;
  const stop = renderer.addFrameListener(frame => { submitted = frame; });
  async function draw(brightness) {
    set(brightness, 0.0625);
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, width, height, { colorSpace: 'display-p3' }).data;
  }
  const pixel = (data, x, y) => {
    const i = (width * y + x) * 4;
    return data.slice(i, i + 3);
  };
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const guide = () => {
    const paths = new CameraGuide().project(camera, submitted);
    check(Object.values(paths).some(Boolean), 'Empty camera guide fixture');
    return JSON.stringify(paths);
  };
  function pick(x, y) {
    const point = z => {
      const p = vec4.transformMat4([2 * x / width - 1, 1 - 2 * y / height, z, 1], submitted.inverseViewProjection);
      return vec4.divScalar(p, p[3]);
    };
    const origin = point(0);
    return lab.root.renderNode.modelHitTest(origin, vec4.subtract(point(1), origin))?.node;
  }
  try {
    const deadline = performance.now() + 30000;
    while (lab.nodes.some(n => n.meshLoading || !(n.meshDrawable || n.cubeDrawable))) {
      check(performance.now() < deadline, sphere.scene.treeError || 'Background fixture timeout');
      await settle();
    }
    sphere.meshDrawable.material.updateProperty(GPUShaderStage.FRAGMENT, 'clearCoat', 1);
    renderer.viewMode = 'output';
    await draw(-1);
    renderer.viewMode = 'scene';
    renderer.matchEditorView(renderer.sceneView);
    for (const mode of ['scene', 'output']) {
      renderer.viewMode = mode;
      const hidden = await draw(-1);
      const paths = guide();
      const shown = await draw(1);
      check(guide() === paths && submitted.valid, 'Guide projection changed');
      check(pixel(hidden, 0, 0)[0] === 0 && pixel(shown, 0, 0)[0] === 255, 'Missing sky in ' + mode);
      // All pixels, including silhouettes, are either unchanged or clear black turning white.
      for (let i = 0; i < shown.length; i += 4) {
        if (hidden[i] === shown[i] && hidden[i + 1] === shown[i + 1] && hidden[i + 2] === shown[i + 2]) continue;
        check(hidden[i] + hidden[i + 1] + hidden[i + 2] === 0 && shown[i] + shown[i + 1] + shown[i + 2] === 765,
          'Opaque edge changed at ' + i / 4);
      }
      for (const [x, y] of [[65, 88], [128, 88], [192, 88], [255, 88], [132, 145], [188, 145]]) {
        const rgb = pixel(shown, x, y);
        check(same(rgb, pixel(hidden, x, y)) && rgb.some(v => v > 0), 'Missing surface ' + [mode, x, y]);
      }
      check(pick(65, 88) === sphere.renderNode && !pick(5, 5), 'Geometry or sky picking');
      renderer.setOutlineMesh(sphere.renderNode);
      const selected = await draw(1);
      check(same(selected, shown) === (mode === 'output'), 'Selection outline in ' + mode);
      renderer.setOutlineMesh(null);
    }
    renderer.viewMode = 'scene';
    for (const flag of ['previewCheckerboard', 'showShadowCascades', 'debugView']) {
      renderer[flag] = true;
      const hidden = await draw(-1);
      check(same(hidden, await draw(1)), 'Background leaked into ' + flag);
      renderer[flag] = false;
    }

    material(30, [1, 0, 0], 0.5);
    const emitter = lab.add('Transparent particle', { Transform: {}, ParticleSystem: {
      emissions: { rate: 0, bursts: [{ time: 0, count: { value: [1, 1] }, cycles: 1, probability: 1 }] },
      shape: { type: 'Box' }, renderer: { enabled: true, materialId: 30 },
    } });
    renderer.scene.updateTransforms();
    const system = emitter.particleSystem;
    await system.update(0, 0, renderer.view);
    const [particle] = system.particles.values();
    particle.position.set([0, 1.25, 0, 1]);
    particle.startSize.fill(0.6);
    particle.startColor.fill(1);
    await system.present(renderer.view);
    for (const mode of ['scene', 'output']) {
      renderer.viewMode = mode;
      const dark = pixel(await draw(0), 160, 36);
      const bright = pixel(await draw(1), 160, 36);
      check(dark[0] > 80 && dark[1] < 10 && bright[0] > 240 && bright[1] > 80 && bright[1] < 180,
        'Particle blend in ' + mode + ' ' + dark + ' / ' + bright);
    }

    // A half-gray additive shader over 18% gray adds decoded radiance, independent of alpha.
    material(32, [0.5, 0.5, 0.5], 0.5, 'Additive');
    const additive = lab.add('Additive', { Transform: { translate: [-1.5, 1.25, 0], scale: [0.2, 0.2, 0.2] },
      Cube: { materialId: 32, castShadows: false } });
    while (additive.meshLoading || !additive.cubeDrawable) {
      check(performance.now() < deadline, 'Additive fixture timeout');
      await settle();
    }
    const legacy = await draw(1);
    camera.colorPipeline = 'Linear HDR';
    const hdr = await draw(1);
    // The red particle leaves half the white sky in green and blue. Half linear white encodes to 188.
    const blended = pixel(hdr, 160, 36);
    check(Math.abs(blended[1] - 188) <= 2 && Math.abs(blended[2] - 188) <= 2, 'Linear alpha blend ' + blended);
    const gray = await draw(0.18);
    const sum = 0.18 + ((0.5 + 0.055) / 1.055) ** 2.4;
    const expected = Math.round(255 * (1.055 * sum ** (1 / 2.4) - 0.055));
    const added = pixel(gray, 83, 36);
    check(added.every(c => Math.abs(c - expected) <= 1), 'Additive linear blend ' + added);
    check(pixel(gray, 0, 0).every(c => Math.abs(c - 118) <= 1), 'Single display transfer');
    for (const [ev, sky] of [[-2, 1], [-2, 4], [2, 0.18], [-0.5, 0.18], [-16, 16], [16, 1 / 65536]]) {
      camera.exposureEV = ev;
      const actual = pixel(await draw(sky), 0, 0);
      const code = Math.round(255 * display(Array(3).fill(sky * 2 ** ev))[0]);
      check(actual.every(c => Math.abs(c - code) <= 1), 'Exposure ' + ev + ' expected ' + code + ', got ' + actual);
    }
    camera.toneMapping = 'Reinhard Shoulder';
    // Independent reference using a translated and rescaled Reinhard curve.
    for (const rgb of [0, 0.0031308, 0.18, 0.499, 0.5, 0.501, 1, 4, 16, 65504].map(x => [x, x, x])
      .concat([[4, 0, 0], [0, 4, 0], [0, 0, 4], [4, 1, 0.25]])) {
      fill(Array(6).fill(rgb));
      for (const ev of [-2, 0, 2, 16]) {
        camera.exposureEV = ev;
        const data = await draw(1);
        const peak = Math.max(...rgb) * 2 ** ev;
        const above = Math.max(0, peak - 0.5);
        const mapped = Math.min(peak, 0.5) + above / (1 + 2 * above);
        const reference = display(rgb.map(x => peak ? x * 2 ** ev * mapped / peak : 0));
        check(data[3] === 255 && reference.every((c, i) => Math.abs(Math.round(255 * c) - data[i]) <= 1),
          'Tone mapping ' + rgb + ' at ' + ev + ' EV, got ' + pixel(data, 0, 0));
      }
    }
    fill(Array(6).fill([1, 1, 1]));
    camera.exposureEV = 0;
    const mapped = await draw(1);
    // Unit-luminance 3000 K fixture in linear sRGB. Compare directly to
    // achromatic reference patches, independently of the adaptation code.
    const warm = [1.7666749, 0.84552866, 0.27261518];
    camera.whiteBalanceK = 3000;
    for (const [mode, ev, value, expected] of [
      ['None', 0, 0.18, 118], ['None', -2, 1, 137], ['Reinhard Shoulder', 0, 1, 225],
      ['Reinhard Shoulder', 2, 1, 248],
    ]) {
      camera.toneMapping = mode;
      camera.exposureEV = ev;
      fill(Array(6).fill(warm.map(x => x * value)));
      const gray = pixel(await draw(1), 0, 0);
      check(gray.every(c => Math.abs(c - expected) <= 1), '3000 K gray ' + mode + ' ' + ev + ' EV ' + gray);
    }
    camera.exposureEV = 0;
    const balanced = await draw(1);
    renderer.viewMode = 'camera';
    check(same(balanced, await draw(1)), 'Camera preview ignored white balance');
    renderer.viewMode = 'output';
    fill(Array(6).fill([1, 1, 1]));
    camera.whiteBalanceK = 6500;
    for (const tint of [-100, 100]) {
      camera.tint = tint;
      const [r, g, b] = pixel(await draw(0.18), 0, 0);
      check((r - g) * tint > 0 && (b - g) * tint > 0, 'Unexpected tint direction ' + tint);
      for (const k of [2000, 12000]) {
        camera.whiteBalanceK = k;
        const result = await draw(16);
        check(result[3] === 255 && Math.max(...pixel(result, 0, 0)) > 200, 'Extreme white balance ' + k);
      }
      camera.whiteBalanceK = 6500;
    }
    camera.tint = 0;
    check(same(mapped, await draw(1)), 'Neutral settings did not restore the original frame');
    renderer.viewMode = 'camera';
    check(same(mapped, await draw(1)), 'Preview ignored tone mapping');
    camera.whiteBalanceK = 3000;
    camera.tint = 40;
    renderer.viewMode = 'scene';
    check(same(legacy, await draw(1)), 'Tone mapping leaked into Scene');
    renderer.viewMode = 'output';
    camera.toneMapping = 'None';
    camera.whiteBalanceK = 6500;
    camera.tint = 0;
    check(same(hdr, await draw(1)), 'Disabling tone mapping changed the HDR image');
    camera.exposureEV = -2;
    const dim = await draw(1);
    check(!same(dim, hdr), 'Missing exposure change');
    renderer.viewMode = 'camera';
    check(same(dim, await draw(1)), 'Preview ignored exposure');
    camera.exposureEV = 0;
    check(same(hdr, await draw(1)), 'Camera preview missed the selected pipeline');
    renderer.viewMode = 'scene';
    check(same(legacy, await draw(1)), 'Output pipeline leaked into Scene');
    renderer.viewMode = 'output';
    camera.colorPipeline = 'Legacy';
    camera.exposureEV = 2;
    camera.whiteBalanceK = 3000;
    camera.tint = -25;
    check(same(legacy, await draw(1)), 'Legacy applied camera processing');
    camera.whiteBalanceK = 6500;
    camera.tint = 0;
    camera.exposureEV = 0;
    material(31, [6, 6, 6], 1);
    const glow = lab.add('Glow', { Transform: { translate: [1.5, 1.25, 0], scale: [0.2, 0.2, 0.2] },
      Cube: { materialId: 31, castShadows: false } });
    while (glow.meshLoading || !glow.cubeDrawable) {
      check(performance.now() < deadline, 'Glow fixture timeout');
      await settle();
    }
    for (const mode of ['scene', 'output']) {
      renderer.viewMode = mode;
      const dark = await draw(0);
      const sky = await draw(0.02);
      // Find the unsaturated falloff outside the luminous cube, independent
      // of kernel radius. In clear pixels only the background should be added.
      const background = pixel(sky, 0, 0)[0];
      let halo = 0;
      for (let x = 246; x < width; x++) {
        const value = pixel(dark, x, 36)[0];
        if (value > 2 && value < 200) {
          check(Math.abs(pixel(sky, x, 36)[0] - value - background) <= 2, 'Incorrect bloom composite');
          halo++;
        }
      }
      check(halo && background > 0 && background < 50, 'Missing bloom falloff in ' + mode);
    }
    camera.colorPipeline = 'Linear HDR';
    const linearGlow = await draw(0.18);
    check(Math.abs(pixel(linearGlow, 0, 0)[0] - 118) <= 1, 'Missing display transfer with bloom');
    check(pixel(linearGlow, 246, 36)[0] > 118, 'Missing linear bloom halo');
    camera.exposureEV = -2;
    const dimGlow = await draw(0.18);
    // Only use the unsaturated halo. Clipped white loses the original radiance.
    let samples = 0;
    for (let x = 246; x < width; x++) {
      const code = pixel(linearGlow, x, 36)[0];
      if (code < 130 || code >= 254) continue;
      const linear = ((code / 255 + 0.055) / 1.055) ** 2.4;
      const expected = 255 * display(Array(3).fill(linear / 4))[0];
      check(Math.abs(pixel(dimGlow, x, 36)[0] - expected) <= 2, 'Exposure after bloom at ' + x);
      samples++;
    }
    check(samples > 0, 'Missing unsaturated linear bloom');
    camera.toneMapping = 'Reinhard Shoulder';
    const mappedGlow = await draw(4);
    check(Math.abs(pixel(mappedGlow, 0, 0)[0] - 225) <= 1 && pixel(mappedGlow, 246, 36)[0] > 225,
      'Tone mapping with bloom');
    camera.whiteBalanceK = 3000;
    const balancedGlow = await draw(4);
    check(pixel(balancedGlow, 246, 36)[2] > pixel(balancedGlow, 246, 36)[0], 'Bloom missed white balance');
    const hdrProbe = await capture(renderer, [0, 1.25, 2]);
    camera.exposureMode = 'Automatic';
    const automatic = await draw(4);
    check(!same(automatic, balancedGlow), 'Automatic exposure bypassed the bloom composite');
    const meteredProbe = await capture(renderer, [0, 1.25, 2]);
    check(same(hdrProbe.bytes, meteredProbe.bytes), 'Metering affected probe texels');
    check(same(automatic, await draw(4)), 'Probe capture changed exposure history');
    camera.exposureMode = 'Manual';
    check(same(balancedGlow, await draw(4)), 'Manual exposure did not restore the bloom composite');
    camera.colorPipeline = 'Legacy';
    const baseline = await draw(1);
    const paths = guide();
    const previous = submitted;
    const time = renderer.timeBuffer[0];
    const probe = await capture(renderer, [0, 1.25, 2]);
    for (let face = 0; face < 6; face++) check(same(hdrProbe(face), probe(face)), 'Camera altered probe ' + face);
    close(probe(5), [0.0625, 0.0625, 0.0625, 1], 'Excluded particle');
    close(probe(5, 32, 128), [0.0625, 0.0625, 0.0625, 1], 'Excluded forward glow');
    check(previous === submitted && paths === guide() && renderer.timeBuffer[0] === time &&
      canvas.width === width && canvas.height === height && pick(65, 88) === sphere.renderNode,
    'Probe affected viewport');
    check(same(baseline, await draw(1)), 'Output changed after capture');
    const near = await capture(renderer, [-0.55, -0.88, 0.04]);
    const far = await capture(renderer, [-0.55, -0.88, 0.12]);
    close(near(5), probe(5), 'Near plane');
    check(!same(far(5), near(5)), 'Missing opaque cube beyond near plane');

    const controls = {};
    for (const mode of ['camera', 'scene', 'output']) {
      renderer.viewMode = mode;
      const pixels = await draw(1);
      controls[mode] = { pixels, work: await frameWork(renderer) };
    }
    const box = { enabled: true, sizeX: 8, sizeY: 8, sizeZ: 8, intensity: 8, fadeDistance: 0.5 };
    await renderer.refreshProbe([0, 1.25, 2], () => true, box);
    const captured = renderer.probeBinding;
    for (const mode of ['camera', 'output', 'scene']) {
      renderer.viewMode = mode;
      const local = await draw(1);
      const { pixels, work } = controls[mode];
      check(same(pixels, local) === (mode === 'camera'), 'Incorrect local lighting in ' + mode);
      const actual = await frameWork(renderer);
      for (const key in work) {
        check(actual[key] === work[key], mode + ' steady ' + key + ': ' + actual[key] + ' vs ' + work[key]);
      }
      check(renderer.probeBinding === captured, 'Switching views lost the capture');
    }
    for (const flag of ['previewCheckerboard', 'showShadowCascades', 'debugView']) {
      renderer[flag] = true;
      const preview = await draw(1);
      renderer.updateProbeSettings({ ...box, enabled: false });
      check(same(preview, await draw(1)), 'Local lighting leaked into ' + flag);
      renderer.updateProbeSettings(box);
      renderer[flag] = false;
    }
    for (const mode of ['output', 'scene']) {
      renderer.viewMode = mode;
      renderer.updateProbeSettings({ ...box, enabled: false });
      const control = await draw(1);
      renderer.updateProbeSettings(box);
      const local = await draw(1);
      check(!same(control, local), 'Missing reflections in ' + mode);
      check(same(pixel(control, 0, 0), pixel(local, 0, 0)), 'Probe changed the background');
      check(same(local, await draw(1)), 'Unstable reflections in ' + mode);
      renderer.updateProbeSettings({ ...box, sizeZ: 0.1 });
      check(same(control, await draw(1)), 'Outside box fallback in ' + mode);
      check(renderer.probeBinding === captured, 'View or box edit replaced the probe');
    }
    renderer.viewMode = 'output';
    renderer.clearProbe();
    check(same(baseline, await draw(1)), 'Release did not restore Output');
  } finally {
    stop();
    lab.dispose();
    renderer.clearCanvas(canvas);
  }
}
