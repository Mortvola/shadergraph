/* global window, performance, navigator, GPUBufferUsage, GPUMapMode */
import RangeCircle from '../../src/Renderer/Drawables/RangeCircle';
import Drawable from '../../src/Renderer/Drawables/Drawable';
import InstanceUpload from '../../src/Renderer/InstanceUpload';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { createViewport, drawable, names } from './room-fixture.mjs';
import { build } from './fixture-arena.mjs';
import { loads } from './arena-model.mjs';
import { full } from './full-uploads.mjs';

// Reconstruct each GPU prefix independently from the actual queue arguments.
// This also catches stale slots after shrinking, reordering and batch changes.
function audit(renderer, device) {
  const queue = device.queue;
  const write = queue.writeBuffer;
  const upload = Drawable.prototype.uploadInstances;
  const targets = new WeakMap();
  const batches = new Map();
  let row;
  const rows = {};
  function begin(name) {
    row = rows[name] = {};
    batches.clear();
  }
  function identify(buffer) {
    const index = renderer.frameBindGroup.buffer.indexOf(buffer);
    if (index >= 0) return index < 5 ? 'camera' : ['light', 'circles', 'time'][index - 5];
    if (buffer.label === 'Scene environment settings') return 'environment';
    if (buffer.label === 'uniforms') return 'material';
    if (buffer.label === 'Camera white balance') return 'camera';
    if (renderer.pointShadows.some(pass => pass.layers.some(layer => layer.matrixBuffer === buffer)) ||
        buffer === renderer.spotShadows?.layer.matrixBuffer) return 'shadow';
    throw new Error('Unclassified write ' + buffer.label + ' size ' + buffer.size);
  }
  queue.writeBuffer = function(buffer, offset, data, start = 0, size) {
    const target = targets.get(buffer);
    const kind = target?.kind ?? identify(buffer);
    const stats = row[kind] ??= { calls: 0, bytes: 0 };
    const stride = data.BYTES_PER_ELEMENT ?? 1;
    const bytes = size === undefined ? data.byteLength - start * stride : size * stride;
    stats.calls++;
    stats.bytes += bytes;
    target?.bytes.set(new Uint8Array(data.buffer ?? data, (data.byteOffset ?? 0) + start * stride, bytes), offset);
    return write.call(this, buffer, offset, data, start, size);
  };
  Drawable.prototype.uploadInstances = function(q) {
    const count = this.numInstances;
    batches.set(this, count);
    const particle = this.type === 'Billboard';
    const streams = [
      [this.modelMatrixBuffer, this.modelMatrices.buffer, 64, 'model'],
      [this.inverseModelMatrixBuffer, this.inverseModelMatrices.buffer, 64, 'inverse'],
      [this.instanceColorBuffer, this.instanceInfo.arrayBuffer, 32, 'instance'],
    ];
    for (const [buffer, , , kind] of streams) {
      if (!targets.has(buffer)) targets.set(buffer, { kind: particle ? 'particle' : kind,
        bytes: new Uint8Array(buffer.size) });
    }
    upload.call(this, q);
    for (const [buffer, source, stride, kind] of streams) {
      const expected = new Uint8Array(source, 0, count * stride);
      const actual = targets.get(buffer).bytes;
      check(expected.every((v, i) => v === actual[i]), 'Incorrect ' + kind + ' stream');
    }
  };
  return { rows, begin, batches, restore() {
    Drawable.prototype.uploadInstances = upload;
    queue.writeBuffer = write;
  } };
}

// Replay the same packed data without rendering. Time queue calls separately
// from the empty-queue comparison and the scene's collection/packing work.
async function costs(renderer, device, batches) {
  const list = [...batches];
  const queue = device.queue;
  const empty = { writeBuffer() {} };
  let mirrorBytes = 0;
  for (const [batch, count] of list) {
    batch.numInstances = count;
    for (const stream of [batch.modelUpload, batch.inverseUpload, batch.infoUpload]) {
      mirrorBytes += stream.previous.byteLength;
    }
  }
  const samples = {};
  for (const [name, fn, target] of [
    ['compare', Drawable.prototype.uploadInstances, empty], ['full', full, queue],
    ['unchanged', Drawable.prototype.uploadInstances, queue],
  ]) {
    const times = samples[name] = [];
    for (let block = 0; block < 11; block++) {
      const start = performance.now();
      for (let i = 0; i < 20; i++) for (const [batch] of list) fn.call(batch, target);
      times.push(+((performance.now() - start) / 20).toFixed(4));
      await queue.onSubmittedWorkDone();
    }
  }
  for (const [batch] of list) batch.numInstances = 0;
  const packing = samples.packing = [];
  for (let block = 0; block < 11; block++) {
    const start = performance.now();
    for (let i = 0; i < 20; i++) {
      renderer.scene.addInstanceInfo(renderer, undefined, null);
      for (const pass of [renderer.deferredRenderPass, renderer.decalPass, renderer.unlitRenderPass,
        renderer.transparentPass]) pass?.discardPending();
      renderer.scene.finishInstances();
    }
    packing.push(+((performance.now() - start) / 20).toFixed(4));
  }
  return { mirrorBytes, batches: list.length, samples };
}

