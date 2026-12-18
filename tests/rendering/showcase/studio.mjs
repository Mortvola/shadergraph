// All distances are local scene units. Only the subject's radius and segment
// count vary within a series. The rig, supporting meshes and materials stay fixed.
export const profiles = [0, 1, 3, 6, 12];
export const subjects = [
  { name: 'Walnut tabletop', size: [4, 0.125, 2.5], radius: 0.055, surface: 'Walnut',
    elevation: 1.08, pitch: 0.39, yaw: -0.51, distance: 8.25, aim: 0.77 },
  { name: 'Piano panel', size: [3.4, 1.35, 0.22], radius: 0.065, surface: 'Midnight',
    elevation: 1.48, pitch: 0.36, yaw: -0.48, distance: 6.55, aim: 1.18 },
  { name: 'Sofa cushion', size: [3.2, 0.68, 2.15], radius: 0.32, surface: 'Lagoon',
    elevation: 0.78, pitch: 0.43, yaw: -0.56, distance: 6.55, aim: 0.63 },
  { name: 'UV orientation', size: [2.8, 1.45, 2.1], radius: 0.42, surface: 'Checker',
    elevation: 0.74, pitch: 0.46, yaw: -0.58, distance: 6.6, aim: 0.78 },
];

export const swatches = {
  Walnut: [159, 98, 59], Midnight: [55, 61, 73], Lagoon: [48, 139, 139],
  Checker: [240, 231, 202], Ivory: [225, 215, 191], Brass: [215, 155, 72],
  Celadon: [74, 162, 158], Graphite: [41, 44, 51], Slate: [110, 116, 122],
};

export function surfaceShader(textureId) {
  const settings = { addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
    minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' };
  return {
    properties: [{ name: 'Surface', propertyId: 'studio-surface', dataType: 'texture2D', value: textureId }],
    graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: {
      nodes: [
        { id: 1, type: 'property', name: 'Surface', x: 32, y: 160 },
        { id: 2, type: 'SampleTexture', x: 290, y: 120, settings, portValues: [{ port: 'uv', value: 0 }] },
        { id: 3, type: 'Display', x: 620, y: 120, portValues: [{ port: 'a', value: 1 }],
          settings: { transparent: false, blendMode: 'Alpha', cullMode: 'back', depthWriteEnabled: true, lit: true } },
      ],
      edges: [
        [{ id: 1, port: 'Surface' }, { id: 2, port: 'texture' }],
        [{ id: 2, port: 'rgba' }, { id: 3, port: 'rgb' }],
      ],
    } },
  };
}

