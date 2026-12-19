/* global window, document, performance */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, names, room, waitForMeshes } from './room-fixture.mjs';
import { fitted } from './probe-review.mjs';

function verifyGeometry(nodes) {
  const node = name => nodes.find(n => n.sceneObject.name.get() === name);
  const bounds = name => node(name).meshWorldBounds;
  const near = (label, actual, inches) =>
    check(Math.abs(actual - inches * 0.0254) < 0.0001, label + ' measured ' + actual + ' m');
  // Intersect a vertical line with the underside of a pitched unit cube.
  function underside(name, x) {
    const m = node(name).renderNode.transform;
    return m[13] - m[5] / 2 + (x - m[12] + m[4] / 2) * m[1] / m[0];
  }
  const wall = bounds('West wall');
  const door = bounds('Window wall').min[0];
  const mirror = bounds('Entry wall').min[2];
  const bowl = bounds('Frosted bowl');
  const axis = (bowl.max[0] + bowl.min[0]) / 2;
  const bottom = bounds('Lower finial').min[1];
  const rear = bounds('Rear wall').max[2];
  near('Piano wall width', door - wall.max[0], 146);
  near('Partition width', wall.max[2] - rear, 142.5);
  near('Partition', wall.max[1], 90);
  near('Passage', mirror - wall.max[2], 48);
  const nearEdge = bounds('Near hall return').min[0];
  const farEdge = bounds('Far hall return').max[0];
  near('Mirror wall width', door - nearEdge, 152);
  near('Hall width', nearEdge - farEdge, 42);
  near('Right jamb alignment', bounds('Hall right').min[0] - nearEdge, 0);
  near('Left jamb alignment', bounds('Hall left').max[0] - farEdge, 0);
  near('Hall height', bounds('Hall header').min[1], 96);
  near('Vault', underside('Ceiling return', wall.max[0]), 126);
  near('Eave', underside('Ceiling above door', door), 96);
  near('Diameter', bowl.max[0] - bowl.min[0], 13);
  near('Door offset', door - axis, 38);
  near('Mirror offset', mirror - (bowl.max[2] + bowl.min[2]) / 2, 33);
  near('Bottom', bottom, 87);
  for (const panel of ['Ceiling above door', 'Ceiling return']) {
    near('Drop at ' + panel, underside(panel, axis) - bottom, 17);
  }
  return {
    center: [(door + wall.max[0]) / 2, 0, (mirror + rear) / 2],
    sizeX: door - wall.max[0], sizeZ: mirror - rear,
  };
}

window.architecture = async (project, scene, count) => {
  const { renderer, canvas } = await createViewport();
  const start = performance.now();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const study = await room(renderer, project, scene, count);
  const images = {};
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d');
  async function draw(key) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    context.drawImage(canvas, 0, 0);
    images[key] = copy.toDataURL('image/webp', 0.97);
  }
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing HDR');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    for (const [i, name] of names.entries()) {
      study.select(name);
      await draw('view-' + (i + 1));
    }
    const { center, sizeX, sizeZ } = verifyGeometry(study.nodes);
    const camera = study.scene.defaultCameraNode.renderNode;
    const position = [...study.cameras[2].translate];
    const angles = [...study.cameras[2].rotate];
    for (const [key, x, y, z, pitch, yaw] of [
      ['partition', 1.54, 1.43, 1.08, 0, Math.PI / 2],
      ['mirror-wall', 1.59, 1.45, 1.79, -0.08, 2.35],
      ['hall', -2.54, 1.52, 1.05, -0.15, Math.PI],
      ['fixture', 0.89, 1.58, 0.5, -0.41, Math.PI],
      ['vault', 0.4, 1.35, -1, -0.29, -2.94],
    ]) {
      camera.setPosition(x, y, z);
      camera.setFromAngles(pitch, yaw, 0);
      await draw(key);
    }
    camera.setPosition(...position);
    camera.setFromAngles(...angles);
    renderer.scene.updateTransforms();
    for (const [label, sizeY] of [['flat', fitted.sizeY], ['vaulted', 2.8194]]) {
      center[1] = sizeY / 2;
      await renderer.refreshProbe(center, () => true, { ...fitted, sizeX, sizeY, sizeZ });
      for (const [i, name] of names.entries()) {
        study.select(name);
        await draw(label + '-' + (i + 1));
      }
      renderer.clearProbe();
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return images;
  } finally {
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
