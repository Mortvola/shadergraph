/* global GPUBufferUsage, GPUMapMode */
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { GeometryResource } from '../../src/Renderer/Drawables/GeometryResource';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import { shapes } from '../../src/Renderer/Drawables/Shapes/ShapeRegistry';
import { plane } from '../../src/Renderer/Drawables/Shapes/plane';
import { box } from '../../src/Renderer/Drawables/Shapes/box';
import { mappedNormal, transformTangent } from '../../src/Renderer/shaders/functions/tangent';
import { buildFbxGeometry } from '../../src/Fbx/Geometry';
import { check } from '../inspector/input.mjs';

function foldedUV(last, count = 4) {
  const builder = new GeometryBuilder(count, 6);
  const n = [0, 0, 1];
  builder.addVertex(0, 0, 0, n, [0, 0]);
  builder.addVertex(1, 0, 0, n, [1, 0]);
  builder.addVertex(0, 1, 0, n, [0, 1]);
  builder.addVertex(1, 1, 0, n, last);
  for (let i = 4; i < count; i++) builder.addVertex(i, 0, 0, n, [0, 0]);
  builder.addFace([0, 1, 2]);
  builder.addFace([1, 3, 2]);
  return builder.finish();
}

async function checkFrames(data, name) {
  const { tangents, split } = await data.prepareTangents();
  const buffer = new ArrayBuffer(data.byteLength('normals'));
  data.copyTo('normals', buffer);
  const normals = split?.normals ?? new Float32Array(buffer);
  check(tangents.length === normals.length && tangents.every(Number.isFinite), name + ' tangent layout');
  let active = 0;
  for (let i = 0; i < tangents.length; i += 4) {
    const [x, y, z, sign] = tangents.subarray(i, i + 4);
    if (!sign) {
      check(x === 0 && y === 0 && z === 0, name + ' malformed fallback');
      continue;
    }
    check(Math.abs(sign) === 1 && Math.abs(Math.hypot(x, y, z) - 1) < 0.001, name + ' frame length');
    check(Math.abs(x * normals[i] + y * normals[i + 1] + z * normals[i + 2]) < 0.001, name + ' frame angle');
    active++;
  }
  check(active > 0, name + ' lacks usable frames');
  return { tangents, split };
}

