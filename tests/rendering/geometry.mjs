/* global window, document, performance, setTimeout, Response, GPUBufferUsage */
import Http from '../../src/Http/src';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { cube } from '../../src/Renderer/Drawables/Shapes/cube';
import { box } from '../../src/Renderer/Drawables/Shapes/box';
import SurfaceMesh from '../../src/Renderer/Drawables/SurfaceMesh';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import ModelManager from '../../src/Renderer/Models/ModelManager';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyShapes() {
  const unit = cube();
  check(unit.vertices.length === 96 && unit.normals.length === 96 &&
    unit.texcoords.length === 48 && unit.indexes.length === 36, 'Unit cube attribute counts');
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
    check(unit.indexes.slice(face * 6, face * 6 + 6).map(i => i - start).join() === '0,1,3,1,2,3',
      'Cube winding on face ' + face);
    check(unit.texcoords.slice(start * 2, start * 2 + 8).join() === '0,0,0,1,1,1,1,0', 'Cube UVs');
    for (const [corner, top] of [left, left, right, right].entries()) {
      const offset = (start + corner) * 4;
      const xyz = top.map((value, axis) =>
        ((corner === 1 || corner === 2) && left[axis] === right[axis] && !normal[axis] ? -value : value) / 2);
      check(unit.vertices.slice(offset, offset + 4).join() === [...xyz, 1].join() &&
        unit.normals.slice(offset, offset + 4).join() === [...normal, 0].join(), 'Cube face ' + face);
    }
    const hit = unit.hitTest(normal.map(v => 2 * v), normal.map(v => -v));
    check(hit?.t === 1.5, 'Cube picking on face ' + face);
  }
  const legacy = box(2, 4, 6);
  for (const [axis, half] of [1, 2, 3].entries()) {
    const origin = [0, 0, 0], ray = [0, 0, 0];
    origin[axis] = 5;
    ray[axis] = -1;
    check(legacy.hitTest(origin, ray)?.t === 5 - half, 'Legacy box dimension ' + axis);
  }
}

// Exercise the real ASCII parser, transform hierarchy, model cache and direct Mesh constructor.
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
  Http.get = async () => {
    requests++;
    return new Response(fixture);
  };
  try {
    const [model, concurrent] = await Promise.all([manager.getModel(7), manager.getModel(7)]);
    check(model && model === concurrent && model === await manager.getModel(7) && requests === 1,
      'FBX load or cache failed');
    model.updateTransforms();
    const hit = model.modelHitTest([0, 0, 1, 1], [0, 0, -1, 0]);
    check(hit?.node.name === 'Quad' && hit.t === 1, 'Imported quad picking');
    const { mesh } = hit.drawable;
    check(mesh.indexes.join() === '0,1,3,1,2,3' && mesh.texcoords.join() === '0,0,0,1,1,1,1,0' &&
      mesh.normals.join() === Array(4).fill('0,0,1,0').join(), 'Imported quad attributes');
    const batch = hit.drawable.separateBatch();
    verifySharing(hit.drawable, batch);
  } finally {
    Http.get = get;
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
  // Mesh uploads are mapped at creation. Count subsequent queue writes separately
  // from the per-frame uniform writes for transforms and material parameters.
  const geometryUsage = GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX;
  const counts = { builds: 0, buffers: 0, bytes: 0, writes: 0, draws: 0, instances: 0 };
  const queue = device.queue;
  const write = queue.writeBuffer;
  queue.writeBuffer = function(buffer, ...args) {
    if (buffer.usage & geometryUsage) counts.writes++;
    return write.call(this, buffer, ...args);
  };
  const generate = SurfaceMesh.prototype.generateBuffers;
  const create = device.createBuffer;
  const render = Mesh.prototype.render;
  SurfaceMesh.prototype.generateBuffers = function(...args) {
    counts.builds++;
    return generate.apply(this, args);
  };
  device.createBuffer = function(descriptor) {
    const buffer = create.call(this, descriptor);
    if (descriptor.usage & geometryUsage) {
      counts.buffers++;
      counts.bytes += buffer.size;
    }
    return buffer;
  };
  let cubeSurface;
  Mesh.prototype.render = function(pass) {
    if (this.mesh === cubeSurface) {
      counts.draws++;
      counts.instances += this.numInstances;
    }
    return render.call(this, pass);
  };
  let frame = 0;
  async function draw() {
    renderer.scene.updateTransforms();
    await renderer.drawScene(++frame * 16);
    await device.queue.onSubmittedWorkDone();
  }
  async function ready(nodes) {
    const deadline = performance.now() + 10000;
    while (nodes.some(n => !n.cubeDrawable)) {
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
    return { cold, mixedDraws, warmFrames, warmFrameMedianMs: +median(samples).toFixed(3) };
  } finally {
    queue.writeBuffer = write;
    device.createBuffer = create;
    Mesh.prototype.render = render;
    SurfaceMesh.prototype.generateBuffers = generate;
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
    for (let i = 0; i < 1000; i++) indices += cube().indexes.length;
    check(indices === 36000, 'Unexpected cube generation result');
    return performance.now() - start;
  }
  batch();
  return +median(Array.from({ length: 9 }, batch)).toFixed(3);
}

window.verifyGeometry = async () => {
  verifyShapes();
  check(await gpu.ready(), 'WebGPU adapter unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.setCanvas(canvas);
  const result = await measure(renderer, device);
  await verifyImport();
  const error = await device.popErrorScope();
  check(!error, error?.message);
  return { ...result, thousandCubesMedianMs: measureCubeGeneration() };
};
