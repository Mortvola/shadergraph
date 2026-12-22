/* global window, document, performance, setTimeout, Response, fetch */
import { defaultCylinderDefinition } from '../../src/Renderer/Drawables/Shapes/cylinder';
import { verifyAtlas } from './lightmap-atlas.mjs';
import { validateCharts, verifyCharts } from './lightmap-charts.mjs';
import { verifyOrganic } from './organic-checks.mjs';
import { verifyCabriole } from './cabriole-checks.mjs';
import { verifyTangents } from './tangents.mjs';
import { verifyExtrusion, verifyExtrusionSharing } from './extrusion.mjs';
import { verifyRevolution } from './revolve.mjs';
import { verifyInstanceCapacity } from './instance-capacity.mjs';
import { lifecycleCycles } from './mesh-lifecycle.mjs';
import { verifyGeometryLifetime } from './geometry-lifetime.mjs';
import { trackGeometry } from './geometry-probe.mjs';
import foldUrl from './fixtures/fold.fbx?url';
import Http from '../../src/Http/src';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import Renderer from '../../src/Renderer/Renderer';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import MeshProps from '../../src/Renderer/Properties/MeshProps';
import { gpu } from '../../src/Renderer/Gpu';
import { cube } from '../../src/Renderer/Drawables/Shapes/cube';
import { box, defaultBoxDefinition, resolveBoxDefinition } from '../../src/Renderer/Drawables/Shapes/box';
import { GeometryBuilder, maxGeometryVertices, maxGeometryIndices } from '../../src/Renderer/Drawables/Geometry';
import { plane } from '../../src/Renderer/Drawables/Shapes/plane';
import { buildFbxGeometry } from '../../src/Fbx/Geometry';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import ModelManager from '../../src/Renderer/Models/ModelManager';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function read(surface, key) {
  const buffer = new ArrayBuffer(surface.byteLength(key));
  surface.copyTo(key, buffer);
  if (key !== 'indices') return new Float32Array(buffer);
  return surface.indexFormat === 'uint16' ? new Uint16Array(buffer) : new Uint32Array(buffer);
}

function snapshot(surface) {
  return Object.fromEntries(['vertices', 'normals', 'texcoords', 'indices'].map(key => [key, read(surface, key)]));
}

function rejects(fn, label) {
  try {
    fn();
  } catch (error) {
    if (error instanceof RangeError) return;
    throw error;
  }
  throw new Error('Expected rejection of ' + label);
}

function verifyBuilder() {
  for (const [v, i] of [[2, 3], [3, 4], [3.5, 3], [3, 0], [NaN, 3], [3, Infinity],
    [maxGeometryVertices + 1, 3], [3, maxGeometryIndices + 3]]) {
    rejects(() => new GeometryBuilder(v, i), 'capacity ' + [v, i]);
  }
  rejects(() => box(1, -1, 1), 'negative dimension');
  rejects(() => plane(0, 1), 'zero dimension');
  const builder = new GeometryBuilder(3, 3);
  const n = [0, 0, 4], uv = [0, 0];
  rejects(() => builder.addVertex(1e40, 0, 0, n, uv), 'float32 overflow');
  rejects(() => builder.addVertex(0, 0, 0, [0, 0, 0], uv), 'zero normal');
  rejects(() => builder.addVertex(0, 0, 0, [0, 1], uv), 'partial normal');
  rejects(() => builder.addVertex(0, 0, 0, n, [NaN, 0]), 'invalid UV');
  builder.addVertex(-1, 0, 2, n, uv);
  builder.addVertex(5, 0, 2, n, uv);
  builder.addVertex(-1, 3, 2, n, uv);
  rejects(() => builder.finish(), 'incomplete mesh');
  for (const i of [-1, 0.1, 3, 65536, NaN]) rejects(() => builder.addFace([0, 1, i]), 'index ' + i);
  rejects(() => builder.addFace([0, 1]), 'short face');
  rejects(() => builder.addFace([0, 1, 2, 0, 1]), 'unsupported polygon');
  builder.addFace([0, 1, 2]);
  const triangle = builder.finish();
  rejects(() => builder.addFace([0, 1, 2]), 'late face');
  rejects(() => builder.addVertex(0, 0, 0, n, uv), 'late vertex');
  n[2] = 0;
  read(triangle, 'vertices').fill(0);
  check(triangle.computeCentroid().join() === '1,1,2,1', 'Arithmetic vertex mean');
  check(triangle.bounds.min.join() === '-1,0,2' && triangle.bounds.max.join() === '5,3,2', 'Local bounds');
  check(read(triangle, 'normals').join() === '0,0,1,0,0,0,1,0,0,0,1,0', 'Normalized copied normals');
  check(triangle.hitTest([0, 1, 4, 1], [0, 0, -1, 0])?.t === 2, 'Triangle picking');
  const panel = plane(4, 2);
  check(panel.bounds.max.join() === '2,1,0' && panel.bounds.min.join() === '-2,-1,0', 'Flat bounds');
}