async function verifyTransform(device) {
  const module = device.createShaderModule({ code: `
    ${transformTangent}
    ${mappedNormal}
    @group(0) @binding(0) var<storage, read_write> outFrames: array<vec4f>;
    @compute @workgroup_size(1) fn main() {
      let normal = vec3f(0,0,1);
      let frame = vec4f(1,0,0,1);
      let reflected = mat3x3f(vec3f(0,-2,0), vec3f(-3,0,0), vec3f(0,0,4));
      outFrames[0] = transformTangent(frame, reflected, normal);
      outFrames[1] = transformTangent(vec4f(1,0,0,-1), reflected, normal);
      outFrames[2] = transformTangent(frame, reflected * reflected, normal);
      outFrames[3] = transformTangent(frame, mat3x3f(), normal);
      outFrames[4] = transformTangent(vec4f(), reflected, normal);
      let green = vec3f(0,1,0);
      outFrames[5] = vec4f(mappedNormal(normal, outFrames[0], green), 0);
      outFrames[6] = vec4f(mappedNormal(normal, outFrames[1], green), 0);
      outFrames[7] = vec4f(mappedNormal(normal, outFrames[4], green), 0);
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
  const size = 128;
  const data = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: data } }] }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(data, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const expected = [0,-1,0,-1, 0,-1,0,1, 1,0,0,1, 0,0,0,0, 0,0,0,0,
      -1,0,0,0, 1,0,0,0, 0,0,1,0];
    const actual = new Float32Array(read.getMappedRange());
    check(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-5), 'World frame sign ' + actual);
  } finally {
    data.destroy();
    read.destroy();
  }
}

export async function verifyTangents(device) {
  const flat = plane(2, 3);
  const { tangents, split } = await checkFrames(flat, 'plane');
  check(!split && tangents.join() === Array(4).fill('1,0,0,-1').join(), 'Plane tangent or V sign ' + tangents);
  for (const [name, shape] of Object.entries(shapes)) await checkFrames(shape.build(shape.defaults), name);
  await checkFrames(box({ width: 2, height: 1, depth: 3, bevelRadius: 0.1, bevelSegments: 4 }), 'bevel');

  const { sphere } = shapes;
  const globe = sphere.build(sphere.defaults);
  const ring = sphere.defaults.radialSegments;
  const frames = (await globe.prepareTangents()).tangents;
  for (let i = ring; i < globe.vertexCount - ring; i += ring + 1) {
    // U=0 and U=1 are different vertices at the same longitude. Both run toward -X.
    for (const v of [i, i + ring]) {
      check(frames[4 * v] < -0.98 && frames[4 * v + 3] === -1, 'Sphere seam ' + v);
    }
  }

  for (const last of [[0, 0], [0.5, 0.5], null]) {
    const surface = foldedUV(last);
    const result = await checkFrames(surface, 'fold');
    const indices = result.split?.indices;
    const signs = indices && Array.from(indices, v => result.tangents[4 * v + 3]);
    check(indices && result.tangents.length === 24 && signs.join() ===
      (last?.[0] === 0 ? '1,1,1,-1,-1,-1' : '1,1,1,0,0,0'), 'Shared seam ' + signs);
    check(surface.vertexCount === 4 && surface.indexCount === 6, 'Source geometry was modified');
  }
  const wide = await foldedUV([0, 0], 65536).prepareTangents();
  check(wide.split.indices instanceof Uint32Array && wide.split.indices[3] >= 65536, 'Tangent split index overflow');
  const collapsed = new GeometryBuilder(3, 3);
  for (const [i, uv] of [[0, [0, 0]], [1, [1, 0]], [2, [0, 1]]]) {
    collapsed.addVertex(i, 0, 0, [0, 0, 1], uv);
  }
  collapsed.addFace([0, 1, 2]);
  check((await collapsed.finish().prepareTangents()).tangents.every(v => !v), 'Zero-area face');
  const partial = buildFbxGeometry({ positions: [0,0,0, 1,0,0, 0,1,0], polygonIndices: [0,1,-3],
    uv: [1,0, 0,1], uvIndices: [0,1] });
  check((await partial.prepareTangents()).tangents.every(v => !v), 'Unspecified FBX UV became a real origin');

  const mesh = await Mesh.create(flat, 1);
  const batch = mesh.separateBatch();
  const first = mesh.prepareTangents();
  check(first === batch.prepareTangents(), 'Concurrent batches did not share tangent preparation');
  const prepared = await first;
  check(prepared.indexBuffer === batch.indexBuffer && prepared.tangentBuffer.size === 64, 'Unnecessary split');
  mesh.dispose();
  check(await batch.prepareTangents() === prepared, 'Released shared tangent buffer');
  batch.dispose();
  await verifyLifetime();
  await verifyTransform(device);
}

async function verifyLifetime() {
  const live = new Set();
  let fail = false;
  const device = { createBuffer({ size }) {
    if (fail && live.size === 6) throw new Error('Injected allocation failure');
    const buffer = { getMappedRange: () => new ArrayBuffer(size), unmap() {}, destroy() { live.delete(buffer); } };
    live.add(buffer);
    return buffer;
  } };
  const resource = new GeometryResource(device, foldedUV([0, 0]));
  check(live.size === 4, 'Eager tangent buffers');
  fail = true;
  const error = await resource.prepareTangents().catch(e => e.message);
  check(error === 'Injected allocation failure' && live.size === 4, 'Partial split leaked buffers');
  fail = false;
  const split = await resource.prepareTangents();
  check(split.indexBuffer !== resource.indexBuffer && live.size === 9, 'Split retry failed');
  resource.release();
  check(!live.size, 'Split buffers leaked');
  const released = new GeometryResource(device, plane(1, 1));
  const pending = released.prepareTangents();
  released.release();
  check(await pending.then(() => false, () => true) && !live.size, 'Upload after release');
}
