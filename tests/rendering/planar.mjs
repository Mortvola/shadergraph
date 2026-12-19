/* global window, document, GPUShaderStage, GPUMapMode, GPUBufferUsage, GPUTextureUsage, performance */
import { check } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { brdfTable } from '../../src/Environment/BrdfTable';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import { createViewport, waitForMeshes } from '../performance/room-fixture.mjs';
import { installTintMaterial } from './tint-material.mjs';
import { createMirror } from './planar-pass.mjs';

function fixture(renderer) {
  const { exposed } = installTintMaterial();
  const scene = new Scene(1);
  const nodes = [];
  function add(name, components) {
    const id = nodes.length + 1;
    const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id, scene.id, object, scene);
    nodes[0]?.addNode(node);
    nodes.push(node);
    return node;
  }
  const root = add('Planar lab', { Transform: {} });
  const eye = add('Eye', { Transform: { translate: [0, 0, 4] },
    Camera: { projection: 'Perspective', fieldOfView: 45, orthographicSize: 2, nearClip: 0.1, farClip: 50 } });
  const colors = [[0.08, 0.1, 0.16], [0.9, 0.52, 0.16], [1, 0, 1], [0, 1, 0], [1, 0.05, 0.04],
    [0.05, 0.3, 1], [0.95, 0.85, 0.5], [0.1, 0.14, 0.2], [0.4, 0.08, 0.12]];
  colors.forEach((rgb, i) => {
    const id = 20 + i;
    const properties = [{ name: 'Tint', propertyId: 'tint', builtin: false,
      value: { dataType: 'color', value: [...rgb, 1] } }];
    const item = new MaterialItem(materialManager, { id, name: 'Swatch ' + i, shaderId: 2, properties });
    item.syncShader(exposed);
    materialManager.materialItems.set(id, item);
  });
  const box = (name, translate, scale, color) => add(name, { Transform: { translate, scale },
    Cube: { materialId: 20 + color, castShadows: color === 8 } });
  const insert = box('Insert', [0, 0, -0.01], [3.2, 2.5, 0.02], 0);
  for (const sign of [-1, 1]) {
    box('Rail', [0, sign * 1.29, 0], [3.36, 0.08, 0.06], 1);
    box('Stile', [sign * 1.64, 0, 0], [0.08, 2.5, 0.06], 1);
  }
  const occluder = box('Foreground', [-0.88, -0.6, 0.8], [0.28, 1.05, 0.24], 8);
  const blocker = box('Behind mirror', [0, 0, -1], [6, 6, 0.05], 2);
  const marker = box('Moving target', [0.9, 0.65, 5.22], [0.46, 0.36, 0.04], 3);
  box('Backdrop', [0, 0, 6.3], [5.6, 4.6, 0.12], 7);
  box('X', [0, -0.86, 5.5], [2.6, 0.065, 0.05], 4);
  box('Y', [0, -1.22, 5.5], [0.065, 0.74, 0.05], 5);
  // The letters face the mirror. The asymmetric R and 7 read backwards in it.
  const letters = ['1110111', '1010001', '1110010', '1100100', '1010100'];
  letters.forEach((row, y) => [...row].forEach((bit, x) => {
    if (bit === '1') box('R7', [-0.24 - x * 0.19, 1.12 - y * 0.19, 5.35], [0.19, 0.19, 0.05], 6);
  }));
  const key = add('Key', { Transform: { rotate: [0, Math.PI, 0] },
    Light: { lightType: 'directional', color: [0.8, 0.8, 0.8, 1], castShadows: false } });
  add('Point', { Transform: { translate: [1, 1.5, 2] },
    Light: { lightType: 'point', color: [0.25, 0.25, 0.25, 1], pointCastShadows: true, pointShadowDistance: 12 } });
  add('Spot', { Transform: { translate: [-1, 1, 3] },
    Light: { lightType: 'spot', color: [0.3, 0.3, 0.3, 1], spotCastShadows: true, spotRange: 8 } });
  renderer.scene.addNode(root.renderNode);
  renderer.viewMode = 'output';
  return { insert, eye, marker, blocker, occluder, key, nodes: nodes.filter(n => n.cubeRuntime),
    dispose() {
      renderer.scene.removeNode(root.renderNode);
      for (const n of nodes.reverse()) n.releaseBindings();
    } };
}

