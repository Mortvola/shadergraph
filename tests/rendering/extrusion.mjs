import { buildGeometry, resolveGeometry, shapes } from '../../src/Renderer/Drawables/Shapes/ShapeRegistry';
import { sampleOutline } from '../../src/Renderer/Drawables/Shapes/sampleOutline';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import section from './table-section.json';
import table from './table-outline.json';

const top = { ...shapes.extrusion.defaults, ...table, height: 0.04072 };
const rim = { ...shapes.sweep.defaults, ...table, section, height: top.height, trimRepeats: 96 };
const rounded = { ...top, bevelRadius: 0.005 };
const reverse = outline => outline.slice().reverse().map(({ x, z, incoming, outgoing }) =>
  ({ x, z, ...(incoming && { outgoing: incoming }), ...(outgoing && { incoming: outgoing }) }));

export async function verifyExtrusion({ check, snapshot, rejects }) {
  const sample = sampleOutline(table);
  for (const shape of [top, rounded, rim, { ...rim, outline: reverse(rim.outline) },
    { ...rounded, outline: reverse(top.outline) },
    { ...top, outline: reverse(top.outline) }]) {
    const mesh = buildGeometry(shape);
    const rows = shape.section ? section.length + section.filter(p => p.sharp).length : shape.bevelRadius ? 8 : 2;
    // Eight hard shoulders. Reversing puts the seam on a smooth join
    // and therefore adds one more column to carry its final U coordinate.
    const splits = shape.section ? (shape === rim ? 8 : 9) : table.outline.length;
    check(mesh.vertexCount === (sample.points.length + splits) * rows + 2 * sample.points.length,
      'Interior curve vertices were duplicated');
    const { indices, vertices, texcoords, normals } = snapshot(mesh);
    check(mesh.bounds.min[1] === 0 && mesh.bounds.max[1] === Math.fround(top.height), 'Extrusion height');
    check(mesh.bounds.min[0] === sample.bounds.min.x && mesh.bounds.max[2] === sample.bounds.max.z, 'Outer limits');
    const ids = [], edges = new Set(), positions = new Map();
    for (let i = 0; i < vertices.length; i += 4) {
      const key = vertices.subarray(i, i + 3).join();
      if (!positions.has(key)) positions.set(key, positions.size);
      ids.push(positions.get(key));
      check(Math.abs(Math.hypot(...normals.subarray(i, i + 3)) - 1) < 1e-6, 'Extrusion normal length');
    }
    let area = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3);
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const key = ids[u] + ':' + ids[v];
        check(!edges.has(key), 'Duplicate face edge');
        edges.add(key);
      }
      const delta = j => [0, 1, 2].map(k => vertices[4 * j + k] - vertices[4 * a + k]);
      const [x, y, z] = delta(b), [u, v, w] = delta(c);
      const normal = [y * w - z * v, z * u - x * w, x * v - y * u];
      for (const j of [a, b, c]) {
        check(normal.reduce((sum, d, k) => sum + d * normals[j * 4 + k], 0) > 0, 'Inverted extrusion triangle');
      }
      if (normal[1] > 0 && !normal[0] && !normal[2]) area += normal[1] / 2;
    }
    for (const key of edges) check(edges.has(key.split(':').reverse().join(':')), 'Crack in extrusion');
    if (!shape.bevelRadius && !shape.section) check(Math.abs(area - sample.signedArea) < 1e-8, 'Table cap area');
    check(texcoords[0] === 0 && texcoords.includes(shape.trimRepeats || Math.fround(sample.perimeter)), 'Side UV seam');
    const pick = x => mesh.hitTest([x, 1, 0, 1], [0, -1, 0, 0]);
    check(pick(0) && !pick(0.35), 'Scallop cutaway picking');
    const { tangents } = await mesh.prepareTangents();
    check(tangents.every(Number.isFinite) && tangents.every((t, i) => i % 4 !== 3 || Math.abs(t) === 1),
      'Extrusion tangent frames');
  }
  // Split a straight side at the seam. Both UV copies must have the same
  // shading and position even though one lies at the end of the trim tile.
  const square = shapes.sweep.defaults;
  const seam = buildGeometry({ ...square, trimRepeats: 12, capTop: false, capBottom: false,
    outline: [{ x: 0, z: -0.5 }, ...square.outline.slice(1), square.outline[0]] });
  const { normals, vertices, texcoords } = snapshot(seam);
  const end = texcoords.findIndex((u, i) => i % 2 === 0 && u === 12) / 2;
  check(end > 0, 'Missing trim endpoint');
  for (let i = 0; i < seam.vertexCount - end; i++) {
    for (const data of [normals, vertices]) {
      check(data.subarray(4 * i, 4 * i + 4).join() === data.subarray(4 * (end + i), 4 * (end + i + 1)).join(),
        'Tangent-continuous join split at UV seam');
    }
  }
  const rotated = buildGeometry({ ...rim, capRotation: 90, capScaleU: 2, capOffsetU: 0.5, edgeOffsetU: 0.25 });
  const mapped = snapshot(rotated);
  const frames = await rotated.prepareTangents();
  check(mapped.texcoords[0] === 0.25 && mapped.texcoords.includes(96.25), 'Trim phase');
  for (const i of mapped.indices.subarray(rotated.edgeIndexCount)) {
    check(Math.abs(mapped.texcoords[2 * i] - (2 * mapped.vertices[4 * i + 2] + 0.5)) < 1e-6 &&
      Math.abs(mapped.texcoords[2 * i + 1] + mapped.vertices[4 * i]) < 1e-6, 'Cap inlay projection');
    check(frames.tangents[4 * i + 2] > 0.999, 'Cap tangent did not follow rotated grain');
  }
  const open = buildGeometry({ ...rounded, capTop: false, capBottom: false });
  check(!open.hitTest([0, 1, 0, 1], [0, -1, 0, 0]), 'Unexpected cap');
  const wide = buildGeometry({ ...rounded, bevelSegments: 64, tolerance: 0.00001 });
  check(wide.indexFormat === 'uint32' && open.indexFormat === 'uint16', 'Extrusion index width');
  rejects(() => resolveGeometry({ ...top, height: 1, bevelRadius: 0.2 }), 'oversized outline bevel');
  rejects(() => resolveGeometry({ ...rounded, height: 0.01 }), 'zero wall height');
  rejects(() => resolveGeometry({ ...rounded, bevelRadius: 1e-12 }), 'tiny bevel');
}

