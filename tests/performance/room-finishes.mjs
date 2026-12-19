// Reconstruct the two saved PBR graphs in their serialized node order.
export function finishGraph(texture, mapName, gainDefault, controls) {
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
  edges.push([property(mapName, texture, 20, 20, 'texture2D'), { id: sample, port: 'texture' }]);
  const gain = node('Multiply', 680, 20);
  edges.push([{ id: sample, port: 'rgb' }, { id: gain, port: 'A' }],
    [property('Gain', gainDefault, 340, 490), { id: gain, port: 'B' }]);
  const display = node('Display', 1050, 20, { settings: { model: 'pbr' } });
  edges.push([{ id: gain, port: 'result' }, { id: display, port: 'rgb' }]);
  for (const [index, [name, value, port]] of controls.entries()) {
    edges.push([property(name, value, 680, 260 + index * 220), { id: display, port }]);
  }
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: { nodes, edges } } };
}

// Apply the expected changes to the normalized control snapshot only. A full
// deep comparison then catches unrelated edits as well as missing conversions.
export function applyFinishes({ nodes, root, assets }, { folder, name, graph, sample, select }) {
  const shader = folder + name;
  const texture = key => assets[key].properties.find(p => p.name === 'Surface').value.value;
  const descriptor = graph(texture('Room finishes/' + sample));
  assets[shader] = { name, descriptor };
  const counts = {};
  function visit(index, group) {
    const node = nodes[index];
    const part = node.components.Mesh ?? node.components.Cube;
    if (part) {
      const finish = select(group, node.name, assets[part.materialId].name);
      if (finish) {
        const properties = descriptor.properties.map(({ name, propertyId, dataType }) => ({
          name, propertyId, builtin: false,
          value: { dataType, value: dataType === 'texture2D' ? texture(part.materialId) : finish.values[name] },
        }));
        part.materialId = folder + finish.name;
        assets[part.materialId] = { name: finish.name, properties, shader };
        counts[finish.category] = (counts[finish.category] ?? 0) + 1;
      }
    }
    for (const child of node.children) visit(child, group);
  }
  for (const child of nodes[root].children) visit(child, nodes[child].name);
  return counts;
}