async function verifyIndexFormats() {
  const n = [0, 0, 1], uv = [0, 0];
  for (const last of [65535, 65536]) {
    const builder = new GeometryBuilder(65537, 3);
    for (let i = 0; i < 65537; i++) builder.addVertex(i, i % 2, 0, n, uv);
    builder.addFace([0, 1, last]);
    const data = builder.finish();
    const mesh = await Mesh.create(data, 1);
    check(read(data, 'indices')[2] === last, 'Sparse index truncated');
    check(mesh.indexFormat === (last === 65535 ? 'uint16' : 'uint32'), 'Index format at ' + last);
    check(mesh.indexBuffer.size === (last === 65535 ? 8 : 12) && data.indexCount === 3, 'Index alignment');
    mesh.dispose();
  }
  const dense = new GeometryBuilder(3, 65538);
  dense.addVertex(0, 0, 0, n, uv);
  dense.addVertex(1, 0, 0, n, uv);
  dense.addVertex(0, 1, 0, n, uv);
  for (let i = 0; i < 65538; i += 3) dense.addFace([0, 1, 2]);
  check(dense.finish().indexFormat === 'uint16', 'Long list of small indices');
}

function verifyFbxFallbacks() {
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const polygonIndices = [0, 1, -3];
  const data = buildFbxGeometry({ positions, polygonIndices, normals: [0, 0, 0],
    uvIndices: [0, 5], uv: [0.5, 1] });
  check(read(data, 'normals').join() === '0,0,1,0,0,0,1,0,0,0,1,0', 'Missing FBX normals');
  check(read(data, 'texcoords').join() === '0.5,1,0,0,0,0', 'Missing FBX UVs');
  for (const invalid of [[0, 1, -4], [0, 1, 2], [0, -2], [0, 0.5, -3], [0, 0, -1]]) {
    rejects(() => buildFbxGeometry({ positions, polygonIndices: invalid }), 'FBX face ' + invalid);
  }
  const mixed = buildFbxGeometry({ positions, polygonIndices: [0, 1, 2, 0, -2, ...polygonIndices] });
  check(mixed.vertexCount === 3 && mixed.indexCount === 3, 'Supported faces after an FBX n-gon');
}

function verifyShapes() {
  const surface = cube();
  const unit = snapshot(surface);
  check(unit.vertices.length === 96 && unit.normals.length === 96 &&
    unit.texcoords.length === 48 && unit.indices.length === 36, 'Unit cube attribute counts');
  // Each row is the outward normal, then the corners at UV (0,0) and (1,0).
  const faces = [
    [[0, 0, 1], [-1, 1, 1], [1, 1, 1]],
    [[0, 0, -1], [1, 1, -1], [-1, 1, -1]],
    [[1, 0, 0], [1, 1, 1], [1, 1, -1]],
    [[-1, 0, 0], [-1, 1, -1], [-1, 1, 1]],
    [[0, 1, 0], [-1, 1, -1], [1, 1, -1]],
    [[0, -1, 0], [-1, -1, 1], [1, -1, 1]],
  ];
  for (const [face, [normal, left, right]] of faces.entries()) {
    const start = face * 4;
    check(unit.indices.slice(face * 6, face * 6 + 6).map(i => i - start).join() === '0,1,3,1,2,3',
      'Cube winding on face ' + face);
    check(unit.texcoords.slice(start * 2, start * 2 + 8).join() === '0,0,0,1,1,1,1,0', 'Cube UVs');
    for (const [corner, top] of [left, left, right, right].entries()) {
      const offset = (start + corner) * 4;
      const xyz = top.map((value, axis) =>
        ((corner === 1 || corner === 2) && left[axis] === right[axis] && !normal[axis] ? -value : value) / 2);
      check(unit.vertices.slice(offset, offset + 4).join() === [...xyz, 1].join() &&
        unit.normals.slice(offset, offset + 4).join() === [...normal, 0].join(), 'Cube face ' + face);
    }
    const hit = surface.hitTest(normal.map(v => 2 * v), normal.map(v => -v));
    check(hit?.t === 1.5, 'Cube picking on face ' + face);
  }
  verifyBoxes(unit);
}