window.planarTest = async () => {
  const start = performance.now();
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const copy = document.createElement('canvas');
  const width = canvas.width = copy.width = 480;
  const height = canvas.height = copy.height = 360;
  renderer.setViewportPixelSize(width, height, 4 / 3);
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const cube = device.createTexture({ size: [4, 4, 6], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const data = new Float16Array(Array.from({ length: 96 }, (_, i) =>
    (i >> 4) === 4 ? [0.1, 0.25, 2, 1] : [1, 0, 0, 1]).flat());
  device.queue.writeTexture({ texture: cube }, data, { bytesPerRow: 32, rowsPerImage: 4 }, [4, 4, 6]);
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(uniform, 0, new Float32Array([1, 1, 0, -1]));
  const sky = cube.createView({ dimension: 'cube' });
  renderer.environment = { binding: { cube: { diffuse: sky, specular: sky }, uniform, brdf: await brdfTable() },
    flush() {} };
  const lab = fixture(renderer);
  const images = {};
  let mirror, ticks = 0;
  renderer.playback = { active: true, shaderTime: 0, outputCameraRuntime: lab.eye.cameraRuntime,
    frame() { ticks++; renderer.scene.updateTransforms(); } };
  const errors = {};
  function marker(pixels, label, x, eye, ortho = false) {
    let count = 0, sumX = 0, sumY = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const green = pixels[i + 1];
      if (green > 70 && green > 1.2 * Math.max(pixels[i], pixels[i + 2])) {
        sumX += i / 4 % width + 0.5;
        sumY += Math.floor(i / 4 / width) + 0.5;
        count++;
      }
    }
    if (!label) return check(!count, 'Target visible in main camera');
    const scale = ortho ? height / 4 : height / (2 * Math.tan(Math.PI / 8) * 9.2);
    const error = Math.hypot(sumX / count - width / 2 - (x - eye) * scale, sumY / count - height / 2 + 0.65 * scale);
    check(count > 100 && error <= 1, label + ' marker error ' + error + ' pixels, samples ' + count);
    errors[label] = error;
  }
  async function draw(label) {
    const before = ticks;
    await renderer.renderFrame(0, 0);
    check(ticks === before + 1, 'Expected one playback tick');
    ctx.drawImage(canvas, 0, 0);
    if (label) images[label] = copy.toDataURL();
    return ctx.getImageData(0, 0, width, height).data;
  }
  try {
    await waitForMeshes(lab.nodes, start);
    await draw();
    const point = renderer.pointShadowOwners[0], spot = renderer.spotShadowOwner;
    check(point && spot, 'Missing shadow owner');
    const counts = [0, 0];
    [renderer.pointShadows[0], renderer.spotShadows].forEach((pass, i) => {
      const render = pass.render.bind(pass);
      pass.render = (...args) => { counts[i]++; return render(...args); };
    });
    const control = await draw('control');
    marker(control);
    const id = await centerId(device, renderer.positionTextureView);
    check(id === lab.insert.cubeDrawable.drawable.id, 'Expected original insert ID');
    const pose = renderer.sceneView.cameraToWorld.slice();
    mirror = await createMirror(renderer, lab.insert, 256, 224);
    const front = await draw('mirror');
    check(mirror.captures === 1, mirror.reason || 'Missing mirror');
    check(pose.every((v, i) => v === renderer.sceneView.cameraToWorld[i]), 'Main camera moved');
    check(counts.every(n => n === 2) && renderer.pointShadowOwners[0] === point && renderer.spotShadowOwner === spot,
      'Shadow refresh or ownership changed ' + counts);
    check(id === await centerId(device, renderer.positionTextureView), 'Mirror overwrote the insert ID');
    marker(front, 'front', 0.9, 0);
    const red = 4 * (219 * width + 210), blue = 4 * (236 * width + 240);
    check(front[red] > front[red + 2] && front[blue] < front[blue + 2], 'Reflected axes misplaced');
    for (let i = 0; i < front.length; i += 4) {
      const x = i / 4 % width, y = Math.floor(i / 4 / width);
      if (x < 66 || x >= 414 || y < 44 || y >= 316 || (x >= 100 && x < 132 && y >= 210 && y < 310)) {
        check(front[i] === control[i] && front[i + 1] === control[i + 1] && front[i + 2] === control[i + 2],
          'Changed frame or foreground at ' + x + ',' + y);
      }
    }
    const peak = await readSky(device, mirror.target);
    lab.blocker.transformRuntime.setPosition(20, 0, -1);
    const cleared = await draw();
    for (let y = 46; y < 314; y++) {
      const from = (y * width + 68) * 4;
      check(front.subarray(from, from + 344 * 4).every((v, i) => v === cleared[from + i]), 'Behind-plane leakage');
    }
    lab.blocker.transformRuntime.setPosition(0, 0, -1);
    lab.insert.transformRuntime.setScale(-3.2, 2.5, 0.02);
    marker(await draw(), 'negative', 0.9, 0);
    lab.marker.transformRuntime.setPosition(0.42, 0.65, 5.22);
    marker(await draw('moved'), 'moved', 0.42, 0);
    lab.eye.transformRuntime.setPosition(1.1, 0, 4);
    marker(await draw('partial'), 'partial', 0.42, 1.1);
    lab.eye.cameraRuntime.projection = 'Orthographic';
    marker(await draw('ortho'), 'orthographic', 0.42, 1.1, true);
    lab.eye.cameraRuntime.projection = 'Perspective';
    const captures = mirror.captures;
    for (const [x, z] of [[6, 4], [0, -1], [0, 0.05]]) {
      lab.eye.transformRuntime.setPosition(x, 0, z);
      await draw();
      check(mirror.captures === captures, 'Captured invisible mirror');
    }
    lab.eye.transformRuntime.setPosition(0, 0, 4);
    lab.insert.renderNode.enabled = false;
    await draw();
    check(mirror.captures === captures, 'Captured disabled mirror');
    lab.insert.renderNode.enabled = true;
    lab.key.lightRuntime.castShadows = true;
    await draw();
    check(mirror.reason.includes('Directional') && mirror.captures === captures, 'Missing directional fallback');
    lab.key.lightRuntime.castShadows = false;
    lab.insert.transformRuntime.setScale(3.2, 2.5, 0.02);
    lab.marker.transformRuntime.setPosition(0.9, 0.65, 5.22);
    marker(await draw(), 'restored', 0.9, 0);
    renderer.viewMode = 'scene';
    renderer.viewMode = 'output';
    const stale = await draw();
    check(control.every((v, i) => stale[i] === v), 'Stale mirror after changing views');
    mirror.dispose();
    const restored = await draw();
    check(control.every((v, i) => restored[i] === v), 'Original face not restored');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { images, report: { captures: mirror.captures, ticks, errors, skyBlue: peak } };
  } finally {
    mirror?.dispose();
    renderer.playback = undefined;
    lab.dispose();
    cube.destroy();
    uniform.destroy();
    renderer.clearCanvas(canvas);
  }
};

// Numeric readback is confined to the test, outside the render path.
async function readSky(device, texture) {
  const bytesPerRow = Math.ceil(texture.width * 8 / 256) * 256;
  const buffer = device.createBuffer({ size: bytesPerRow * texture.height,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [texture.width, texture.height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const pixels = new Float16Array(buffer.getMappedRange());
    const values = pixels.subarray(10 * bytesPerRow / 2 + 40);
    check(pixels.every(Number.isFinite), 'Nonfinite radiance');
    check(values[2] > 1 && values[0] < 0.2, 'Expected +Z HDR background, got ' + values.slice(0, 4));
    return values[2];
  } finally {
    buffer.destroy();
  }
}

// The main G-buffer has no COPY_SRC usage. Sample its ID without changing its descriptor.
async function centerId(device, view) {
  const module = device.createShaderModule({ code: `
    @group(0) @binding(0) var positions: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read_write> id: f32;
    @compute @workgroup_size(1) fn main() {
      id = textureLoad(positions, textureDimensions(positions) / 2u, 0).w;
    }` });
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
  ] });
  const pipeline = await device.createComputePipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module },
  });
  const buffer = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout, entries: [
      { binding: 0, resource: view }, { binding: 1, resource: { buffer } },
    ] }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(buffer, 0, read, 0, 4);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return new Float32Array(read.getMappedRange())[0];
  } finally {
    buffer.destroy();
    read.destroy();
  }
}
