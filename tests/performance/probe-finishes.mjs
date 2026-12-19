/* global document, window, performance, GPUShaderStage, Response, setTimeout */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, drawable, names, room, waitForMeshes } from './room-fixture.mjs';
import { center, fitted } from './probe-review.mjs';

// The archived leather and bench are legacy lit. Override just these responses
// inside the isolated browser, after the proxy has hashed the original bytes.
const targets = new Map([
  [393, 'Bench seat'], [395, 'Seat leather 1'], [397, 'Back leather 1'],
  [398, 'Oiled saddle'], [400, 'Seat leather 2'], [401, 'Back leather 2'],
]);
const property = (name, value, dataType = 'float') => ({
  name, propertyId: name, builtin: false, value: { dataType, value },
});

window.reviewFinishes = async (project, scene) => {
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  const fetch = window.fetch;
  const start = performance.now();
  const changed = new Set();
  window.fetch = async (url, options) => {
    const response = await fetch(url, options);
    const id = Number(/^\/api\/materials\/(\d+)$/.exec(url)?.[1]);
    if (!targets.has(id)) return response;
    const material = await response.json();
    check(material.shaderId === 42 && material.name === 'Study • ' + targets.get(id), 'Unexpected study finish');
    const surface = material.properties.find(p => p.name === 'Surface').value.value;
    changed.add(id);
    return Response.json({ ...material, shaderId: 44, properties: [
      property('Surface', surface, 'texture2D'), property('Gain', 4), property('Metallic', 0),
      property('Roughness', id === 393 ? 0.28 : 0.42),
    ] });
  };
  const images = {};
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  let fixture;
  device.pushErrorScope('validation');
  try {
    fixture = await room(renderer, project, scene);
    await waitForMeshes(fixture.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing study environment');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    check(changed.size === targets.size, 'Missing diagnostic finishes');
    const surfaces = new Map();
    const wood = new Set();
    for (const node of fixture.nodes) {
      const id = (node.meshRuntime ?? node.cubeRuntime).materialId;
      const material = drawable(node).material;
      if (targets.has(id)) surfaces.set(material, 'Roughness');
      if (material.fragBindings.defaults?.CoatRoughness !== undefined) wood.add(material);
    }
    check(surfaces.size >= targets.size && wood.size > 0, 'Missing material controls');
    for (const material of wood) surfaces.set(material, 'CoatRoughness');
    const draw = async key => {
      renderer.scene.updateTransforms();
      await renderer.drawScene(0);
      ctx.drawImage(canvas, 0, 0);
      images[key] = copy.toDataURL('image/webp', 0.97);
    };
    for (const [name, roughness] of [['authoredWood', null], ['smooth', 0.1], ['rough', 0.65]]) {
      if (roughness) {
        for (const [material, field] of surfaces) {
          material.updateProperty(GPUShaderStage.FRAGMENT, field, roughness);
          check(Math.abs(material.fragBindings.defaults[field] - roughness) < 1e-5, 'Roughness edit failed');
        }
      }
      await renderer.refreshProbe(center, () => true, fitted);
      for (const [index, view] of names.entries()) {
        fixture.select(view);
        const camera = fixture.scene.defaultCameraNode.renderNode;
        const [x, y, z] = fixture.cameras[index].translate;
        for (const local of [false, true]) {
          renderer.updateProbeSettings({ ...fitted, enabled: local });
          const key = name + '-' + (local ? 'local-' : 'global-') + (index + 1);
          await draw(key);
          if (local && !roughness) {
            for (const dx of [-0.18, 0.18]) {
              camera.setPosition(x + dx, y, z);
              await draw(key + (dx < 0 ? '-left' : '-right'));
            }
            camera.setPosition(x, y, z);
          }
        }
      }
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { images, finishes: Object.fromEntries(targets), woodMaterials: wood.size };
  } finally {
    window.fetch = fetch;
    fixture?.dispose();
    renderer.clearCanvas(canvas);
  }
};