function verifyBoxes(unit) {
  const { width, height, depth, bevelRadius, bevelSegments } = defaultBoxDefinition;
  check([width, height, depth, bevelRadius, bevelSegments].join() === '1,1,1,0,3', 'Box defaults');
  const board = { ...defaultBoxDefinition, width: 4, height: 0.125, depth: 2.5 };
  for (const [surface, dimensions] of [
    [box(), [1, 1, 1]],
    [box(2, 4, 6), [2, 4, 6]],
    [box(board), [4, 0.125, 2.5]],
    [box({ ...board, bevelSegments: 1 }), [4, 0.125, 2.5]],
    [box({ ...board, bevelSegments: 64 }), [4, 0.125, 2.5]],
  ]) {
    const data = snapshot(surface);
    check(surface.indexFormat === 'uint16' && data.vertices.length === 24 * 4, 'Flat box topology');
    for (const key of ['indices', 'normals', 'texcoords']) {
      check(data[key].join() === unit[key].join(), 'Flat box changed ' + key);
    }
    const scale = [...dimensions, 1];
    check(data.vertices.every((v, i) => v === unit.vertices[i] * scale[i % 4]), 'Box face orientation');
    check(surface.computeCentroid().join() === '0,0,0,1', 'Box center');
    for (const [axis, size] of dimensions.entries()) {
      check(surface.bounds.min[axis] === -size / 2 && surface.bounds.max[axis] === size / 2, 'Box bounds');
      for (const sign of [-1, 1]) {
        const origin = [0, 0, 0], ray = [0, 0, 0];
        origin[axis] = sign * 5;
        ray[axis] = -sign;
        check(surface.hitTest(origin, ray)?.t === 5 - size / 2, 'Box face picking');
        const other = (axis + 1) % 3;
        origin[other] = dimensions[other] / 2 + 0.01;
        check(!surface.hitTest(origin, ray), 'Picked outside box bounds');
      }
    }
  }
  for (const key of ['width', 'height', 'depth']) {
    for (const value of [0, -1, NaN, Infinity, Number.MIN_VALUE, 1e40, '2']) {
      rejects(() => box({ ...board, [key]: value }), key + ' ' + value);
    }
  }
  for (const value of [0, -1, 1.5, 65, Infinity, NaN]) {
    rejects(() => box({ ...board, bevelSegments: value }), 'segments ' + value);
  }
  for (const value of [-1, NaN, Infinity, Number.MIN_VALUE, '0.05']) {
    rejects(() => box({ ...board, bevelRadius: value }), 'radius ' + value);
  }
  verifyBevelLimits();
  for (const bevelSegments of [1, 2, 3, 6, 64]) {
    verifyBevel({ ...board, bevelRadius: 0.05, bevelSegments });
  }
  verifyBevel({ ...board, width: 8, bevelRadius: 0.05 });
  const fine = box({ ...board, bevelRadius: 0.01, bevelSegments: 64 });
  const corner = fine.hitTest([1.996, 0.058, 5, 1], [0, 0, -1, 0]);
  check(corner && corner.t > 3.75 && corner.t < 3.76, 'Missed small corner triangles');
}

