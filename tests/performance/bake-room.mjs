/* global window, performance */
import { reflectance } from '../../src/Renderer/Indirect/Reflectance';
import { captureIndirect } from '../../src/Renderer/Indirect/Capture';
import { bakeIndirect } from '../../src/Renderer/Indirect/Bake';
import { sampleField } from '../../src/Renderer/Indirect/Probes';
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { largeReceiver } from './receiver-pass.mjs';

function stats(page) {
  let sum = 0, max = 0, nonzero = 0;
  for (let i = 0; i < page.length; i += 4) {
    const v = page[i]+page[i+1]+page[i+2];
    check(Number.isFinite(v) && v >= 0, 'Invalid bake');
    sum += v;
    max = Math.max(v,max);
    if (v > 0) nonzero++;
  }
  return { sum, max, nonzero };
}

export async function captureRoom({ study, renderer, draw, device }) {
  const root = study.scene.root;
  const table = root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
  const lamp = root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
  const light = lamp.sceneObject.components.Light;
  light.applyModifications({ ...light.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
    useTemperature: true, temperatureK: 3000, color: [1,1,1,1] }, true);
  for (const n of [...study.nodes, lamp]) if (!n.isAncestor(table) && n !== table) {
    n.sceneObject.updateComponent('Transform', { static: true }, false);
  }
  const before = await draw(true);
  const lights = renderer.scene.getLights().filter(l => l.renderNode === lamp.renderNode);
  const start = performance.now();
  const materials = study.nodes.flatMap(n => [n.meshDrawable, n.probeSurface?.edgeDrawable]
    .filter(Boolean).map(d => d.authoredMaterial));
  const { result, textureCount } = await reflectance(device, materials, ['baseColorMap','Surface']);
  const prepared = performance.now();
  // Isolate the calibrated source from the existing artistic fills.
  const scene = captureIndirect(root, {
    lights, receive: largeReceiver, finish: material => result.get(material),
  });
  const built = performance.now();
  check(scene.lights.length === 1 && scene.receivers.length === 50, 'Unexpected capture '
    + JSON.stringify([scene.lights.length, scene.receivers.length, scene.offsets.size]));
  const grid = { min: [-1.7,0.15,-1.55], max: [1.7,2.35,3], size: [12,9,16] };
  return { root, table, before, scene, textureCount, grid, prepareMs: prepared-start, captureMs: built-prepared };
}

window.bakeRoom = async () => {
  const room = await openRoom(true);
  const { draw, close } = room;
  try {
    const { scene, grid, before, textureCount, prepareMs, captureMs } = await captureRoom(room);
    const { tree, offsets } = scene;
    async function trial(samples, density, probeSamples) {
      const begin = performance.now();
      const output = await bakeIndirect(scene, { grid, samples, probeSamples, atlas: { density } });
      const end = performance.now();
      const { field, atlas, levels, covered, paddingScratchBytes } = output;
      const probes = [0,0.075,0.15].map(dx => sampleField(scene, field, [dx,0.4572,0.6], [0,1,0]));
      const pages = levels.map(stats);
      check(pages[0].nonzero > 0 && probes.every(p => p?.every(Number.isFinite)), 'Missing illumination');
      check(covered === (density === 32 ? 483017 : 117748), 'Unexpected bake coverage');
      return { samples, density, probeSamples, bakeMs: end-begin, mapped: atlas.mapped, covered, pages, probes,
        valid: field.valid.reduce((a,b) => a+b), paddingScratchBytes,
        cpuResultBytes: levels.reduce((n,l) => n+l.byteLength,
          field.data.byteLength+field.valid.byteLength+output.visibility.byteLength) };
    }
    const preview = await trial(2,16,32);
    const full = await trial(12,32,128);
    check(before === await draw(true), 'Bake changed output');
    return { textureCount, prepareMs, captureMs,
      triangles: scene.materials.length, fixed: offsets.size,
      treeBytes: tree.bytes+scene.materials.byteLength, preview, full };
  } finally {
    await close();
  }
};