export function verifyExtrusionSharing(check) {
  const leases = [];
  function acquire(geometry) {
    const lease = geometryManager.acquireMesh(geometry, 0, () => {});
    leases.push(lease);
    return lease.batch;
  }
  try {
    const moulding = acquire(rim);
    check(moulding === acquire({ ...rim, capRotation: 360 }), 'Equivalent grain split geometry');
    check(moulding !== acquire({ ...rim, edgeScaleV: 2 }), 'Edge scale missing from key');
    const split = geometryManager.acquireMesh(rim, 0, () => {}, 1);
    leases.push(split);
    const above = [0, 1, 0, 1], down = [0, -1, 0, 0];
    check(split.batch.resource === moulding.resource && split.edge.batch.resource === moulding.resource
      && split.batch.hitTest(above, down) && !split.edge.batch.hitTest(above, down), 'Cap picking range');
    const side = [1, 0.02, 0, 1], across = [-1, 0, 0, 0];
    check(split.edge.batch.hitTest(side, across) && !split.batch.hitTest(side, across), 'Edge picking range');
    check(moulding === acquire(JSON.parse(JSON.stringify(rim))), 'Identical sweeps did not share');
    check(moulding !== acquire({ ...rim, trimRepeats: 48 }), 'Repeat count omitted from key');
    const edited = section.map((p, i) => i === 2 ? { ...p, sharp: false } : p);
    check(moulding !== acquire({ ...rim, section: edited }), 'Crease omitted from key');
    const batch = acquire(top);
    for (let i = 1; i < 100; i++) {
      check(acquire(JSON.parse(JSON.stringify(top))) === batch, 'Repeated table geometry did not share');
    }
    check(acquire({ ...top, bevelSegments: 64 }) === batch, 'Inactive bevel split');
    check(acquire(rounded) !== batch && acquire({ ...top, tolerance: 0.001 }) !== batch, 'Geometry key collision');
    const outline = [...top.outline.slice(1), top.outline[0]];
    check(acquire({ ...top, outline }) !== batch && acquire(top) === batch, 'Seam identity or rejoin');
  } finally {
    for (const lease of leases) lease.release();
  }
}