function verifyBevelLimits() {
  const source = Object.freeze({ ...defaultBoxDefinition, bevelRadius: 0.2 });
  const thin = Object.freeze({ ...source, height: 0.3 });
  const resolved = resolveBoxDefinition(thin);
  check(resolved.maxBevelRadius === 0.15 && resolved.bevelRadius === 0.15 && thin.bevelRadius === 0.2,
    'Resize rewrote authored radius');
  const restored = { ...thin, height: 1 };
  check(resolveBoxDefinition(restored).bevelRadius === 0.2, 'Resize lost authored bevel');
  const previous = box(thin);
  const before = snapshot(previous);
  const invalid = [
    { ...defaultBoxDefinition, bevelRadius: 0.499999999 },
    { ...defaultBoxDefinition, bevelRadius: 1e-7, bevelSegments: 64 },
    { width: 10000, height: 0.1, depth: 10000, bevelRadius: 0.001, bevelSegments: 64 },
  ];
  for (const definition of invalid) {
    rejects(() => resolveBoxDefinition(definition), 'unrepresentable bevel');
    rejects(() => box(definition), 'unrepresentable geometry');
  }
  const limit = snapshot(box({ ...thin, bevelRadius: 0.15 }));
  const original = snapshot(box(source));
  const after = snapshot(box(restored));
  for (const key of Object.keys(before)) {
    check(read(previous, key).join() === before[key].join() && before[key].join() === limit[key].join(),
      'Invalid edit or clamping changed the previous mesh');
    check(original[key].join() === after[key].join(), 'Restored geometry differs');
  }

  // Exercise each possible set of collapsed axes and each supported detail level.
  for (let bevelSegments = 1; bevelSegments <= 64; bevelSegments++) {
    const mask = 1 + (bevelSegments - 1) % 7;
    verifyBevel({
      width: mask & 1 ? 1 : 4, height: mask & 2 ? 1 : 2, depth: mask & 4 ? 1 : 3,
      bevelRadius: 0.5, bevelSegments,
    });
  }
  verifyBevel(thin);
  verifyBevel({ ...thin, height: 0.1, bevelRadius: 0.05 });
  verifyBevel({ ...source, width: 10000, height: 0.1, depth: 10000, bevelRadius: 0.01, bevelSegments: 2 });
}

function verifyBevel(definition) {
  const { width, height, depth, bevelSegments: n } = definition;
  const half = [width / 2, height / 2, depth / 2].map(Math.fround);
  const radius = Math.min(definition.bevelRadius, width / 2, height / 2, depth / 2);
  const collapsed = [width, height, depth].filter(size => size === 2 * radius).length;
  const faces = [6, 2, 0, 0][collapsed];
  const strips = [12, 8, 4, 0][collapsed];
  const surface = box(definition);
  const { vertices, normals, texcoords, indices } = snapshot(surface);
  const expectedVertices = 4 * faces + 2 * strips * (n + 1) + 4 * (n + 1) * (n + 2);
  check(surface.indexFormat === 'uint16' && surface.vertexCount === expectedVertices
    && indices.length === 6 * faces + 6 * strips * n + 24 * n * n, 'Bevel topology ' + n);
  check(surface.bounds.max.join() === half.join() && surface.bounds.min.join() === half.map(v => -v).join(),
    'Bevel changed outer dimensions');
  check(texcoords.every(v => v >= 0 && v <= 1), 'Bevel UV range');

  // Weld only for the test so UV splits and hard normals cannot hide a crack.
  const tolerance = Math.max(1e-6, Math.max(...half) * 2 ** -23);
  const welded = new Map();
  const ids = [];
  const positions = [];
  const directions = [];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let i = 0; i < surface.vertexCount; i++) {
    const p = Array.from(vertices.subarray(4 * i, 4 * i + 3));
    const normal = Array.from(normals.subarray(4 * i, 4 * i + 3));
    positions.push(p);
    directions.push(normal);
    const key = p.join();
    if (!welded.has(key)) welded.set(key, i);
    const id = welded.get(key);
    ids.push(id);
    const offset = p.map((v, axis) => Math.sign(v) * Math.max(0, Math.abs(v) - (half[axis] - radius)));
    check(Math.abs(Math.hypot(...offset) - radius) < tolerance, 'Bevel radius changed');
    check(Math.abs(dot(normal, normal) - 1) < 1e-6, 'Non-unit normal');
    if (n > 1) {
      check(normal.join() === directions[id].join() && dot(normal, offset) > radius - tolerance, 'Bevel normal seam');
    }
  }

  const edges = new Map();
  const subtract = (a, b) => a.map((v, i) => v - b[i]);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const [x, y, z] = subtract(positions[b], positions[a]);
    const [u, v, w] = subtract(positions[c], positions[a]);
    const cross = [y * w - z * v, z * u - x * w, x * v - y * u];
    check(dot(cross, positions[a]) > 0, 'Inverted or collapsed bevel triangle');
    if (n === 1) {
      check([a, b, c].every(k => dot(cross, directions[k]) > 0.99999 * Math.hypot(...cross)), 'Smooth chamfer');
    }
    const du = k => texcoords[2 * k] - texcoords[2 * a];
    const dv = k => texcoords[2 * k + 1] - texcoords[2 * a + 1];
    check(du(b) * dv(c) - du(c) * dv(b) < 0, 'Flipped or collapsed bevel UVs');
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const edge = ids[from] * surface.vertexCount + ids[to];
      check(!edges.has(edge), 'Duplicate directed bevel edge');
      edges.set(edge, ids[to] * surface.vertexCount + ids[from]);
    }
  }
  for (const reverse of edges.values()) check(edges.has(reverse), 'Open bevel seam');
  const distance = half[2] + 4;
  const pick = (x, y) => surface.hitTest([x, y, distance, 1], [0, 0, -1, 0]);
  check(Math.abs(pick(0, 0)?.t - 4) < tolerance, 'Missed box center');
  check(!pick(half[0] - radius / 10, half[1] - radius / 10), 'Picked a cut-away corner');
  const edge = pick(half[0] - radius / 2, 0);
  check(edge && edge.t > 4 && edge.t < 4 + radius, 'Missed bevel strip');
}

