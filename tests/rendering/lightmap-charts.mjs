import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { lightmapCharts } from '../../src/Renderer/Drawables/LightmapCharts';
import { reflected } from '../../src/Renderer/Drawables/Mesh';
import { cube } from '../../src/Renderer/Drawables/Shapes/cube';
import { sphere } from '../../src/Renderer/Drawables/Shapes/sphere';
import { extrusion } from '../../src/Renderer/Drawables/Shapes/extrusion';
import { defaultExtrusionDefinition } from '../../src/Renderer/Drawables/Shapes/ExtrusionDefinition';
import { buildFbxGeometry } from '../../src/Fbx/Geometry';
import { check } from '../inspector/input.mjs';

function mesh(points, faces, edge = 0) {
  const builder = new GeometryBuilder(points.length, 3 * faces.length);
  for (const [x, y, z = 0] of points) builder.addVertex(x, y, z, [0, 0, 1], [x, y]);
  for (const face of faces) builder.addFace(face);
  return builder.finish(edge);
}

// Independent interval projection check on all six edge normals.
function apart(a, b) {
  return a.some(([x, y], i) => {
    const [u, v] = a[(i+1)%3];
    const project = ([s, t]) => (s-x)*(y-v) + (t-y)*(u-x);
    return Math.min(...a.map(project)) >= Math.max(...b.map(project));
  });
}

export function validateCharts(data, result = lightmapCharts(data)) {
  const { indices, uv, sourceTriangles, sourceVertices, skippedTriangles } = result.copyStreams();
  const Index = data.indexFormat === 'uint16' ? Uint16Array : Uint32Array;
  const source = new Index(data.indexCount);
  data.copyTo('indices', source.buffer);
  const seen = new Uint8Array(data.indexCount / 3);
  for (const face of skippedTriangles) seen[face]++;
  let offset = 0, vertex = 0;
  for (const chart of result.charts) {
    const { min, max, firstIndex, indexCount, firstVertex, vertexCount, surface } = chart;
    check(firstIndex === offset && firstVertex === vertex && indexCount > 0, 'Chart gap');
    const faces = [];
    for (let i = firstIndex; i < firstIndex + indexCount; i += 3) {
      const face = sourceTriangles[i/3];
      seen[face]++;
      check(surface === (!data.edgeIndexCount ? 'full' : face*3 < data.edgeIndexCount ? 'edge' : 'caps'),
        'Chart crosses a material boundary');
      const tri = [0, 1, 2].map(k => {
        const id = indices[i+k];
        check(id >= firstVertex && id < firstVertex + vertexCount, 'Shared chart vertex');
        check(sourceVertices[id] === source[face*3+k], 'Corner remap changed winding');
        const x = uv[id*2], y = uv[id*2+1];
        check(x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1], 'Outside chart');
        return [x, y];
      });
      const [[x, y], [u, v], [s, t]] = tri;
      check((u-x)*(t-y) > (v-y)*(s-x), 'Flipped or collapsed UV');
      for (const other of faces) check(apart(tri, other) || apart(other, tri), 'Overlapping triangles');
      faces.push(tri);
    }
    offset += indexCount;
    vertex += vertexCount;
  }
  check(offset === indices.length && vertex === sourceVertices.length && uv.length === 2*vertex
    && seen.every(v => v === 1), 'Missing or repeated face');
  return result;
}

