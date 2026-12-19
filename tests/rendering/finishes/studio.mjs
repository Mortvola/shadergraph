export const title = 'Finish Studio • Lacquer and Walnut';
export const cameras = ['Duet', 'Piano detail', 'Walnut detail'];

export function studio(materials) {
  const nodes = [];
  const origin = [0, 0, 0];
  function add(name, parent, translate, rotate = origin, parts = {}) {
    nodes.push({ name, parent, components: { Transform: { translate, rotate }, ...parts } });
    return nodes.length - 1;
  }
  const root = add('Finish Studio', null, origin);
  function shot(index, target, distance, pitch, yaw, fieldOfView) {
    const [x, y, z] = target;
    const horizontal = distance * Math.cos(pitch);
    add(cameras[index], root, [x + horizontal * Math.sin(yaw), y + distance * Math.sin(pitch),
      z + horizontal * Math.cos(yaw)], [-pitch, yaw, 0],
    { Camera: { projection: 'Perspective', fieldOfView, nearClip: 0.05, farClip: 60 } });
  }
  shot(0, [0, 1, 0.14], 7.5, 0.244, 0, 29);
  shot(1, [-0.77, 1.36, 0.37], 3.7, 0.3, -0.49, 28);
  shot(2, [1.47, 0.97, 0.17], 4.4, 0.15, 0.23, 29);
  const lights = add('Lighting', root, origin);
  const directional = (name, rotate, color, castShadows = false) => add(name, lights, [0, 4, 1], rotate,
    { Light: { lightType: 'directional', color: [...color, 1], castShadows } });
  directional('Window', [-0.76, -0.64, 0], [1, 0.89, 0.74], true);
  directional('Fill', [-0.31, 0.83, 0], [0.45, 0.6, 0.87]);
  directional('Edge', [-0.68, 2.48, 0], [0.78, 0.88, 1]);
  add('Traveling light', lights, [0.44, 1.41, 2.1], origin, { Light: {
    lightType: 'point', color: [1, 0.87, 0.68, 1], constant: 0.54, linear: 0, quadratic: 0.2,
  } });
  function box(parent, name, position, dimensions, finish, bevelRadius = 0, rotate = origin) {
    const [width, height, depth] = dimensions;
    const geometry = { type: 'box', width, height, depth, bevelRadius, bevelSegments: 5 };
    const Mesh = { geometry, materialId: materials[finish], castShadows: true };
    return add(name, parent, position, rotate, { Mesh });
  }
  add('Cool wash', lights, [-2.2, 2.9, -0.28], origin, { Light: {
    lightType: 'point', color: [0.4, 0.68, 1, 1], constant: 0.28, linear: 0, quadratic: 0.74,
  } });
  directional('Softbox', [-0.24, 0.12, 0], [0.36, 0.37, 0.43]);
  const room = add('Backdrop', root, origin);
  box(room, 'Slate', [0, -0.05, 0], [30, 0.1, 30], 'slate');
  box(room, 'Wall', [0, 3.9, -1.05], [24, 8, 0.1], 'wall');
  box(room, 'Skirting', [0, 0.095, -0.97], [24, 0.19, 0.06], 'wall', 0.012);
  for (let i = -4; i <= 4; i++) {
    box(room, 'Fluting', [i * 0.93, 3.2, -0.99], [0.036, 6, 0.026], 'wall', 0.006);
  }

  const piano = add('Upright piano', root, [-0.88, 0, 0], [0, 0.105, 0]);
  const lacquer = (name, p, size, bevel = 0.019) => box(piano, name, p, size, 'lacquer', bevel);
  lacquer('Case', [0, 1, -0.16], [2.51, 1.87, 0.52], 0.034);
  lacquer('Top lid', [0, 1.963, -0.14], [2.59, 0.073, 0.62]);
  lacquer('Upper panel', [0, 1.711, 0.108], [2.33, 0.38, 0.046]);
  lacquer('Fallboard', [0, 1.401, 0.139], [2.35, 0.223, 0.1]);
  lacquer('Key bed', [0, 1.108, 0.336], [2.55, 0.142, 0.55]);
  lacquer('Music ledge', [0, 1.528, 0.172], [1.66, 0.036, 0.153], 0.009);
  lacquer('Kickboard', [0, 0.133, 0.082], [2.48, 0.148, 0.128]);
  lacquer('Lower panel', [0, 0.61, 0.109], [2.25, 0.76, 0.04]);
  box(piano, 'Hinge', [0, 1.931, 0.135], [2.39, 0.012, 0.014], 'brass', 0.004);
  box(piano, 'Felt strip', [0, 1.279, 0.19], [2.34, 0.03, 0.03], 'felt');
  box(piano, 'Key slip', [0, 1.13, 0.611], [2.5, 0.009, 0.004], 'brass');
  for (const side of [-1, 1]) {
    const x = side * 1.21;
    lacquer('Key block', [x, 1.251, 0.36], [0.14, 0.158, 0.5]);
    lacquer('Front post', [x, 0.58, 0.475], [0.112, 0.98, 0.13]);
    lacquer('Foot', [x, 0.118, 0.273], [0.149, 0.15, 0.645]);
    box(piano, 'Caster', [x, 0.031, 0.48], [0.105, 0.062, 0.103], 'brass', 0.017);
    box(piano, 'Collar', [x, 0.906, 0.475], [0.12, 0.023, 0.14], 'brass', 0.005);
  }
  for (const i of [-1, 0, 1]) {
    box(piano, 'Pedal', [i * 0.115, 0.102, 0.255], [0.077, 0.043, 0.28], 'brass', 0.018);
    box(piano, 'Emblem', [i * 0.064, 1.41, 0.191], [0.043, 0.043, 0.006], 'brass', 0, [0, 0, Math.PI / 4]);
  }
  const keys = add('Keyboard', piano, origin);
  for (let i = 0; i < 52; i++) {
    const x = (i - 25.5) * 0.044;
    box(keys, 'Natural ' + (i + 1), [x, 1.212, 0.391], [0.042, 0.065, 0.387], 'ivory', 0.003);
    if (![1, 4].includes(i % 7) && i < 51) {
      box(keys, 'Accidental ' + (i + 1), [x + 0.022, 1.261, 0.316], [0.026, 0.045, 0.239], 'ebony', 0.004);
    }
  }

  const cabinet = add('Walnut cabinet', root, [1.47, 0, 0], [0, -0.235, 0]);
  box(cabinet, 'Carcass', [0, 1.046, 0], [1.42, 1.414, 0.83], 'wood', 0.021);
  box(cabinet, 'Shadow reveal', [0, 1.046, 0.417], [1.358, 1.358, 0.01], 'ebony');
  box(cabinet, 'Inlaid door', [0, 1.046, 0.438], [1.337, 1.337, 0.042], 'panel', 0.008);
  for (const y of [0.313, 1.779]) {
    box(cabinet, 'Molding', [0, y, 0.013], [1.477, 0.066, 0.929], 'wood', 0.012);
    box(cabinet, 'Stringing', [0, y, 0.478], [1.451, 0.009, 0.004], 'brass');
  }
  for (const x of [-0.6, 0.6]) for (const z of [-0.32, 0.32]) {
    box(cabinet, 'Foot', [x, 0.172, z], [0.093, 0.276, 0.093], 'wood', 0.012);
    box(cabinet, 'Ferrule', [x, 0.035, z], [0.095, 0.07, 0.095], 'brass', 0.009);
  }
  return nodes;
}