function verifyCylinderCache() {
  const leases = [];
  function acquire(changes) {
    const geometry = { type: 'cylinder', ...defaultCylinderDefinition, ...changes };
    const lease = geometryManager.acquireMesh(geometry, 0, () => {});
    leases.push(lease);
    return lease.batch;
  }
  try {
    check(acquire({}) === acquire({ bevelSegments: 64 }), 'Inactive rim detail split the cache');
    const open = { capBottom: false, capTop: false };
    check(acquire(open) === acquire({ ...open, bevelRadius: 1, bevelSegments: 6 }), 'Open rims split the cache');
    const rounded = acquire({ bevelRadius: 1 });
    check(rounded === acquire({ bevelRadius: 0.5 }), 'Clamped rims split the cache');
    check(rounded !== acquire({ bevelRadius: 0.5, bevelSegments: 4 }), 'Rim detail missing from cache key');
    rejects(() => acquire({ bevelSegments: 65 }), 'invalid rim detail on a cache hit');
  } finally {
    for (const lease of leases) lease.release();
  }
}

async function verifyManagedGeometry(renderer, device) {
  const node = new RenderNode();
  const { counts, live, instances, restore } = trackGeometry(device);
  const unit = { type: 'box', ...defaultBoxDefinition };
  const definition = { ...unit, height: 0.3, bevelRadius: 0.2 };
  const runtime = new MeshProps({ geometry: definition, castShadows: false, materialId: 1 }).runtime;
  const leases = [];
  function acquire(geometry, materialId = 0) {
    const lease = geometryManager.acquireMesh(geometry, materialId, () => {});
    leases.push(lease);
    return lease;
  }
  try {
    const flat = acquire({ ...unit, bevelSegments: 64 });
    const legacy = geometryManager.acquireCube(0, () => {});
    leases.push(legacy);
    check(flat.batch === legacy.batch && acquire(unit).batch === flat.batch, 'Unit box and Cube split');
    rejects(() => acquire({ ...unit, bevelSegments: 0 }), 'invalid detail on cache hit');
    const rounded = acquire(definition);
    const clamped = acquire({ ...definition, bevelRadius: 0.15 });
    const custom = acquire(runtime.geometry, 1);
    check(rounded.batch === clamped.batch, 'Clamped radii split');
    verifySharing(rounded.batch, custom.batch);
    check(counts.builds === 2 && counts.buffers === 8 && instances.size === 9, 'Equivalent meshes rebuilt');

    const variants = [
      { width: 1 + Number.EPSILON }, { height: 0.4 }, { depth: 2 }, { bevelRadius: 0.1 }, { bevelSegments: 4 },
    ].map(change => acquire({ ...definition, ...change }));
    check(new Set([flat, rounded, ...variants].map(lease => lease.batch.vertexBuffer)).size === 7,
      'Distinct geometry keys collided');
    for (const lease of variants) lease.release();
    check(live.size === 8, 'Temporary resources retained');
    const replacement = acquire({ ...definition, width: 1 + Number.EPSILON });
    check(replacement.batch.vertexBuffer !== variants[0].batch.vertexBuffer, 'Reused an evicted buffer');
    replacement.release();

    node.addComponent(await DrawableComponent.create(rounded.batch));
    renderer.scene.addNode(node);
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    rejects(() => acquire({ ...definition, bevelRadius: 1e-12 }), 'unrepresentable replacement');
    renderer.setOutlineMesh(node);
    await renderer.drawScene(performance.now());
    await device.queue.onSubmittedWorkDone();
    check(counts.builds === 8 && counts.buffers === 32 && counts.draws === 2 && !counts.writes,
      'Unexpected managed mesh work ' + JSON.stringify(counts));
  } finally {
    renderer.setOutlineMesh(null);
    renderer.scene.removeNode(node);
    for (const lease of leases) lease.release();
    restore();
  }
  check(!live.size && !instances.size, 'Managed geometry retained buffers');
  return counts;
}

