import { drawable } from './room-fixture.mjs';
import { check } from '../inspector/input.mjs';

// Count actual transformed triangles once per placement, including back faces
// and hidden faces. This is a density estimate before UV seams and padding.
function surfaceArea(nodes) {
  const meshes = new Map();
  let area = 0, triangles = 0, vertices = 0;
  for (const node of nodes) {
    const mesh = drawable(node).drawable.mesh;
    if (!meshes.has(mesh)) {
      const v = new Float32Array(mesh.vertexCount * 4);
      const Index = mesh.indexFormat === 'uint32' ? Uint32Array : Uint16Array;
      const indices = new Index(mesh.indexCount);
      mesh.copyTo('vertices', v.buffer);
      mesh.copyTo('indices', indices.buffer);
      meshes.set(mesh, { v, indices });
      vertices += mesh.vertexCount;
    }
    const { v, indices } = meshes.get(mesh);
    const m = node.renderNode.transform;
    const edge = (a, b, axis) => m[axis] * (v[b] - v[a]) + m[axis + 4] * (v[b+1] - v[a+1])
      + m[axis + 8] * (v[b+2] - v[a+2]);
    for (let i = 0; i < indices.length; i += 3) {
      const a = 4 * indices[i], b = 4 * indices[i+1], c = 4 * indices[i+2];
      const x = edge(a, b, 0), y = edge(a, b, 1), z = edge(a, b, 2);
      const u = edge(a, c, 0), w = edge(a, c, 1), t = edge(a, c, 2);
      area += 0.5 * Math.hypot(y*t - z*w, z*u - x*t, x*w - y*u);
      triangles++;
    }
  }
  return { placements: nodes.length, triangles, vertices, area: +area.toFixed(3) };
}

export function roomInputs(study) {
  const bounds = name => study.nodes.find(n => n.sceneObject.name.get() === name).meshWorldBounds;
  const assembly = name => study.scene.root.children.find(n => n.sceneObject.name.get() === name);
  const wall = bounds('West wall');
  const x = wall.max[0], z = bounds('Rear wall').max[2];
  const width = bounds('Window wall').min[0] - x, depth = bounds('Entry wall').min[2] - z;
  const origin = [x, 0, z];
  const box = name => {
    const root = assembly(name);
    const children = study.nodes.filter(n => n.isAncestor(root));
    return ['min', 'max'].map(side => origin.map((offset, i) =>
      +(Math[side](...children.map(n => n.meshWorldBounds[side][i])) - offset).toFixed(4)));
  };
  const bowl = bounds('Frosted bowl');
  const lamp = origin.map((offset, i) => +((bowl.min[i] + bowl.max[i]) / 2 - offset).toFixed(4));
  const table = assembly('Coffee table');
  const fixed = study.nodes.filter(n => n !== table && !n.isAncestor(table));
  const partition = [wall.max[1] - origin[1], wall.max[2] - z];
  check(Math.abs(width - 3.7084) < 0.001 && Math.abs(depth - 4.8387) < 0.001
    && Math.abs(partition[0] - 2.286) < 0.001 && Math.abs(depth - partition[1] - 1.2192) < 0.001,
    'Room dimensions changed ' + JSON.stringify({ width, depth, partition }));
  const geometry = surfaceArea(fixed);
  const density = [16, 32, 64].map(rate => {
    const texels = Math.ceil(geometry.area * rate * rate);
    const pages = Math.ceil(texels / (1024 * 1024 * 0.65));
    return { rate, texels, pages, bytes: pages * 11184808 };
  });
  return { width, depth, partition, lamp, piano: box('Upright piano'), sofa: box('Leather sofa'),
    bench: box('Piano bench'), table: box('Coffee table'), geometry, density };
}
