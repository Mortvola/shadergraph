/* global document */
import Renderer from '../../src/Renderer/Renderer';
import Material from '../../src/Renderer/Materials/Material';
import { standardPbrDefaults } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { store } from '../../src/State/store';
import { capture } from '../inspector/cameraOutput.mjs';
import { check, settle } from '../inspector/input.mjs';
import { materialLab } from './material-lab.mjs';

// Independent graph using one image property and sharing one red sample for both scalars.
function reference(mask) {
  const properties = [
    { name: 'Image', dataType: 'texture2D', value: 51 },
    { name: 'Tint', dataType: 'color', value: [0.7, 0.42, 0.28, 1] },
    { name: 'Metal', dataType: 'float', value: 0.8 },
    { name: 'Rough', dataType: 'float', value: 0.65 },
  ];
  const nodes = properties.map(({ name }, i) => ({ id: i + 1, type: 'property', name }));
  nodes.push({ id: 5, type: 'Display', settings: { model: 'pbr' } },
    { id: 6, type: 'SampleTexture', settings: { interpretation: 'srgb' } },
    { id: 7, type: 'SampleTexture', settings: { interpretation: 'linear' } });
  const edges = [6, 7].map(id => [{ id: 1, port: 'Image' }, { id, port: 'texture' }]);
  ['rgb', 'metallic', 'roughness'].forEach((port, i) => {
    let output = { id: i + 2, port: properties[i + 1].name };
    if (mask & (1 << i)) {
      const id = 8 + i;
      nodes.push({ id, type: 'Multiply' });
      edges.push([i ? { id: 7, port: 'r' } : { id: 6, port: 'rgb' }, { id, port: 'A' }],
        [output, { id, port: 'B' }]);
      output = { id, port: 'result' };
    }
    edges.push([output, { id: 5, port }]);
  });
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: { nodes, edges } } };
}

export async function compareStandardMaps(device) {
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(320, 240, 4 / 3);
  const lab = materialLab(renderer, device, 'standard');
  try {
    for (let i = 0; i < 100 && lab.nodes.some(n => !n.meshDrawable && !n.cubeDrawable); i++) await settle();
    const target = lab.nodes[1].meshDrawable;
    const { type, vertexProperties } = target.drawable;
    const pipelines = new Set();
    const results = [];
    for (let mask = 0; mask < 8; mask++) {
      const properties = standardPbrDefaults();
      properties[0].value.value = [0.7, 0.42, 0.28, 1];
      properties[1].value.value = 0.8;
      properties[2].value.value = 0.65;
      for (let i = 0; i < 3; i++) if (mask & (1 << i)) properties[3 + i].value.value = 51;
      const standard = await Material.create(type, vertexProperties, { shaderId: 0, properties });
      pipelines.add(standard.pipeline);
      check(standard.textures.length === properties.slice(3).filter(p => p.value.value).length,
        'Unused map binding ' + mask);
      target.material = standard;
      const { pixels } = await capture(renderer);
      target.material = await Material.create(type, vertexProperties, { shaderDescriptor: reference(mask) });
      const expected = await capture(renderer);
      check(pixels.every((v, i) => v === expected.pixels[i]), 'Custom and Standard PBR differ for mask ' + mask);
      check(results.every(previous => previous.some((v, i) => v !== pixels[i])), 'Indistinguishable mask ' + mask);
      results.push(pixels);
    }
    check(pipelines.size === 8, 'Missing layout variant');
  } finally {
    lab.dispose();
  }
}