export function studio(subject, segments, materials) {
  const { name, size, surface, radius, elevation, pitch, yaw, distance, aim } = subject;
  const nodes = [];
  function add(name, parent, translate, rotate, components = {}) {
    nodes.push({ name, parent, components: { Transform: { translate, rotate }, ...components } });
    return nodes.length - 1;
  }
  const origin = [0, 0, 0];
  const root = add(name, null, origin, origin);
  add('Studio camera', root, [0, aim + distance * Math.sin(pitch), distance * Math.cos(pitch)], [-pitch, 0, 0],
    { Camera: { fieldOfView: 29, projection: 'Perspective', nearClip: 0.05, farClip: 100 } });
  const light = (name, angles, color, shadow = false) => add(name, root, [0, 5, 0], angles,
    { Light: { lightType: 'directional', castShadows: shadow, color: [...color, 1] } });
  light('Grazing key', [-0.29, 1.16, 0], [0.94, 0.89, 0.78], true);
  light('Cool fill', [-0.86, -0.52, 0], [0.31, 0.37, 0.48]);
  light('Rim', [0.55, -2.14, 0], [0.46, 0.48, 0.52]);
  function mesh(name, parent, position, dimensions, material, bevelRadius = 0, bevelSegments = 3) {
    const [width, height, depth] = dimensions;
    return add(name, parent, position, origin, {
      Mesh: { geometry: { type: 'box', width, height, depth, bevelRadius, bevelSegments },
        materialId: materials[material], castShadows: true },
    });
  }
  mesh('Studio floor', root, [0, -0.06, 0], [120, 0.1, 120], 'Slate');
  const rig = add('Turntable', root, origin, [0, yaw, 0]);
  const target = mesh(name, rig, [0, elevation, 0], size, surface, segments ? radius : 0, segments || 3);
  if (surface === 'Walnut') {
    mesh('Inset apron', rig, [0, 0.955, 0], [3.54, 0.125, 2.04], 'Graphite', 0.02);
    for (const x of [-1.52, 1.52]) {
      mesh('Trestle', rig, [x, 0.45, 0], [0.13, 0.9, 1.76], 'Graphite', 0.025);
      mesh('Foot', rig, [x, 0.04, 0], [0.14, 0.08, 1.77], 'Brass', 0.015);
    }
  } else if (surface === 'Midnight') {
    mesh('Cabinet', rig, [0, 0.39, -0.09], [3.28, 0.78, 0.32], 'Midnight', 0.03);
    mesh('Key bed', rig, [0, 0.66, 0.21], [3.48, 0.13, 0.92], 'Graphite', 0.025);
    mesh('Hinge', rig, [0, 0.87, 0.115], [3.14, 0.018, 0.012], 'Brass');
    for (let i = 0; i < 21; i++) {
      const x = (i - 10) * 0.15;
      mesh('Natural ' + (i + 1), rig, [x, 0.765, 0.375], [0.146, 0.08, 0.52], 'Ivory', 0.006);
      if (![2, 6].includes(i % 7)) {
        mesh('Sharp ' + (i + 1), rig, [x + 0.075, 0.84, 0.275], [0.085, 0.07, 0.315], 'Graphite', 0.01);
      }
    }
  } else if (surface === 'Lagoon') {
    mesh('Plinth', rig, [0, 0.365, 0], [3.23, 0.15, 2.18], 'Walnut', 0.045);
    mesh('Recessed base', rig, [0, 0.145, 0], [2.76, 0.29, 1.74], 'Graphite', 0.035);
  }
  return { target, nodes };
}

export const rotations = [
  ['Cylinder', { type: 'cylinder', radius: 0.8, height: 1.6, bevelRadius: 0.08 }],
  ['Cone', { type: 'cone', bottomRadius: 0.8, topRadius: 0, height: 1.6 }],
  ['Open frustum', { type: 'cone', bottomRadius: 0.8, topRadius: 0.55, height: 1.6, capTop: false, capBottom: false }],
  ['Sphere', { type: 'sphere', radius: 0.8 }],
  ['Capsule', { type: 'capsule', radius: 0.48, height: 1.6 }],
];

// Use the same full definitions for the lit studio and the saved prefab checks.
// Radius, authored height, optional sharp join.
function turning(points, capTop) {
  return {
    type: 'lathe', radialSegments: 64, capBottom: true, capTop,
    profile: points.map(([radius, height, sharp = false]) => ({ radius, height, sharp })),
  };
}

export const lathes = [
  ['Turned leg', turning([
    [0.152, 0], [0.17, 0.022], [0.17, 0.065, true], [0.147, 0.065, true],
    [0.147, 0.09], [0.18, 0.13], [0.19, 0.175], [0.175, 0.22], [0.13, 0.27],
    [0.104, 0.32], [0.098, 0.38], [0.155, 1.02, true], [0.198, 1.02, true],
    [0.198, 1.08, true], [0.158, 1.08, true], [0.158, 1.12], [0.21, 1.17],
    [0.232, 1.23], [0.234, 1.28], [0.215, 1.34], [0.16, 1.39], [0.16, 1.43, true],
    [0.225, 1.43, true], [0.225, 1.49, true], [0.205, 1.49, true], [0.205, 1.6],
  ], true), 'Walnut'],
  ['Open vase', turning([
    [0.305, 0], [0.32, 0.018], [0.32, 0.07, true], [0.365, 0.095], [0.44, 0.16],
    [0.502, 0.25], [0.548, 0.37], [0.57, 0.5], [0.575, 0.63], [0.56, 0.76],
    [0.527, 0.87], [0.475, 0.97], [0.404, 1.055], [0.315, 1.14], [0.251, 1.217],
    [0.219, 1.29], [0.214, 1.36], [0.22, 1.45], [0.242, 1.525], [0.272, 1.575],
    [0.274, 1.6],
  ], false), 'Celadon'],
];