export function verifyCharts(rejects, snapshot) {
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const pair = [[0, 1, 2], [0, 2, 3]];
  const flat = mesh(square, pair);
  const charts = validateCharts(flat);
  check(charts.charts.length === 1 && charts.charts[0].vertexCount === 4, 'Flat quad split');
  check(charts === lightmapCharts(flat, { maxAngle: 35 }), 'Missed default cache hit');
  const copy = charts.copyStreams();
  copy.uv.fill(99);
  copy.indices.fill(42);
  validateCharts(flat);
  check(Object.isFrozen(charts.charts[0].min) && Object.isFrozen(charts.charts), 'Mutable chart metadata');
  for (const maxAngle of [NaN, -1, 61, Infinity]) rejects(() => lightmapCharts(flat, { maxAngle }), 'angle');
  const rebuilt = lightmapCharts(mesh(square, pair));
  check(rebuilt !== charts && JSON.stringify(rebuilt.copyStreams()) === JSON.stringify(charts.copyStreams()),
    'Revision identity or determinism');
  const folded = mesh([...square.slice(0, 3), [0, 1, 0.2]], pair);
  check(lightmapCharts(folded).charts.length === 1, 'Shallow fold split');
  const sharp = validateCharts(folded, lightmapCharts(folded, { maxAngle: 5 }));
  check(sharp.charts.length === 2 && sharp.copyStreams().sourceVertices.length === 6, 'Seam did not split');
  check(lightmapCharts(folded) !== sharp, 'Stale angle cache');
  check(validateCharts(mesh(square, pair, 3)).charts.length === 2, 'Surface seam missing');
  const fan = mesh([[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 0], [0, 1]],
    Array.from({ length: 5 }, (_, i) => [0, i+1, i+2]));
  check(validateCharts(fan).charts.length === 2, 'Folded fan overlaps');
  const fork = mesh([...square, [-1, 0]], [...pair, [0, 2, 4]]);
  check(validateCharts(fork).charts.length === 3, 'Non-manifold edge joined');
  const bad = mesh(square, [...pair, [1, 1, 2]]);
  check(validateCharts(bad).copyStreams().skippedTriangles.join() === '2', 'Degenerate remap');
  check(!validateCharts(mesh([[0, 0], [1, 0], [2, 0]], [[0, 1, 2]])).charts.length, 'Collapsed mesh');
  const imported = buildFbxGeometry({ positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    polygonIndices: [0, 1, 2, -4] });
  const box = cube();
  const round = sphere();
  const solid = extrusion({ ...defaultExtrusionDefinition, bevelRadius: 0.02 });
  for (const data of [imported, box, round, solid]) {
    const before = snapshot(data);
    const result = validateCharts(data);
    const after = snapshot(data);
    check(!result.copyStreams().skippedTriangles.length && Object.keys(before).every(k =>
      before[k].every((v, i) => v === after[k][i])), 'Geometry changed during charting');
  }
  check(lightmapCharts(box).charts.length === 6, 'Cube faces');
  check(new Set(lightmapCharts(solid).charts.map(c => c.surface)).size === 2, 'Extrusion surfaces');
  // The same derived indices must follow the existing winding choice on a
  // nonuniformly mirrored placement. Never reflect the cached lightmap UVs.
  const original = lightmapCharts(flat);
  const { sourceVertices, indices } = original.copyStreams();
  for (const sx of [-2, 2]) {
    const transform = [sx, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1];
    const [[x, y], [u, v], [s, t]] = [0, 1, 2].map(i => {
      const [a, b] = square[sourceVertices[indices[i]]];
      return [a * sx, b * transform[5]];
    });
    check(((u-x)*(t-y) < (v-y)*(s-x)) === reflected(transform), 'Mirrored chart winding');
    check(lightmapCharts(flat) === original, 'Placement rebuilt UVs');
  }
  const tiny = mesh([[0, 0], [1e-20, 0], [0, 1e-20]], [[0, 1, 2]]);
  check(validateCharts(tiny).charts.length === 1, 'Tiny valid face skipped');
  // Existing uint16 topology can require uint32 after splitting. Repeated
  // coincident faces are separate islands, even with identical UV0.
  const repeated = mesh(square, Array(21846).fill([0, 1, 2]));
  const split = validateCharts(repeated).copyStreams();
  check(split.indices instanceof Uint32Array && split.indices.at(-1) === 65537, 'Chart index overflow');
  rejects(() => lightmapCharts({ indexCount: 3 * 131073 }), 'oversize chart preparation');
}
