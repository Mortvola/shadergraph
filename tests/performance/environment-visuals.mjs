/* global document, window, performance, Response, setTimeout */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { captureRoomMotion, createViewport, names, room, waitForMeshes } from './room-fixture.mjs';
import { difference, regions } from './room-pixels.mjs';

async function openStudy(renderer, pbr, start) {
  // Project 20 only. Substitute the interior finish in the browser response.
  const fetch = window.fetch;
  const targets = new Set([657, 659, 661, 662, 664, 665]);
  const changed = new Set();
  const property = (name, value, dataType = 'float') => ({
    name, propertyId: name, builtin: false, value: { dataType, value },
  });
  if (pbr) window.fetch = async (url, options) => {
    const id = Number(/^\/api\/materials\/(\d+)$/.exec(url)?.[1]);
    const response = await fetch(url, options);
    if (!targets.has(id)) return response;
    const material = await response.json();
    check(material.shaderId === 48, 'Expected legacy Lit');
    const surface = material.properties.find(p => p.name === 'Surface').value.value;
    changed.add(id);
    return Response.json({ ...material, shaderId: 50, properties: [
      property('Surface', surface, 'texture2D'), property('Gain', 4),
      property('Metallic', 0), property('Roughness', id === 657 ? 0.28 : 0.42),
    ] });
  };
  try {
    const study = await room(renderer, 20, 259, 1205);
    await waitForMeshes(study.nodes, start);
    if (pbr) check(changed.size === targets.size, 'Missing diagnostic materials ' + [...changed]);
    return study;
  } finally {
    window.fetch = fetch;
  }
}

window.environmentVisuals = async pbr => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  const start = performance.now();
  const study = await openStudy(renderer, pbr, start);
  const env = renderer.environment;
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const images = window.environmentImages = {};
  const settings = { enabled: true, sizeX: 3.7084, sizeY: 2.8194, sizeZ: 4.8387, intensity: 1, fadeDistance: 0.15 };
  const refresh = async () => {
    renderer.scene.updateTransforms();
    await renderer.refreshProbe([0, 1.4097, 0.70935], () => true, settings);
    check(renderer.probeBinding, 'Probe capture failed');
  };
  const draw = async key => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    if (key) images[key] = copy.toDataURL('image/webp', 0.97);
    return pixels;
  };
  const comparisons = {};
  function compare(key, a, b, i) {
    const result = comparisons[key] = difference(a, b);
    for (const [name, rect] of Object.entries(regions[i] ?? {})) result[name] = difference(a, b, rect);
    return result;
  }
  try {
    while (!env?.binding) {
      check(performance.now() - start < 30000, 'Missing HDR');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    check(env.intensity === 0 && env.rotation === Math.PI / 4 && !renderer.probeBinding, 'Unexpected baseline');
    const saved = await draw();
    const global = new Map();
    for (const [i, name] of names.entries()) {
      study.select(name);
      const capture = async key => {
        const center = key.includes('_') ? undefined : i;
        const base = await draw('global-' + key);
        global.set(key, base);
        env.intensity = 0.12;
        const hdr = await draw('hdr-' + key);
        env.rotation = 3 * Math.PI / 4;
        const rotated = await draw('rotated-' + key);
        check(compare('rotation-' + key, hdr, rotated, center).changed, 'No rotation response');
        compare('gain-' + key, base, hdr, center);
        env.intensity = 0;
        if (center !== undefined) check(!difference(base, await draw()).changed, 'Rotation at zero changed output');
        env.rotation = Math.PI / 4;
      };
      await capture(String(i + 1));
      await captureRoomMotion(study, i, String(i + 1), capture);
    }
    await draw();
    await refresh();
    for (const [i, name] of names.entries()) {
      study.select(name);
      const capture = async key => {
        const local = await draw('local-' + key);
        check(compare('probe-' + key, global.get(key), local, key.includes('_') ? undefined : i).changed,
          'Missing probe response');
      };
      const key = String(i + 1);
      await capture(key);
      await captureRoomMotion(study, i, key, capture);
      renderer.updateProbeSettings({ ...settings, enabled: false });
      check(!difference(global.get(key), await draw()).changed, 'Disabled probe changed output');
      renderer.updateProbeSettings(settings);
    }
    const fixtureExit = [];
    if (!pbr) {
      const fixture = study.nodes.find(n => n.sceneObject.name.get() === 'Frosted bowl').parent.renderNode;
      check(fixture.enabled, 'Missing fixture');
      const { translate, rotate } = study.cameras[2];
      const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      try {
        for (const pitch of [-0.2, -0.12, -0.08, -0.06, -0.04, -0.02, 0]) {
          check(pose.update(translate, [rotate[0] + pitch, rotate[1], rotate[2]]), 'Lost fixture pose');
          const lit = await draw();
          fixture.enabled = false;
          const hidden = await draw();
          fixture.enabled = true;
          const visible = difference(lit, hidden, [0, 0, 1400, 300]).changed;
          check(!difference(lit, hidden, [0, 300, 1400, 750]).changed, 'Stale probe changed');
          renderer.updateProbeSettings({ ...settings, enabled: false });
          const response = difference(lit, await draw(), [0, 300, 1400, 750]);
          renderer.updateProbeSettings(settings);
          fixtureExit.push({ pitch, visible, response });
        }
        check(fixtureExit[0].visible && !fixtureExit.at(-1).visible, 'Fixture did not leave frame');
      } finally {
        fixture.enabled = true;
        pose.release();
      }
      const lit = await draw();
      fixture.enabled = false;
      try {
        await refresh();
      } finally {
        fixture.enabled = true;
      }
      compare('recapture-3', lit, await draw('hidden-3'), 2);
    }
    renderer.clearProbe();
    study.select(names[0]);
    check(!difference(saved, await draw()).changed, 'Saved frame failed to restore');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { keys: Object.keys(images), comparisons, fixtureExit, cameras: study.cameras,
      adapter: device.adapterInfo.architecture };
  } finally {
    renderer.clearProbe();
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