// Exercise the real ASCII parser, transform hierarchy, model cache and Mesh upload.
const fixture = `Objects: {
  Model: 1, "Model::Root", "Mesh" {
  }
  Geometry: 2, "Geometry::Quad", "Mesh" {
    Vertices: *12 {
      a: -1,1,0,-1,-1,0,1,-1,0,1,1,0
    }
    PolygonVertexIndex: *4 {
      a: 0,1,2,-4
    }
    LayerElementNormal: 0 {
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "Direct"
      Normals: *12 {
        a: 0,0,1,0,0,1,0,0,1,0,0,1
      }
    }
    LayerElementUV: 0 {
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "IndexToDirect"
      UV: *8 {
        a: 0,0,0,1,1,1,1,0
      }
      UVIndex: *4 {
        a: 0,1,2,3
      }
    }
  }
}
Connections: {
  C: "OO",1,0
  C: "OO",2,1
}
`;

async function verifyImport() {
  const manager = new ModelManager();
  const get = Http.get;
  let requests = 0;
  Http.get = async url => {
    requests++;
    if (url === '/api/models/8') {
      return new Response(fixture.replace('LayerElementNormal', 'NoNormals').replace('LayerElementUV', 'NoUV'));
    }
    return new Response(fixture);
  };
  try {
    const [model, concurrent] = await Promise.all([manager.getModel(7), manager.getModel(7)]);
    check(model && model === concurrent && model === await manager.getModel(7) && requests === 1,
      'FBX load or cache failed');
    model.updateTransforms();
    const hit = model.modelHitTest([0, 0, 1, 1], [0, 0, -1, 0]);
    check(hit?.node.name === 'Quad' && hit.t === 1, 'Imported quad picking');
    const mesh = snapshot(hit.drawable.mesh);
    check(mesh.indices.join() === '0,1,3,1,2,3' && mesh.texcoords.join() === '0,0,0,1,1,1,1,0' &&
      mesh.normals.join() === Array(4).fill('0,0,1,0').join(), 'Imported quad attributes');
    const frames = await hit.drawable.mesh.prepareTangents();
    check(frames.tangents.every(Number.isFinite) && frames.tangents[3] !== 0, 'Imported tangent');
    const batch = hit.drawable.separateBatch();
    verifySharing(hit.drawable, batch);
    batch.dispose();
    hit.drawable.dispose();
    const bare = await manager.getModel(8);
    check(bare, 'Missing FBX attributes prevented loading');
    bare.updateTransforms();
    const bareHit = bare.modelHitTest([0, 0, 1, 1], [0, 0, -1, 0]);
    check(bareHit, 'Missing FBX attributes prevented picking');
    const bareMesh = snapshot(bareHit.drawable.mesh);
    check(bareMesh.normals.join() === mesh.normals.join() && bareMesh.texcoords.length === 8 &&
      bareMesh.texcoords.every(v => v === 0), 'FBX attribute fallback');
    check((await bareHit.drawable.mesh.prepareTangents()).tangents.every(v => !v), 'Missing UV fallback');
    bareHit.drawable.dispose();
  } finally {
    Http.get = get;
  }
}

