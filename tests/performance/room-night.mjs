/* global document, window, performance, Response */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { captureRoomMotion, createViewport, names, room, waitForMeshes } from './room-fixture.mjs';

const fixture = 'Entrance fixture 3000 K';
const upper = 'Adjoining room above partition';
const passage = 'Adjoining room through passage';
const night = [fixture, upper, passage];
const daylight = ['Afternoon key', 'Window fill', 'Window bounce'];
const bounce = ['Ceiling reflection', 'Hall ceiling reflection', 'Ceiling bounce'];
const entry = ['Hall wall wash', 'Entrance fill'];
const property = (name, value, dataType = 'float') => ({
  name, propertyId: name, builtin: false, value: { dataType, value },
});

window.night = async (mode, motion = false) => {
  const { renderer, canvas } = await createViewport();
  const start = performance.now();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const fetch = window.fetch;
  const targets = { leather: [527, 529, 530, 532, 533], bench: [525], plain: [510, 511, 589] }[mode] ?? [];
  const changed = new Set();
  window.fetch = async (url, options) => {
    const id = Number(/^\/api\/materials\/(\d+)$/.exec(url)?.[1]);
    if (!targets.includes(id)) return fetch(url, options);
    const material = await (await fetch(url, options)).json();
    changed.add(id);
    const source = mode === 'plain' ? await (await fetch('/api/materials/559')).json() : material;
    const surface = source.properties.find(p => p.name === 'Surface').value.value;
    if (mode === 'plain') {
      for (const p of material.properties) if (p.name === 'Surface') p.value.value = surface;
      return Response.json(material);
    }
    check(material.shaderId === 45, 'Expected legacy finish');
    return Response.json({ ...material, shaderId: 47, properties: [
      property('Surface', surface, 'texture2D'), property('Gain', 4), property('Metallic', 0),
      property('Roughness', mode === 'bench' ? 0.28 : 0.42),
    ] });
  };
  const study = await room(renderer, 19, 258, 1205);
  const images = {};
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  const lights = new Map();
  function visit(node) {
    if (node.lightRuntime) lights.set(node.sceneObject.name.get(), node.renderNode);
    node.children.forEach(visit);
  }
  visit(study.scene.root);
  const env = study.scene.environmentRuntime;
  const select = group => {
    for (const [name, node] of lights) node.enabled = group.includes(name);
  };
  async function draw(key) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    images[key] = copy.toDataURL('image/webp', 0.97);
  }
  async function views(key) {
    for (const [i, name] of names.entries()) {
      study.select(name);
      const view = key + '-' + (i + 1);
      await draw(view);
      if (motion && (key === 'global' || key === 'local')) {
        await captureRoomMotion(study, i, view, draw);
      }
    }
  }
  async function inspect(label) {
    study.select(names[2]);
    const camera = study.scene.defaultCameraNode.renderNode;
    const position = [...study.cameras[2].translate];
    const angles = [...study.cameras[2].rotate];
    for (const [key, x, y, z, pitch, yaw] of [
      ['partition', 1.54, 1.43, 1.08, 0, Math.PI / 2],
      ['hall', -2.54, 1.52, 1.05, -0.15, Math.PI],
      ['bowl', 0.89, 1.58, 0.5, -0.41, Math.PI],
    ]) {
      camera.setPosition(x, y, z);
      camera.setFromAngles(pitch, yaw, 0);
      await draw(label + '-' + key);
    }
    camera.setPosition(...position);
    camera.setFromAngles(...angles);
  }
  try {
    await waitForMeshes(study.nodes, start);
    while (!env.binding) {
      check(performance.now() - start < 30000, 'Missing HDR');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    check(changed.size === targets.length, 'Missing material');
    check(lights.size === 22 && night.every(n => lights.get(n)?.enabled) &&
      [...lights.values()].filter(n => n.enabled).length === 3 && env.intensity === 0, 'Expected night study');
    await views('global');
    if (mode === 'baseline') {
      await inspect('global');
      const original = [...lights.keys()].filter(n => !night.includes(n));
      env.intensity = 0.12;
      select(original);
      await views('control');
      env.intensity = 0;
      await views('no-hdr');
      const indoor = original.filter(n => !daylight.includes(n));
      select(indoor);
      await views('no-daylight');
      select(indoor.filter(n => !bounce.includes(n)));
      await views('no-bounce');
      select(entry);
      await views('old-entry');
      select([]);
      await views('ambient');
      select([fixture]);
      await views('fixture');
      await inspect('fixture');
      select([fixture, upper]);
      await views('upper');
      select([fixture, passage]);
      await views('passage');
      select(night);
      env.intensity = 0.12;
      await views('panorama');
      env.intensity = 0;
    }
    if (mode === 'plain') {
      select([]);
      await views('ambient');
      select(night);
    }
    renderer.scene.updateTransforms();
    await renderer.refreshProbe([0, 1.4097, 0.70935], () => true, {
      enabled: true, sizeX: 3.7084, sizeY: 2.8194, sizeZ: 4.8387, intensity: 1, fadeDistance: 0.15,
    });
    await views('local');
    renderer.clearProbe();
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return images;
  } finally {
    window.fetch = fetch;
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
