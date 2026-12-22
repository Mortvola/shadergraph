import assert from 'node:assert/strict';
import { finishes, upperColor, passageColor, ev } from './diffuse-settings.mjs';
import { selected, trials } from './reflection-settings.mjs';
import { names } from './room-names.mjs';

// Build the expected copy from the independently resolved original. The caller
// compares every property, including all placements outside the fixture group.
export function auditCalibration(source, target) {
  assert.deepEqual([source.sceneId, target.sceneId], [260, 261]);
  const { nodes, assets } = source.content;
  const key = (type, id) => source.ids.get(type).get(Number(id));
  const material = (name, graph, fields) => ({
    name, shader: key('shader', graph),
    properties: Object.entries(fields).map(([name, v]) => ({
      name, propertyId: name, builtin: false,
      value: { dataType: typeof v === 'string' ? 'texture2D' : 'float', value: v },
    })),
  });
  for (const [id, { texture, gain }] of Object.entries(finishes)) {
    const path = key('material', id);
    assets[path] = material(assets[path].name, 53, {
      Surface: key('texture', texture), Gain: gain, Metallic: 0, Roughness: 0.95,
    });
  }
  const find = name => {
    const matches = nodes.filter(n => n.name === name);
    assert.equal(matches.length, 1, name);
    return matches[0];
  };
  for (const name of names) Object.assign(find(name).components.Camera, {
    colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: ev,
    whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
  });
  Object.assign(find('Entrance fixture 3000 K').components.Light, {
    lightingMode: 'Physical', luminousFlux: 1800, useTemperature: true,
    temperatureK: 3000, sourceRadius: 0.05, color: [1, 1, 1, 1],
  });
  find('Adjoining room above partition').components.Light.color = upperColor;
  find('Adjoining room through passage').components.Light.color = passageColor;
  const replacements = new Map();
  for (const [id, label, texture, copy] of [
    [734, 'ceiling', 617, 998], [736, 'frosted bowl', 619, 999], [766, 'fixture hardware', 650, 1000],
  ]) {
    const path = target.ids.get('material').get(copy);
    replacements.set(key('material', id), path);
    assets[path] = material('Calibrated ' + label, 52, {
      Veneer: key('texture', texture), Gain: 1, BaseRoughness: 0.95, ClearCoat: 0, CoatRoughness: 0.95,
    });
  }
  function replace({ components, children }) {
    const placement = components.Mesh ?? components.Cube;
    if (placement) placement.materialId = replacements.get(placement.materialId);
    children.forEach(i => replace(nodes[i]));
  }
  for (const name of ['Entrance ceiling fixture', 'Ceiling return', 'Ceiling above door']) replace(find(name));

  const { center, box } = trials[selected];
  const root = nodes[source.content.root];
  // The API returns breadth-first indices. The new last child of the root
  // precedes all grandchildren in the response.
  const index = root.children.at(-1) + 1;
  for (const node of nodes) node.children = node.children.map(i => i >= index ? i + 1 : i);
  if (source.content.camera >= index) source.content.camera++;
  root.children.push(index);
  nodes.splice(index, 0, { name: 'Coffee table reflections', children: [], components: {
    Transform: { translate: center.map((v, i) => v - root.components.Transform.translate[i]),
      rotate: [0, 0, 0], scale: [1, 1, 1] },
    ReflectionProbe: box,
  } });
}