window.auditRoom = async () => {
  const room = await openProjectRoom(22, 261);
  const { renderer, device, study, draw } = room;
  const { scene, nodes } = study;
  study.select(names[2]);
  const probe = audit(renderer, device);
  async function frame(name) {
    probe.begin(name);
    return draw(true);
  }
  try {
    const baseline = await frame('first');
    check(await frame('still') === baseline, 'Still changed');
    const component = drawable(nodes[0]);
    const red = component.color[0];
    component.color[0] = red === 1 ? 0 : 1;
    await frame('one');
    component.color[0] = red;
    check(await frame('reset') === baseline, 'Color reset failed');
    const table = scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
    for (const [name, node] of [['parent', table], ['camera', scene.defaultCameraNode]]) {
      const transform = node.transformRuntime;
      const [x, y, z] = transform.position;
      const pose = transform.beginPosePreview();
      check(pose.update([x + 0.15, y, z], transform.rotation), 'Preview lost');
      check(await frame(name) !== baseline, 'Missing motion');
      pose.release();
      check(await frame(name + 'Reset') === baseline, 'Pose reset failed');
    }
    const original = nodes.map(n => drawable(n).color[1]);
    nodes.forEach((n, i) => { drawable(n).color[1] = original[i] === 1 ? 0 : 1; });
    // Room graphs can ignore vertex color. The byte comparison above checks all slots.
    await frame('many');
    nodes.forEach((n, i) => { drawable(n).color[1] = original[i]; });
    check(await frame('restored') === baseline, 'Tint reset failed');
    const poses = nodes.map((node, i) => {
      const t = node.transformRuntime;
      const [x, y, z] = t.position;
      const pose = t.beginPosePreview();
      check(pose.update([x + (i % 2 ? -0.01 : 0.01), y, z], t.rotation), 'Lost independent edit');
      return pose;
    });
    check(await frame('independent') !== baseline, 'Missing transform changes');
    for (const pose of poses) pose.release();
    check(await frame('independentReset') === baseline, 'Independent reset failed');
    const runtime = n => (n.meshRuntime ?? n.cubeRuntime).material;
    const target = nodes.find(n => runtime(n).parameter('Gain') &&
      nodes.some(s => s !== n && drawable(s).material === drawable(n).material));
    const shared = drawable(target).material;
    const sibling = nodes.find(n => n !== target && drawable(n).material === shared);
    const gain = runtime(target).parameter('Gain');
    const previous = gain.value;
    gain.value = 0.125;
    const edited = await frame('material');
    check(drawable(target).material !== shared && drawable(sibling).material === shared &&
      runtime(sibling).parameter('Gain').value === previous, 'Shared material changed');
    check(await frame('held') === edited, 'Private material unstable');
    gain.value = 0.5;
    await frame('materialEdit');
    gain.reset();
    check(await frame('materialReset') === baseline && drawable(target).material === shared, 'Lost sharing');
    probe.restore();
    const timing = await costs(renderer, device, probe.batches);
    check(await draw(true) === baseline, 'Packing changed output');
    return { rows: probe.rows, timing };
  } finally {
    probe.restore();
    await room.close();
  }
};

window.auditArena = async () => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  renderer.camera.offset = 16;
  renderer.camera.rotateX = -50;
  const scene = await build(renderer, loads.stress);
  const probe = audit(renderer, device);
  try {
    for (let i = 0; i <= 35; i++) {
      probe.begin('tick' + i);
      await renderer.renderFrame(performance.now(), 1 / 60);
    }
    const image = canvas.toDataURL('image/webp', 0.97);
    scene.inspect();
    const active = [...probe.batches];
    const getCircles = renderer.scene.getRangeCircles;
    renderer.scene.getRangeCircles = () => [new RangeCircle(1, 0.1)];
    probe.begin('overlay');
    renderer.uploadCircles(renderer.frameBindGroup.buffer[6]);
    renderer.scene.getRangeCircles = getCircles;
    probe.begin('clear');
    renderer.uploadCircles(renderer.frameBindGroup.buffer[6]);
    renderer.uploadCircles(renderer.frameBindGroup.buffer[6]);
    probe.restore();
    await device.queue.onSubmittedWorkDone();
    const timing = await costs(renderer, device, active);
    return { rows: probe.rows, timing, image };
  } finally {
    probe.restore();
    scene.dispose();
  }
};

// Keep the same CPU mirror across replacements. Read back real GPU bytes,
// including a partial update after recreation on a second WebGPU device.
window.auditReplacement = async () => {
  const stream = new InstanceUpload();
  const words = new Uint32Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const writes = [];
  for (let i = 0; i < 2; i++) {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const { queue } = device;
    const write = queue.writeBuffer;
    queue.writeBuffer = function(target, offset, data, start, length) {
      writes.push([offset, length * 4]);
      return write.call(this, target, offset, data, start, length);
    };
    try {
      const size = words.byteLength;
      const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      for (let j = 0; j < 2; j++) {
        const target = device.createBuffer({ size, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        for (let k = 0; k < 3; k++) {
          if (k === 2) words[4]++;
          stream.write(queue, target, words.buffer, words.length);
          const encoder = device.createCommandEncoder();
          encoder.copyBufferToBuffer(target, 0, read, 0, size);
          queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          const actual = new Uint32Array(read.getMappedRange());
          check(words.every((v, index) => actual[index] === v), 'Replacement lost data');
          read.unmap();
        }
        target.destroy();
      }
      read.destroy();
    } finally {
      queue.writeBuffer = write;
      device.destroy();
    }
  }
  return { writes };
};
