/* global window, performance, GPUBufferUsage, GPUTextureUsage, GPUMapMode, document */
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { stats } from './frame-times.mjs';
import { roomInputs } from './indirect-room.mjs';
import { kernel } from './indirect-kernel.mjs';

async function setup(device, room) {
  check(device.features.has('timestamp-query'), 'WebGPU timestamps required');
  const start = performance.now();
  const module = device.createShaderModule({ code: kernel(room) });
  const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
  check(!errors.length, errors.map(e => e.lineNum + ' ' + e.message).join('\n'));
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const pipelineMs = +(performance.now() - start).toFixed(2);
  const resources = new Set();
  function keep(resource) {
    resources.add(resource);
    return resource;
  }
  function texture(size) {
    return keep(device.createTexture({ size, dimension: '3d', format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
  }
  const buffer = (size, usage) => keep(device.createBuffer({ size, usage }));
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const params = buffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const dummy = texture([1, 1, 1]);
  const querySet = keep(device.createQuerySet({ type: 'timestamp', count: 2 }));
  const resolve = buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
  const read = buffer(16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
  async function run(output, { field, height = 0.01, rays = 256, phase = 0.37, sealed = 0,
    offset = 0, path = false, jitter = false } = {}, repeats = 1) {
    const bytes = new ArrayBuffer(32);
    new Uint32Array(bytes).set([Number(!!field), rays, 0, Number(sealed), 0, 0, Number(path), Number(jitter)]);
    const floats = new Float32Array(bytes);
    floats[2] = phase;
    floats[4] = height;
    floats[5] = offset;
    device.queue.writeBuffer(params, 0, bytes);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: params } }, { binding: 1, resource: (field ?? dummy).createView() },
      { binding: 2, resource: sampler }, { binding: 3, resource: output.createView() },
    ] });
    const times = [];
    for (let i = 0; i <= repeats; i++) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass({
        timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(output.width / 8), Math.ceil(output.height / 8), output.depthOrArrayLayers);
      pass.end();
      encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const [a, b] = new BigUint64Array(read.getMappedRange());
      read.unmap();
      if (i) times.push(Number(b-a) / 1e6);
    }
    return stats(times);
  }
  async function pixels(texture) {
    const { width, height } = texture;
    check(width % 32 === 0, 'Expected aligned diagnostic rows');
    const data = buffer(width * height * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer: data, bytesPerRow: width * 8 }, [width, height, 1]);
    device.queue.submit([encoder.finish()]);
    await data.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(new Float16Array(data.getMappedRange()));
    data.unmap();
    data.destroy();
    resources.delete(data);
    check(values.every(Number.isFinite), 'Invalid indirect values');
    return values;
  }
  return { pipelineMs, texture, run, pixels, release() { for (const r of resources) r.destroy(); } };
}

const width = 192, height = 256;
const round = x => +x.toFixed(5);
const weights = [[0.70, 0.70, 0.70], [0.36, 0.11, 0.04], [1, 1, 1]];
const rgb = (data, i) => [0, 1, 2].map(c =>
  data[i]*weights[0][c] + data[i+1]*weights[1][c] + data[i+2]*weights[2][c]);

function hidden(room, x, z) {
  return [room.piano, room.sofa].some(([lo, hi]) =>
    x >= lo[0] && x <= hi[0] && z >= lo[2] && z <= hi[2]);
}

function error(actual, reference, room) {
  const result = {};
  const sums = {};
  function add(key, a, b) {
    const row = sums[key] ??= [0, 0, 0];
    row[0] += Math.abs(a-b);
    row[1] += Math.abs(b);
    row[2]++;
  }
  for (let i = 0; i < actual.length; i += 4) {
    const a = rgb(actual, i), b = rgb(reference, i);
    const x = ((i/4)%width + 0.5)*room.width/width;
    const z = (Math.floor(i/4/width)+0.5)*room.depth/height;
    if (actual.length === width*height*4 && hidden(room, x, z)) continue;
    const [lo, hi] = room.bench;
    const contact = x >= lo[0]-0.12 && x <= hi[0]+0.12 && z >= lo[2]-0.12 && z <= hi[2]+0.12;
    for (let c = 0; c < 3; c++) {
      add('rgb', a[c], b[c]);
      if (contact) add('contact', a[c], b[c]);
    }
    add('wood', a[0]-a[2], b[0]-b[2]);
    add('spill', actual[i+2], reference[i+2]);
  }
  for (const [key, [delta, total, count]] of Object.entries(sums)) {
    result[key] = { meanAbsolute: round(delta/count), relative: total ? round(delta/total) : null };
  }
  return result;
}