// Original binary FBX 7400 fixture with compressed arrays. Two adjacent quads
// share control points across a hard edge. The other mesh has its own model transform.
async function verifyBinaryModel(renderer, device) {
  const manager = new ModelManager();
  const get = Http.get;
  const { counts, live, instances, restore } = trackGeometry(device);
  let requests = 0;
  Http.get = async url => {
    check(url === '/api/models/9', 'Unexpected model request');
    requests++;
    return fetch(foldUrl);
  };
  try {
    const model = await manager.getModel(9);
    check(model && model === await manager.getModel(9) && requests === 1, 'Binary model load or cache');
    renderer.scene.addNode(model);
    renderer.scene.updateTransforms();
    const pick = x => model.modelHitTest([x, 1, 2, 1], [0, 0, -1, 0]);
    const left = pick(-0.6), right = pick(0.6);
    check(left?.node.name === 'Fold' && right?.node.name === 'Triangle' && !pick(0), 'Binary FBX picking');
    const transform = right.node.transform;
    check(Math.abs(transform[1] - 0.2) < 1e-6 && Math.abs(transform[4] + 0.1) < 1e-6,
      'Lost model rotation or nonuniform scale');
    check(validateCharts(left.drawable.mesh).charts.length === 2, 'Binary FBX chart seam');
    validateCharts(right.drawable.mesh);
    const fold = snapshot(left.drawable.mesh);
    const frames = await left.drawable.mesh.prepareTangents();
    check(!frames.split && frames.tangents.length === 32 &&
      Math.abs(frames.tangents[12]) === 1 && Math.abs(frames.tangents[18]) === 1,
    'Binary FBX hard edge tangent directions ' + frames.tangents);
    check(fold.indices.join() === '0,1,3,1,2,3,4,5,7,5,6,7', 'FBX quad winding');
    check(fold.vertices.slice(12, 16).join() === fold.vertices.slice(16, 20).join() &&
      fold.normals.slice(12, 20).join() === '0,0,1,0,1,0,0,0' &&
      fold.texcoords.slice(6, 10).join() === '1,0,0,0', 'FBX hard edge or UV seam merged');
    check(right.drawable.mesh.indexCount === 3 && right.drawable.indexBuffer.size === 8, 'FBX triangle padding');
    for (let i = 0; i < 2; i++) await renderer.drawScene(performance.now());
    await device.queue.onSubmittedWorkDone();
    check(counts.builds === 2 && counts.buffers === 8 && counts.bytes === 472 && !counts.writes &&
      counts.draws === 4 && counts.instances === 4 && live.size === 8 && instances.size === 6,
      'Binary FBX rendering ' + JSON.stringify(counts));
    renderer.scene.removeNode(model);
    manager.modelMap.clear();
    left.drawable.dispose();
    right.drawable.dispose();
    check(!live.size && !instances.size, 'Binary fixture teardown retained buffers');
    return counts;
  } finally {
    Http.get = get;
    restore();
  }
}

function verifySharing(source, batch) {
  for (const key of ['mesh', 'vertexBuffer', 'normalBuffer', 'texcoordBuffer', 'indexBuffer']) {
    check(batch[key] && source[key] === batch[key], 'Expected shared ' + key);
  }
  for (const key of ['modelMatrixBuffer', 'inverseModelMatrixBuffer', 'instanceColorBuffer', 'bindGroup']) {
    check(source[key] !== batch[key], 'Expected independent ' + key);
  }
}

