import { standardPbrDefaults } from '../../../src/Renderer/shaders/descriptors/StandardPbr';

// A serialized editor graph. Positions keep the color, finish and normal paths in separate rows.
export function walnutGraph({ veneer, detail, relief }) {
  const nodes = [], edges = [], properties = [];
  function node(type, x, y, extra = {}) {
    const id = nodes.length + 1;
    nodes.push({ type, id, x, y, ...extra });
    return id;
  }
  function property(name, value, x, y, dataType = 'float') {
    properties.push({ propertyId: name, name, dataType, value });
    return { id: node('property', x, y, { name }), port: name };
  }
  function sample(name, texture, y, interpretation) {
    const image = property(name, texture, 20, y, 'texture2D');
    const id = node('SampleTexture', 330, y, { settings: { interpretation,
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', minFilter: 'linear', magFilter: 'linear' } });
    edges.push([image, { id, port: 'texture' }]);
    return port => ({ id, port });
  }
  function operation(type, x, y, inputs, output = 'result') {
    const id = node(type, x, y);
    for (const [port, source] of Object.entries(inputs)) edges.push([source, { id, port }]);
    return { id, port: output };
  }

  const wood = sample('Veneer', veneer, 40, 'srgb');
  const mask = sample('DetailMask', detail, 550, 'linear');
  const bumps = sample('Relief', relief, 1470, 'linear');
  const grain = operation('Lerp', 980, 60, {
    A: property('BaseTint', [0.26, 0.087, 0.03, 1], 640, 20, 'color'),
    B: wood('rgb'), T: property('Grain', 1, 640, 240),
  });
  const inlay = operation('Multiply', 980, 430, { A: mask('r'), B: property('Marquetry', 1, 640, 460) });
  const patterned = operation('Lerp', 1610, 110, {
    A: grain, B: property('InlayTint', [0.93, 0.57, 0.22, 1], 1280, 270, 'color'), T: inlay,
  });
  const trim = operation('Multiply', 1280, 670, { A: mask('g'), B: property('Border', 1, 640, 680) });
  const rgb = operation('Lerp', 2220, 230, {
    A: patterned, B: property('BorderTint', [0.89, 0.55, 0.19, 1], 1900, 470, 'color'), T: trim,
  });
  const wear = operation('Multiply', 980, 940, { A: mask('b'), B: property('Scratches', 0.55, 640, 950) });
  const finish = operation('Add', 1900, 1080, { A: property('CoatRoughness', 0.23, 1280, 1150), B: wear });
  const normal = operation('NormalMap', 1620, 1410, {
    rgb: bumps('rgb'), strength: property('ReliefStrength', 0.16, 980, 1560),
  }, 'normal');
  operation('Display', 2610, 490, {
    rgb, roughness: property('BaseRoughness', 0.52, 1900, 740), normal,
    clearCoat: property('Varnish', 0.86, 2240, 900), coatRoughness: finish,
  });
  nodes.at(-1).settings = { model: 'pbr' };
  return { properties, graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: { nodes, edges } } };
}

export function finishes(shaderId, graph) {
  function standard(name, rgb, roughness, clearCoat = 0, coatRoughness = 0.1, metallic = 0) {
    const properties = standardPbrDefaults();
    const values = { baseColor: [...rgb, 1], roughness, clearCoat, coatRoughness, metallic };
    for (const p of properties) if (p.name in values) p.value.value = values[p.name];
    return { name, shaderId: 0, properties };
  }
  function walnut(name, values) {
    const properties = graph.properties.map(({ name, dataType, propertyId, value }) => ({
      name, propertyId, builtin: false, value: { dataType, value: values[name] ?? value },
    }));
    return { name, shaderId, properties };
  }
  return {
    lacquer: standard('Piano lacquer', [0.014, 0.019, 0.028], 0.39, 1, 0.14),
    panel: walnut('Walnut • Compass rose', {}),
    wood: walnut('Walnut • Plain veneer', { Border: 0, Marquetry: 0, Varnish: 0.56, CoatRoughness: 0.3 }),
    brass: standard('Brushed brass', [0.89, 0.51, 0.17], 0.32, 0, 0.1, 0.86),
    ivory: standard('Ivory', [0.91, 0.83, 0.67], 0.32),
    ebony: standard('Ebony', [0.012, 0.008, 0.007], 0.43),
    felt: standard('Crimson felt', [0.46, 0.015, 0.009], 0.93),
    wall: standard('Petrol blue', [0.033, 0.095, 0.118], 0.82),
    slate: standard('Honed slate', [0.095, 0.112, 0.127], 0.64),
  };
}
