import { lathe } from '../../src/Renderer/Drawables/Shapes/lathe';
import { defaultLatheDefinition, resolveLatheDefinition } from '../../src/Renderer/Drawables/Shapes/LatheDefinition';
import { capsule, defaultCapsuleDefinition } from '../../src/Renderer/Drawables/Shapes/capsule';
import { sphere, defaultSphereDefinition } from '../../src/Renderer/Drawables/Shapes/sphere';
import { cone, defaultConeDefinition } from '../../src/Renderer/Drawables/Shapes/cone';
import { cylinder as buildCylinder, defaultCylinderDefinition, resolveCylinderDefinition }
  from '../../src/Renderer/Drawables/Shapes/cylinder';
import { revolve } from '../../src/Renderer/Drawables/Shapes/revolve';

export function verifyRevolution({ check, snapshot, rejects }) {
  const ring = (radius, y, normal) => ({ radius, y, normal });
  const cylinder = [ring(2, 3), ring(2, 7)];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const difference = (a, b) => a.map((v, i) => v - b[i]);

  // Weld by the exact stored position. UV seams, sharp joins and split poles
  // must all pair up, except along explicitly open ends.
  function inspect(mesh, openEdges = 0) {
    const { vertices, normals, texcoords, indices } = snapshot(mesh);
    const positions = [], directions = [], ids = [];
    const welded = new Map(), edges = new Set();
    check(texcoords.every(v => v >= 0 && v <= 1), 'Revolution UV range');
    for (let i = 0; i < mesh.vertexCount; i++) {
      const point = Array.from(vertices.subarray(i * 4, i * 4 + 3));
      const direction = Array.from(normals.subarray(i * 4, i * 4 + 3));
      check(Math.abs(dot(direction, direction) - 1) < 1e-6, 'Non-unit revolution normal');
      const key = point.join();
      if (!welded.has(key)) welded.set(key, i);
      ids.push(welded.get(key));
      positions.push(point);
      directions.push(direction);
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const [x, y, z] = difference(positions[b], positions[a]);
      const [u, v, w] = difference(positions[c], positions[a]);
      const cross = [y * w - z * v, z * u - x * w, x * v - y * u];
      check([a, b, c].every(k => dot(cross, directions[k]) > 0), 'Inverted or collapsed revolution triangle');
      const du = k => texcoords[2 * k] - texcoords[2 * a];
      const dv = k => texcoords[2 * k + 1] - texcoords[2 * a + 1];
      check(du(b) * dv(c) - du(c) * dv(b) < 0, 'Inverted or collapsed revolution UVs');
      for (const [from, to] of [[a, b], [b, c], [c, a]]) {
        const edge = ids[from] * mesh.vertexCount + ids[to];
        check(!edges.has(edge), 'Duplicate revolution edge');
        edges.add(edge);
      }
    }
    let boundaries = 0;
    for (const edge of edges) {
      const from = Math.floor(edge / mesh.vertexCount), to = edge % mesh.vertexCount;
      if (!edges.has(to * mesh.vertexCount + from)) boundaries++;
    }
    check(boundaries === openEdges, 'Unexpected revolution boundary count ' + boundaries);
    return { positions, directions, texcoords };
  }

  const point = (radius, height, sharp = false) => ({ radius, height, sharp });
  const turn = (profile, options) => lathe({ ...defaultLatheDefinition, profile, ...options });
  function sameSurface(actual, expected, label) {
    const buffers = snapshot(actual);
    for (const [name, values] of Object.entries(snapshot(expected))) {
      check(buffers[name].length === values.length && values.every((v, i) => buffers[name][i] === v),
        label + ' ' + name);
    }
  }
  sameSurface(lathe(), buildCylinder(), 'Default Lathe cylinder');
  sameSurface(turn([point(0.5, 9, true), point(0, 10, true)]), cone(), 'Translated Lathe cone');

  // The underside and upper shelf of a turned leg have opposite winding.
  // Each step adds its radial width to profile distance even with no rise.
  for (const sharp of [true, false]) {
    const leg = turn([point(1, 0), point(1, 1, sharp), point(2, 1, sharp),
      point(2, 2, sharp), point(1, 2, sharp), point(1, 3)]);
    const { positions, directions, texcoords } = inspect(leg);
    check(leg.bounds.min.join() === '-2,-1.5,-2' && leg.bounds.max.join() === '2,1.5,2', 'Lathe bounds');
    check(leg.vertexCount === (sharp ? 12 : 8) * 33 && leg.indexCount === 36 * 32, 'Lathe collar topology');
    const rings = sharp ? [0, 1, 1, 2, 2, 3, 3, 4, 4, 5] : [0, 1, 2, 3, 4, 5];
    for (const [j, distance] of rings.entries()) {
      const first = j * 33;
      check(positions[first].join() === positions[first + 32].join()
        && directions[first].join() === directions[first + 32].join()
        && texcoords[first * 2] === 0 && texcoords[(first + 32) * 2] === 1
        && texcoords[first * 2 + 1] === Math.fround(1 - distance / 5), 'Lathe collar UV seam');
    }
    const vertical = rings.map((_, j) => directions[j * 33][1]);
    if (sharp) check(vertical.join() === '0,0,-1,-1,0,0,1,1,0,0', 'Sharp collar normals');
    else check(vertical.every((y, i) => Math.abs(y - [0, -1, -1, 1, 1, 0][i] * Math.SQRT1_2) < 1e-6),
      'Smooth collar normals');
    for (const side of [1, -1]) {
      const hit = leg.hitTest([1.5, 3 * side, 0.1], [0, -side, 0]);
      check(Math.abs(hit?.t - 2.5) < 1e-5, 'Lathe collar picking');
    }
  }
  const finial = turn([point(0, -2), point(0.8, -1), point(1, 0), point(0.6, 1), point(0, 2)],
    { radialSegments: 17 });
  inspect(finial);
  check(finial.indexCount === 18 * 17, 'Lathe finial pole topology');
  const vase = [point(0.7, 0), point(1.25, 1), point(0.45, 2), point(0.6, 2.5)];
  for (const capBottom of [true, false]) {
    const open = turn(vase, { capBottom, capTop: false, radialSegments: 13 });
    const { directions } = inspect(open, capBottom ? 13 : 26);
    for (let i = 0; i < vase.length; i++) {
      check(directions[14 * i].join() === directions[14 * i + 13].join(), 'Vase normal seam');
    }
    const hit = open.hitTest([0.1, 3, 0.05], [0, -1, 0]);
    check(capBottom ? Math.abs(hit?.t - 4.25) < 1e-5 : !hit, 'Open vase picking');
  }
  inspect(turn([point(0, 0), point(0.5, 0), point(1, 0), point(1, 1), point(0, 1)]));
  inspect(turn([point(2, 0), point(1, 0), point(1, 1), point(2, 1)],
    { capBottom: false, capTop: false, radialSegments: 3 }), 6);
  const denseProfile = Array.from({ length: 256 }, (_, i) => point(1 + i % 2, i, true));
  const denseLathe = turn(denseProfile, { radialSegments: 512 });
  check(denseLathe.indexFormat === 'uint32' && denseLathe.vertexCount === 262656 && denseLathe.indexCount === 786432,
    'Maximum Lathe detail');
  for (const profile of [
    [point(1, 0), point(2, 0)], [point(1, 0), point(1, 0), point(1, 1)],
    [point(1, 0), point(2, 0), point(1, 0), point(1, 1)],
    [point(2, 0), point(1, 0), point(1, 1)], [point(1, 0), point(1, 1), point(2, 1)],
    [point(1 + 2 ** -24 - 1e-9, 0), point(1 + 2 ** -24 + 1e-9, 0), point(1, 1)],
    [point(1, 0), point(1, 1e-12), point(1, 1)], [...denseProfile, point(2, 256)],
  ]) {
    rejects(() => resolveLatheDefinition({ ...defaultLatheDefinition, profile }), 'invalid Lathe definition');
    rejects(() => turn(profile), 'invalid Lathe surface');
  }

  const unit = revolve(cylinder);
  check(unit.vertexCount === 132 && unit.indexCount === 384, 'Default radial detail');
  check(unit.bounds.min.join() === '-2,-2,-2' && unit.bounds.max.join() === '2,2,2', 'Centered cylinder');
  const shifted = revolve([ring(1, 1e16), ring(1, 1e16 + 2)]);
  check(shifted.bounds.min[1] === -1 && shifted.bounds.max[1] === 1, 'Large profile offset');
  check(unit.hitTest([0, 0, 5], [0, 0, -1])?.t === 3, 'Side picking');
  for (const n of [3, 7, 32, 512]) {
    for (const capBottom of [false, true]) for (const capTop of [false, true]) {
      const mesh = revolve(cylinder, { radialSegments: n, capBottom, capTop });
      const caps = Number(capBottom) + Number(capTop);
      check(mesh.vertexCount === (2 + caps) * (n + 1) && mesh.indexCount === (2 + caps) * 3 * n,
        'Cylinder topology');
      const { positions, directions, texcoords } = inspect(mesh, (2 - caps) * n);
      for (const offset of [0, n + 1]) {
        check(positions[offset].join() === positions[offset + n].join() && positions[offset][2] === -2
          && directions[offset].join() === directions[offset + n].join()
          && texcoords[2 * offset] === 0 && texcoords[2 * (offset + n)] === 1, 'Side seam');
      }
      for (const sign of [-1, 1]) {
        const hit = mesh.hitTest([0.12, sign * 5, 0.15], [0, -sign, 0]);
        const near = sign === 1 ? capTop : capBottom;
        check(near ? Math.abs(hit?.t - 3) < 1e-5 : !hit || hit.t > 6, 'Independent caps');
      }
    }
    for (const [lo, hi] of [[1, 0], [0, 1], [1, 0.5], [0.5, 1], [1, 1]]) {
      for (const capBottom of [false, true]) for (const capTop of [false, true]) {
        const mesh = cone({ bottomRadius: lo, topRadius: hi, height: 2, radialSegments: n, capBottom, capTop });
        const rings = Number(lo > 0) + Number(hi > 0);
        const disks = Number(lo > 0 && capBottom) + Number(hi > 0 && capTop);
        const { directions } = inspect(mesh, (rings - disks) * n);
        check(mesh.indexCount === (rings + disks) * 3 * n, 'Frustum topology');
        const normal = directions[lo ? 0 : n];
        check(Math.abs(normal[1] - (lo - hi) / Math.hypot(2, lo - hi)) < 1e-6, 'Frustum slope');
      }
    }
  }

  const pointed = cone();
  check(pointed.vertexCount === 98 && pointed.indexCount === 192, 'Default cone topology');
  check(pointed.hitTest([0, 0, 1], [0, 0, -1])?.t === 0.75, 'Picked incorrect taper');
  check(!pointed.hitTest([0.3, 0, 1], [0, 0, -1]), 'Picked outside cone');
  const shade = cone({ ...defaultConeDefinition, topRadius: 0.25, capTop: false, capBottom: false });
  check(!shade.hitTest([0.125, 1, 0], [0, -1, 0]), 'Open shade blocks an axial ray');
  const ball = sphere();
  check(ball.bounds.min.join() === '-0.5,-0.5,-0.5' && ball.bounds.max.join() === '0.5,0.5,0.5',
    'Default sphere bounds');
  const hit = ball.hitTest([0, 0, 2, 1], [0, 0, -1, 0]);
  check(Math.abs(hit?.t - 1.5) < 1e-6 && !ball.hitTest([0.45, 0.45, 2, 1], [0, 0, -1, 0]),
    'Sphere picking ignored curvature');
  for (const [radialSegments, verticalSegments] of [[3, 2], [7, 3], [32, 16], [13, 255], [512, 4]]) {
    const radius = 1.25;
    const mesh = sphere({ radius, radialSegments, verticalSegments });
    const { directions, positions, texcoords } = inspect(mesh);
    check(mesh.vertexCount === (verticalSegments - 1) * (radialSegments + 1) + 2 * radialSegments
      && mesh.indexCount === 6 * radialSegments * (verticalSegments - 1), 'Sphere topology');
    for (const [i, position] of positions.entries()) {
      check(Math.abs(Math.hypot(...position) - radius) < 1e-6
        && Math.hypot(...difference(position.map(v => v / radius), directions[i])) < 1e-6,
      'Sphere analytic surface');
      const latitude = texcoords[2 * i + 1] * Math.PI;
      check(Math.abs(position[1] - radius * Math.cos(latitude)) < 1e-6, 'Sphere latitude UV');
    }
    for (let i = 0; i < radialSegments; i++) {
      const j = mesh.vertexCount - radialSegments + i;
      const u = Math.fround((i + 0.5) / radialSegments);
      check(texcoords[2 * i] === u && texcoords[2 * j] === u && directions[i][1] === -1
        && directions[j][1] === 1, 'Sphere pole split');
    }
  }
  const denseSphere = sphere({ radius: 1, radialSegments: 512, verticalSegments: 256 });
  check(denseSphere.indexFormat === 'uint32' && denseSphere.vertexCount === 131839, 'Dense sphere indices');
  for (const verticalSegments of [1, 2.5, 257, NaN, Infinity]) {
    rejects(() => sphere({ ...defaultSphereDefinition, verticalSegments }), 'invalid vertical segments');
  }
  for (const radius of [0, -1, 1e-42, 1e40, NaN]) {
    rejects(() => sphere({ ...defaultSphereDefinition, radius, verticalSegments: 256 }), 'invalid sphere radius');
  }
  const bolster = capsule();
  check(bolster.bounds.min.join() === '-0.5,-1,-0.5' && bolster.bounds.max.join() === '0.5,1,0.5'
    && bolster.vertexCount === 592 && bolster.indexCount === 3072, 'Default capsule');
  check(Math.abs(bolster.hitTest([0, 0.25, 2, 1], [0, 0, -1, 0])?.t - 1.5) < 1e-6
    && !bolster.hitTest([0.45, 0.95, 2, 1], [0, 0, -1, 0]), 'Capsule picking');
  for (const [radialSegments, hemisphereSegments, height] of [[3, 1, 3], [7, 3, 4], [32, 8, 2], [11, 128, 5]]) {
    const mesh = capsule({ radius: 1, height, radialSegments, hemisphereSegments });
    const halfBody = height / 2 - 1;
    const rings = 2 * hemisphereSegments - Number(!halfBody);
    check(mesh.vertexCount === rings * (radialSegments + 1) + 2 * radialSegments
      && mesh.indexCount === 6 * radialSegments * rings, 'Capsule topology');
    const { directions, positions } = inspect(mesh);
    positions.forEach(([x, y, z], i) => {
      const expected = [x, y - Math.sign(y) * Math.min(Math.abs(y), halfBody), z];
      check(Math.hypot(...difference(directions[i], expected)) < 1e-6, 'Capsule analytic normal');
    });
  }
  const reference = snapshot(ball);
  for (const height of [0.25, 1]) {
    const collapsed = snapshot(capsule({ ...defaultCapsuleDefinition, height }));
    for (const key of ['vertices', 'normals', 'texcoords', 'indices']) {
      check(collapsed[key].length === reference[key].length
        && collapsed[key].every((value, i) => value === reference[key][i]), 'Capsule sphere limit ' + key);
    }
  }
  const denseCapsule = capsule({ radius: 1, height: 3, radialSegments: 512, hemisphereSegments: 128 });
  check(denseCapsule.indexFormat === 'uint32' && denseCapsule.vertexCount === 132352, 'Dense capsule indices');
  for (const hemisphereSegments of [0, 1.5, 129, NaN]) {
    rejects(() => capsule({ ...defaultCapsuleDefinition, hemisphereSegments }), 'invalid hemisphere segments');
  }
  for (const height of [0, -1, 1.00000001, 1e12, NaN, Infinity]) {
    rejects(() => capsule({ ...defaultCapsuleDefinition, height }), 'invalid capsule height');
  }

  for (const sharp of [false, true]) {
    const middle = { radius: 2, y: 0, sharp };
    const mesh = revolve([ring(1, -1), middle, ring(1, 1)]);
    const { directions } = inspect(mesh);
    check(mesh.vertexCount === (sharp ? 6 : 5) * 33, 'Split only sharp joins');
    check(sharp ? directions[33][1] < 0 && directions[66][1] > 0 : directions[33][1] === 0, 'Join normals');
  }
  // Check both wall and cap collapse, including simultaneous collapse to
  // two poles and a single equator, and full-height one-ended bevels.
  for (const bevelSegments of [1, 2, 6, 64]) {
    for (const [capBottom, capTop] of [[true, true], [true, false], [false, true], [false, false]]) {
      const ends = Number(capBottom) + Number(capTop);
      for (const [radius, height, bevelRadius] of [[1, 2, 0.25], [1, 3, 4], [2, 1, 4], [1, 2, 1], [1, 1, 1]]) {
        const input = { ...defaultCylinderDefinition, radius, height, bevelRadius, bevelSegments, capTop, capBottom };
        const b = ends ? Math.min(radius, height / ends, bevelRadius) : 0;
        const effective = resolveCylinderDefinition(input);
        check(effective.bevelRadius === b && effective.bevelSegments === (ends ? bevelSegments : 1),
          'Wrong rim limit');
        const mesh = buildCylinder(input);
        const { positions, directions } = inspect(mesh, (2 - ends) * 32);
        const bands = ends * bevelSegments + Number(height > ends * b);
        const poles = radius === b ? ends : 0;
        check(mesh.indexCount === 32 * 3 * (2 * bands + ends - 2 * poles), 'Rim triangle count');
        check(mesh.bounds.max.join() === [radius, height / 2, radius].join()
          && mesh.bounds.min.join() === [-radius, -height / 2, -radius].join(), 'Rim changed bounds');
        if (!ends || bevelSegments === 1) continue;
        for (const [i, [x, y, z]] of positions.entries()) {
          const distance = Math.hypot(x, z);
          const radial = Math.max(0, distance - (radius - b));
          const vertical = y - Math.max(-height / 2 + (capBottom ? b : 0),
            Math.min(height / 2 - (capTop ? b : 0), y));
          const offset = [distance ? radial * x / distance : 0, vertical, distance ? radial * z / distance : 0];
          check(Math.abs(Math.hypot(...offset) - b) < 1e-6 && dot(offset, directions[i]) > b - 1e-6,
            'Rim surface or normal discontinuity');
        }
      }
    }
  }
  const rim = { ...defaultCylinderDefinition, bevelRadius: 0.15 };
  const chamfer = inspect(buildCylinder({ ...rim, bevelSegments: 1 }));
  check(chamfer.positions[33].join() === chamfer.positions[66].join()
    && chamfer.directions[33][1] < -0.7 && chamfer.directions[66][1] === 0, 'Chamfer crease');
  check(buildCylinder(rim).hitTest([0, 0.49, 1], [0, 0, -1]).t > 0.55, 'Picked a removed corner');
  const large = buildCylinder({ ...rim, radialSegments: 512, bevelSegments: 64 });
  check(large.indexFormat === 'uint32' && large.vertexCount === 132 * 513, 'Large rim index format');
  for (const bevelRadius of [-1, NaN, Infinity, 1e-10, 0.4999999999]) {
    rejects(() => buildCylinder({ ...rim, bevelRadius }), 'invalid bevel radius');
  }

  const dense = revolve(Array.from({ length: 128 }, (_, i) => ring(1, i)), { radialSegments: 512 });
  check(dense.indexFormat === 'uint32' && Math.max(...snapshot(dense).indices.slice(-6)) > 65535,
    'Large revolution indices');
  for (const radialSegments of [2, 3.5, 513, NaN, Infinity]) {
    rejects(() => revolve(cylinder, { radialSegments }), 'radial segments');
  }
  rejects(() => revolve(new Array(4100).fill(ring(1, 0)), { radialSegments: 512 }), 'oversized profile');
  for (const profile of [
    [], [ring(1, 0)], [ring(0, 0), ring(0, 1)], [ring(-1, 0), ring(1, 1)], [ring(Infinity, 0), ring(1, 1)],
    [ring(1, 0), ring(1, NaN)], [ring(1, 0), ring(1, 0)], [ring(1, 1), ring(1, 0)],
    [ring(1, -1), ring(0, 0), ring(1, 1)], [ring(1e-48, 0), ring(1, 1)],
    [ring(1, 0), ring(1, 1e-10), ring(1, 1)], [ring(1, 0), ring(1, 1), ring(1e12, 2)],
    [ring(1, 0), ring(1 + 1e-12, 1)], [ring(1, 0), ring(1, 1e40)],
    [ring(1, 0, [0, 0]), ring(1, 1)], [ring(1, 0, [-1, 0]), ring(1, 1)],
  ]) rejects(() => revolve(profile), 'invalid rotational profile');
}
