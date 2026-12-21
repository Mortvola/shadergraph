import { buildLeg, height, methods, sampleLeg, sides, stations, steps } from './cabriole.mjs';
import { GeometryResource } from '../../src/Renderer/Drawables/GeometryResource';
import MeshBatchPool from '../../src/Renderer/MeshBatchPool';

// Compare both edges of the built strip at each original station. The
// maximum over viewing angles is the centre error plus the radius error.
function deviation(rows) {
  return Math.max(...stations.map(([y, x, r]) => {
    const index = Math.max(1, rows.findIndex(row => row.y >= y));
    const a = rows[index - 1], b = rows[index], t = (y - a.y) / (b.y - a.y);
    const at = key => a[key] + t * (b[key] - a[key]);
    return Math.hypot(at('x') - x, at('z')) + Math.abs(at('r') - r);
  }));
}

function bestReducedLoft() {
  let best = Infinity;
  const last = stations.length - 1;
  // Fix both endpoints and test every proper subset of the six interior rows.
  for (let mask = 0; mask < (1 << (last - 1)) - 1; mask++) {
    const profile = stations.filter((_, i) => !i || i === last || (mask & (1 << (i - 1))));
    best = Math.min(best, deviation(sampleLeg('Loft', profile)));
  }
  return best;
}

export async function verifyCabriole(check, snapshot, rejects, device) {
  const stride = sides + 1;
  const knee = 5 * steps;
  rejects(() => buildLeg('Loft', [stations[0], stations[0], stations.at(-1)]), 'coincident stations');
  rejects(() => buildLeg('Loft', [[0, 0, 0], stations.at(-1)]), 'collapsed foot');
  const result = { reducedError: bestReducedLoft() };
  check(result.reducedError > 1, 'A smaller station subset met the silhouette tolerance');
  for (const method of methods) {
    const mesh = buildLeg(method);
    const { vertices, normals, indices, texcoords } = snapshot(mesh);
    const rows = sampleLeg(method);
    const { tangents } = await mesh.prepareTangents();
    check(mesh.bounds.min[1] === 0 && mesh.bounds.max[1] === Math.fround(height / 1000), 'Leg contact planes');
    check(tangents.every(Number.isFinite) && tangents.every((v, i) => i % 4 !== 3 || Math.abs(v) === 1),
      'Leg tangent basis');
    const positions = [], edges = new Set();
    for (let i = 0; i < vertices.length; i += 4) {
      positions.push(vertices.subarray(i, i + 3).join(','));
      check(Math.abs(Math.hypot(...normals.subarray(i, i + 3)) - 1) < 1e-6, 'Leg normal length');
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3);
      const delta = p => [0, 1, 2].map(k => vertices[4 * p + k] - vertices[4 * a + k]);
      const [x, y, z] = delta(b), [u, v, w] = delta(c);
      const face = [y * w - z * v, z * u - x * w, x * v - y * u];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        check(face.reduce((sum, value, k) => sum + value * normals[p * 4 + k], 0) > 0, 'Leg face winding');
        const key = positions[p] + '/' + positions[q];
        check(!edges.has(key), 'Repeated leg edge');
        edges.add(key);
      }
    }
    for (const edge of edges) check(edges.has(edge.split('/').reverse().join('/')), 'Open leg edge');
    for (let j = 0; j < rows.length; j++) {
      const a = j * stride, b = a + sides;
      check(positions[a] === positions[b] && texcoords[a * 2] === 0 && texcoords[b * 2] === 1
        && normals.subarray(4 * a, 4 * a + 3).every((v, k) => v === normals[4 * b + k]), 'Leg seam');
    }
    const row = rows[knee];
    const hit = mesh.hitTest([0.055, 0.323, 1, 1], [0, 0, -1, 0]);
    check(!!hit === (method === 'Loft'), 'Knee silhouette picking');
    const error = deviation(rows);
    check((error <= 1) === (method === 'Loft'), 'Unexpected station fit');
    result[method] = { error, kneeX: row.x, kneeZ: row.z, kneeRadius: row.r };
    if (method !== 'Loft') continue;
    stations.forEach(([y, x, r], i) => {
      const ring = rows[i * steps];
      check(ring.y === y && ring.x === x && ring.r === r, 'Lost loft station');
    });
    check(mesh.hitTest([0.014, -1, 0, 1], [0, 1, 0, 0])?.point[1] === 0, 'Sole picking');
    // Reflect the same local surface into each corner. Allow 70 mm
    // between the attachment axis and the outside of the tabletop.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      let contact = 0;
      for (let i = 0; i < vertices.length; i += 4) {
        const x = sx * (0.2856 + vertices[i]), z = sz * (0.565 + vertices[i + 2]);
        if (vertices[i + 1] === 0) contact++;
        check(Math.abs(x) <= 0.3556 && Math.abs(z) <= 0.635, 'Leg exceeds tabletop envelope');
      }
      check(contact === 2 * stride, 'Incomplete sole contact');
    }
    const resource = new GeometryResource(device, mesh);
    const pool = new MeshBatchPool(resource);
    const copies = Array.from({ length: 100 }, () => pool.reserve(1));
    try {
      const batch = copies[0];
      check(copies.every(copy => copy === batch) && batch.users === 100, 'Identical legs split');
      const edited = stations.map(([y, x, r], i) => [y, i === 5 ? 18 : x, r]);
      const changed = new GeometryResource(device, buildLeg(method, edited));
      const other = new MeshBatchPool(changed);
      const replacement = other.reserve(1);
      pool.release(copies.pop());
      check(replacement.mesh.vertexBuffer !== batch.mesh.vertexBuffer && batch.users === 99
        && changed.data.bounds.max[0] < mesh.bounds.max[0], 'Knee edit leaked into siblings');
      other.release(replacement);
      changed.release();
      copies.push(pool.reserve(1));
      check(changed.released && copies.at(-1) === batch && batch.users === 100, 'Leg did not rejoin');
      result.geometry = { vertices: mesh.vertexCount, triangles: mesh.indexCount / 3,
        bytes: Object.values(snapshot(mesh)).reduce((n, a) => n + a.byteLength, 0) };
    } finally {
      for (const batch of copies) pool.release(batch);
      resource.release();
    }
    check(resource.released, 'Leg resource leak');
  }
  return result;
}