async function measure(renderer, device) {
  const scene = {};
  function node(id, components) {
    const object = SceneObject.fromDescriptor({ id, name: 'Node ' + id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    return new SceneNode(id, 1, object, scene);
  }
  const root = scene.root = node(1, { Transform: {} });
  renderer.scene.addNode(root.renderNode);
  shaderManager.shaders.set(1, { id: 1, descriptor: litDescriptor });
  materialManager.materialItems.set(1, new MaterialItem(materialManager,
    { id: 1, name: 'Fixture', shaderId: 1, properties: [] }));
  let cubeSurface;
  const { counts, restore } = trackGeometry(device, surface => surface === cubeSurface);
  let frame = 0;
  async function draw() {
    renderer.scene.updateTransforms();
    await renderer.drawScene(++frame * 16);
    await device.queue.onSubmittedWorkDone();
  }
  async function ready(nodes) {
    const deadline = performance.now() + 10000;
    while (nodes.some(n => !n.cubeDrawable || n.meshLoading)) {
      check(!scene.treeError && performance.now() < deadline, scene.treeError || 'Cube setup timed out');
      await new Promise(resolve => setTimeout(resolve, 1));
    }
  }
  try {
    const nodes = Array.from({ length: 64 }, (_, i) => {
      const child = node(i + 2, { Transform: { translate: [i % 8, Math.floor(i / 8), 0] }, Cube: {} });
      root.addNode(child);
      return child;
    });
    await ready(nodes);
    const [first, second] = nodes;
    const shared = first.cubeDrawable.drawable;
    cubeSurface = shared.mesh;
    check(nodes.every(n => n.cubeDrawable.drawable === shared), 'Default cube batching');
    check(shared.indexFormat === 'uint16' && counts.builds === 1 && counts.buffers === 4 &&
      counts.bytes === 1032, 'Cold cube geometry ' + JSON.stringify(counts));
    await draw();
    check(counts.draws === 1 && counts.instances === nodes.length, 'Cold draw ' + JSON.stringify(counts));
    const cold = { ...counts };
    const samples = [];
    const warmFrames = 21;
    for (let i = 0; i < warmFrames; i++) {
      const start = performance.now();
      await draw();
      samples.push(performance.now() - start);
    }
    check(counts.draws === cold.draws + warmFrames &&
      counts.instances === cold.instances + warmFrames * nodes.length, 'Steady cube batching');
    const warmDraws = counts.draws;
    first.transformRuntime.setPosition(-2, 0, 0);
    first.cubeRuntime.castShadows = false;
    first.cubeRuntime.materialId = 1;
    await ready([first]);
    verifySharing(shared, first.cubeDrawable.drawable);
    check(!first.cubeDrawable.castShadows && second.cubeDrawable.castShadows, 'Per-placement shadows');
    await draw();
    const mixedDraws = counts.draws - warmDraws;
    check(mixedDraws === 2, 'Material batch count ' + mixedDraws);
    root.removeNode(first);
    first.releaseBindings();
    await draw();
    check(counts.draws === warmDraws + mixedDraws + 1 &&
      counts.instances === (warmFrames + 3) * nodes.length - 1, 'Survivor draw');
    check(!first.cubeDrawable && second.renderNode.modelHitTest([1, 0, 2, 1], [0, 0, -1, 0]),
      'Removing one placement broke the survivor');
    check(counts.builds === cold.builds && counts.bytes === cold.bytes &&
      counts.buffers === cold.buffers && counts.writes === cold.writes,
      'Unexpected geometry rebuild or allocation ' + JSON.stringify(counts));
    renderer.scene.removeNode(root.renderNode);
    for (const child of root.children) child.releaseBindings();
    return { cold, mixedDraws, warmFrames, warmFrameMedianMs: +median(samples).toFixed(3) };
  } finally {
    restore();
  }
}

function median(samples) {
  return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
}

function measureCubeGeneration() {
  // Keep the batch large enough for the browser clock. Exclude device and shader setup.
  function batch() {
    const start = performance.now();
    let indices = 0;
    for (let i = 0; i < 1000; i++) indices += cube().indexCount;
    check(indices === 36000, 'Unexpected cube generation result');
    return performance.now() - start;
  }
  batch();
  return +median(Array.from({ length: 9 }, batch)).toFixed(3);
}

window.verifyGeometry = async () => {
  verifyShapes();
  await verifyExtrusion({ check, snapshot, rejects });
  verifyRevolution({ check, snapshot, rejects });
  verifyBuilder();
  verifyCharts(rejects, snapshot);
  verifyAtlas(rejects);
  verifyFbxFallbacks();
  check(await gpu.ready(), 'WebGPU adapter unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.setCanvas(canvas);
  await verifyTangents(device);
  const result = await measure(renderer, device);
  result.capacity = await verifyInstanceCapacity(check, renderer, device);
  verifyCylinderCache();
  verifyExtrusionSharing(check);
  result.organic = await verifyOrganic(check, device);
  result.cabriole = await verifyCabriole(check, snapshot, rejects, device);
  result.managed = await verifyManagedGeometry(renderer, device);
  await verifyImport();
  result.binaryModel = await verifyBinaryModel(renderer, device);
  await verifyIndexFormats();
  result.lifetimeCycles = lifecycleCycles;
  for (let cycle = 0; cycle < lifecycleCycles; cycle++) {
    const released = await verifyGeometryLifetime(check, renderer);
    if (cycle) check(released === result.releasedBuffers, 'Device lifetime allocation count changed');
    result.releasedBuffers = released;
  }
  const error = await device.popErrorScope();
  check(!error, error?.message);
  return { ...result, thousandCubesMedianMs: measureCubeGeneration() };
};
