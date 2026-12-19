// R1.6.1 selection is scoped to a furniture subtree. The source materials
// also appear on the bench, side tables and accessories.
const piano = new Map([
  ['Rosewood', [4.2, 0.43, 0.8, 0.19]],
  ['Room • Piano nameboard', [3.9, 0.42, 0.68, 0.2]],
  ['Study • Vertical sapele', [5.1, 0.46, 0.86, 0.19]],
  ['Study • Piano lower case', [6.2, 0.47, 0.78, 0.21]],
  ['Study • Polished mahogany', [6.1, 0.43, 0.92, 0.16]],
  ['Study • Piano lid', [5, 0.41, 0.95, 0.15]],
  ['Study • Piano edge', [3.8, 0.4, 0.9, 0.18]],
  ['Study • Turned mahogany', [5, 0.44, 0.84, 0.2]],
  ['Study • Piano front', [2.8, 0.48, 0.74, 0.22]],
]);
const table = new Map([
  ['Room • Walnut burl', [2.85, 0.52, 0.64, 0.29]],
  ['Study • Crotch walnut', [4.7, 0.5, 0.78, 0.24]],
  ['Study • Moulded walnut', [4.25, 0.42, 0.88, 0.2]],
  ['Study • Carved acanthus', [3.6, 0.58, 0.54, 0.32]],
  ['Study • Drawer veneer', [5.8, 0.52, 0.7, 0.26]],
  ['Study • Table inlay', [5.7, 0.48, 0.95, 0.29]],
  ['Study • Reeded stiles', [4.65, 0.55, 0.65, 0.28]],
  ['Study • Short twist', [3.6, 0.56, 0.6, 0.3]],
  ['Study • Long twist', [3.6, 0.56, 0.6, 0.3]],
]);

export function woodFinish(group, part, material) {
  const lacquer = group === 'Upright piano';
  if (!lacquer && group !== 'Coffee table') return;
  if (lacquer && (material === 'Rosewood' && part !== 'Ledge' ||
    ['Metronome', 'Metronome plinth', 'Lid shadow'].includes(part))) return;
  const finish = (lacquer ? piano : table).get(material);
  if (!finish) return;
  const [gain, roughness, clearCoat, coatRoughness] = finish;
  const name = (lacquer ? 'Lacquer • ' : 'Varnish • ') + material.split(' • ').at(-1);
  return { name, gain, roughness, clearCoat, coatRoughness };
}

// Keep the photographed veneer and inlay together. Adjust the linear base
// reflectance independently of the two specular lobes.
export function woodGraph(texture) {
  const properties = [], nodes = [], edges = [];
  function node(type, x, y, options = {}) {
    const id = nodes.length + 1;
    nodes.push({ id, type, x, y, ...options });
    return id;
  }
  function property(name, value, x, y, dataType = 'float') {
    properties.push({ name, propertyId: name, dataType, value });
    return { id: node('property', x, y, { name }), port: name };
  }
  const sample = node('SampleTexture', 340, 20, { settings: { interpretation: 'srgb',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', minFilter: 'linear', magFilter: 'linear' } });
  edges.push([property('Veneer', texture, 20, 20, 'texture2D'), { id: sample, port: 'texture' }]);
  const gain = node('Multiply', 680, 20);
  edges.push([{ id: sample, port: 'rgb' }, { id: gain, port: 'A' }],
    [property('Gain', 4, 340, 490), { id: gain, port: 'B' }]);
  const display = node('Display', 1050, 20, { settings: { model: 'pbr' } });
  edges.push([{ id: gain, port: 'result' }, { id: display, port: 'rgb' }],
    [property('BaseRoughness', 0.5, 680, 260), { id: display, port: 'roughness' }],
    [property('ClearCoat', 0.8, 680, 480), { id: display, port: 'clearCoat' }],
    [property('CoatRoughness', 0.2, 680, 700), { id: display, port: 'coatRoughness' }]);
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: { nodes, edges } } };
}

// Apply the expected changes to the normalized control snapshot only. A full
// deep comparison then catches unrelated edits as well as missing conversions.
export function applyWoodFinishes({ nodes, root, assets }) {
  const folder = 'Room finishes/PBR wood/';
  const name = 'PBR • Finished wood';
  const shader = folder + name;
  const veneer = key => assets[key].properties.find(p => p.name === 'Surface').value.value;
  const descriptor = woodGraph(veneer('Room finishes/Study • Table inlay'));
  assets[shader] = { name, descriptor };
  const counts = {};
  function visit(index, group) {
    const node = nodes[index];
    const part = node.components.Mesh ?? node.components.Cube;
    if (part) {
      const finish = woodFinish(group, node.name, assets[part.materialId].name);
      if (finish) {
        const values = { Veneer: veneer(part.materialId), Gain: finish.gain, BaseRoughness: finish.roughness,
          ClearCoat: finish.clearCoat, CoatRoughness: finish.coatRoughness };
        const properties = descriptor.properties.map(({ name, propertyId, dataType }) => ({
          name, propertyId, builtin: false, value: { dataType, value: values[name] },
        }));
        part.materialId = folder + finish.name;
        assets[part.materialId] = { name: finish.name, properties, shader };
        counts[group] = (counts[group] ?? 0) + 1;
      }
    }
    for (const child of node.children) visit(child, group);
  }
  for (const child of nodes[root].children) visit(child, nodes[child].name);
  return counts;
}