function image(data, room) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  for (let i = 0; i < data.length; i += 4) {
    const x = ((i/4)%width + 0.5)*room.width/width;
    const z = (Math.floor(i/4/width)+0.5)*room.depth/height;
    const color = hidden(room, x, z) ? [0, 0, 0] : rgb(data, i);
    for (let c = 0; c < 3; c++) pixels.data[i+c] = 255 * Math.sqrt(color[c] / (5 + color[c]));
    pixels.data[i+3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/webp', 0.97);
}

async function compare(gpu, room, reverse) {
  const { texture, run, pixels } = gpu;
  const output = texture([width, height, 1]);
  const frame = texture([1400, 1050, 1]);
  // Three points on a horizontal receiver travel 15 cm along world X.
  const line = texture([128, 3, 1]);
  const path = { path: true, height: 0.4572 };
  async function sample(options, surface = output) {
    await run(surface, options);
    return pixels(surface);
  }
  // Sample phase is held fixed for stored fields, then changed for live rays.
  const reference = await sample({ rays: 2048 });
  const moving = await sample({ ...path, rays: 4096 }, line);
  const control = await sample({ sealed: 3, rays: 2048 });
  check(control.every((v, i) => i%4 !== 2 || v === 0), 'Sealed reference received spill');
  const images = { reference: image(reference, room) };
  const meanSpill = data => round(data.filter((_, i) => i % 4 === 2)
    .reduce((sum, v) => sum + v, 0) / (width * height));
  const spill = { open: meanSpill(reference), closed: meanSpill(control),
    gap: meanSpill(await sample({ rays: 2048, sealed: 1 })),
    passage: meanSpill(await sample({ rays: 2048, sealed: 2 })) };
  check(spill.gap > 0 && spill.passage > 0, 'Expected both paths from the adjoining room');
  const results = {};
  const probes = texture([12, 16, 9]);
  const dense = texture([24, 32, 9]);
  const fine = texture([48, 64, 17]);
  const atlas = texture([120, 156, 1]);
  const atlasHQ = texture([120, 156, 1]);
  const fineHQ = texture([48, 64, 17]);
  const preparation = {};
  for (const [name, field] of Object.entries({ probes, dense, fine, atlas, atlasHQ, fineHQ })) {
    const rays = name.endsWith('HQ') ? 1024 : 256;
    preparation[name] = { rays, gpu: await run(field, { rays }, 5),
      size: [field.width, field.height, field.depthOrArrayLayers],
      bytes: field.width*field.height*field.depthOrArrayLayers*8 };
  }
  const methods = Object.entries({
    hybrid: { field: atlas }, probes: { field: probes }, dense: { field: dense }, fine: { field: fine },
    hybridHQ: { field: atlasHQ }, fineHQ: { field: fineHQ },
    runtime8: { rays: 8, jitter: true },
    runtime32: { rays: 32, jitter: true },
  });
  for (const [name, options] of reverse ? methods.reverse() : methods) {
    const display = await sample(options);
    const second = await sample({ ...options, phase: 1.93 });
    images[name] = image(display, room);
    const receiver = name.startsWith('hybrid') ? { field: probes } : options;
    const track = await sample({ ...receiver, ...path }, line);
    // One lookup or integration per pixel. This excludes any editor render passes.
    const timing = await run(frame, options, 21);
    results[name] = { timing, floor: error(display, reference, room), temporal: error(second, display, room).rgb,
      moving: error(track, moving, room).rgb };
  }
  // Shift one grid across the sealed wall to expose interpolation through it.
  const leak = {};
  const open = await sample({ rays: 2048, sealed: 0 });
  check(reference.every((value, i) => value === open[i]), 'Nonrepeatable reference');
  const grids = [['atlas', atlas, 0], ['inside', probes, 0], ['straddling', probes, -0.30]];
  for (const [name, field, offset] of grids) {
    await run(field, { sealed: 3, offset });
    const sealed = await sample({ field, offset });
    let max = 0, count = 0;
    for (let i = 2; i < sealed.length; i += 4) {
      max = Math.max(max, sealed[i]);
      if (sealed[i] > 0) count++;
    }
    leak[name] = { max, count };
  }
  return { images, preparation, results, leak, spill,
    convergence: error(await sample({ rays: 4096, phase: 1.93 }), reference, room) };
}

window.indirectStudy = async reverse => {
  const room = await openRoom(true);
  try {
    await room.draw();
    const inputs = roomInputs(room.study);
    const { device } = room;
    const gpu = await setup(device, inputs);
    try {
      const limits = {};
      for (const name of ['maxTextureDimension2D', 'maxTextureDimension3D', 'maxTextureArrayLayers',
        'maxStorageBufferBindingSize', 'maxSampledTexturesPerShaderStage', 'maxStorageTexturesPerShaderStage',
        'maxColorAttachmentBytesPerSample']) limits[name] = device.limits[name];
      return { inputs, limits, pipelineMs: gpu.pipelineMs, ...await compare(gpu, inputs, reverse) };
    } finally {
      gpu.release();
    }
  } finally {
    await room.close();
  }
};
