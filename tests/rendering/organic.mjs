/* global Blob, URL */
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { downloadFbx } from '../../src/Fbx/LoadFbx';

export const subjects = ['Cushion', 'Instrument case', 'Leaf'];
export const methods = ['Subdivision', 'Deformation', 'FBX'];
const bell = (x, center, width) => Math.exp(-(((x - center) / width) ** 2));
const power = (x, p) => Math.sign(x) * Math.abs(x) ** p;

// Illustrative closed surfaces along X. A simplified deformation keeps
// broad features and drops fine creases, the fitted waist or margin ripples.
function point(subject, u, theta, simple) {
  const t = 2 * u - 1, c = Math.cos(theta), s = Math.sin(theta);
  if (subject === 'Cushion') {
    const falloff = 0.59 + 0.41 * (1 - t ** 6) ** 0.5;
    const welt = simple ? 0 : 0.012 * bell(c, 0, 0.13);
    return [0.32 * t, 0.108 * power(c, 0.74) * falloff - 0.025 * bell(t, 0, 0.45) * Math.max(c, 0),
      power(s, 0.6) * (0.18 + 0.062 * (1 - t ** 8) ** 0.5 + welt)];
  }
  if (subject === 'Instrument case') {
    const body = 1 / (1 + Math.exp(19 * (u - 0.62)));
    const waist = simple ? 0 : 0.052 * bell(u, 0.33, 0.075);
    const end = 0.45 + 0.55 * (1 - t ** 10) ** 0.5;
    return [0.52 * t, (0.063 + body * (0.15 - 0.06 * u) - waist) * end * power(c, 0.55),
      0.07 * (0.72 + 0.28 * body) * end * power(s, 0.55)];
  }
  const blade = Math.sin(Math.PI * u) ** 0.8;
  const edge = simple ? 1 : 1 + 0.04 * Math.sin(10 * Math.PI * u);
  return [0.105 * t, 0.018 * Math.sin(Math.PI * u) + (0.001 + 0.045 * blade * edge) * c,
    0.026 * t ** 2 + 0.013 * blade * c ** 2 + 0.017 * t * blade * c + 0.0015 * s];
}

// Tensor-product cubic B-spline subdivision. Clamp the two end rings
// and use periodic neighbours around each ring.
function refine(line, closed) {
  const result = [];
  for (let i = 0; i < line.length; i++) {
    const a = line.at(i - 1), b = line[i], c = line[(i + 1) % line.length];
    const end = i === line.length - 1;
    result.push(!closed && (!i || end) ? b : b.map((v, k) => (a[k] + 6 * v + c[k]) / 8));
    if (closed || !end) result.push(b.map((v, k) => (v + c[k]) / 2));
  }
  return result;
}
const transpose = grid => grid[0].map((_, k) => grid.map(row => row[k]));

function gridFor(subject, method) {
  const [spans, sides] = { Subdivision: [8, 8], Deformation: [16, 12], FBX: [32, 16], Reference: [96, 64] }[method];
  let grid = Array.from({ length: spans + 1 }, (_, i) =>
    Array.from({ length: sides }, (_, j) =>
      point(subject, i / spans, 2 * Math.PI * j / sides, method === 'Deformation')));
  if (method === 'Subdivision') {
    for (let level = 0; level < 2; level++) {
      grid = transpose(transpose(grid.map(row => refine(row, true))).map(column => refine(column, false)));
    }
  }
  return grid;
}

function surface(grid) {
  const last = grid.length - 1, n = grid[0].length;
  const vertices = [], faces = [];
  function add(p, normal, uv) {
    const length = Math.hypot(...normal);
    return vertices.push({ p, normal: normal.map(v => v / length), uv }) - 1;
  }
  for (const [i, ring] of grid.entries()) {
    for (let j = 0; j <= n; j++) {
      const k = j % n;
      const delta = (a, b) => a.map((v, axis) => v - b[axis]);
      const [x, y, z] = delta(ring[(k + 1) % n], ring.at(k - 1));
      const [a, b, c] = delta(grid[Math.min(last, i + 1)][k], grid[Math.max(0, i - 1)][k]);
      const id = add(ring[k], [y * c - z * b, z * a - x * c, x * b - y * a], [i / last, j / n]);
      if (i && j) faces.push([id - n - 2, id - n - 1, id, id - 1]);
    }
  }
  for (const sign of [-1, 1]) {
    const ring = grid[sign < 0 ? 0 : last];
    const center = ring[0].map((_, k) => ring.reduce((sum, p) => sum + p[k], 0) / n);
    const origin = add(center, [sign, 0, 0], [0.5, 0.5]);
    ring.forEach((p, j) => {
      const angle = 2 * Math.PI * j / n;
      add(p, [sign, 0, 0], [0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2]);
    });
    for (let j = 0; j < n; j++) {
      const a = origin + j + 1, b = origin + (j + 1) % n + 1;
      faces.push(sign > 0 ? [origin, a, b] : [origin, b, a]);
    }
  }
  return { vertices, faces };
}

// Bake the fixture as an ASCII FBX in memory. Exercise the editor's actual
// parser and polygon-corner expansion without a project or network request.
async function importSurface(vertices, faces) {
  // The ASCII reader treats tokens without a decimal point as integers,
  // including scientific notation such as 5e-9.
  const array = (name, values) => name + ': *' + values.length + ' {\n a: ' +
    values.map(v => Number.isInteger(v) ? v : v.toFixed(9)).join(',') + '\n}';
  const ids = faces.flat();
  const text = `Objects: {
    Model: 1, "Model::Root", "Mesh" {
    }
    Geometry: 2, "Geometry::Study", "Mesh" {
      ${array('Vertices', vertices.flatMap(v => v.p))}
      ${array('PolygonVertexIndex', faces.flatMap(f => [...f.slice(0, -1), -1 - f.at(-1)]))}
      LayerElementNormal: 0 {
        MappingInformationType: "ByPolygonVertex"
        ReferenceInformationType: "Direct"
        ${array('Normals', ids.flatMap(i => vertices[i].normal))}
      }
      LayerElementUV: 0 {
        MappingInformationType: "ByPolygonVertex"
        ReferenceInformationType: "IndexToDirect"
        ${array('UV', vertices.flatMap(v => v.uv))}
        ${array('UVIndex', ids)}
      }
    }
  }
  Connections: {
    C: "OO",1,0
    C: "OO",2,1
  }`;
  const url = URL.createObjectURL(new Blob([text]));
  try {
    let node = await downloadFbx(url);
    while (node?.nodes?.length === 1) node = node.nodes[0];
    if (!node?.mesh) throw new Error('Organic FBX fixture failed to load');
    return node.mesh;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function organicMesh(subject, method) {
  const { vertices, faces } = surface(gridFor(subject, method === 'Indexed' ? 'FBX' : method));
  if (method === 'FBX') return importSurface(vertices, faces);
  const builder = new GeometryBuilder(vertices.length, faces.reduce((sum, f) => sum + 3 * (f.length - 2), 0));
  for (const { p, normal, uv } of vertices) builder.addVertex(...p, normal, uv);
  for (const face of faces) builder.addFace(face);
  return builder.finish();
}

export function baseBytes(mesh) {
  return ['vertices', 'normals', 'texcoords', 'indices'].reduce((n, key) => n + mesh.byteLength(key), 0);
}
