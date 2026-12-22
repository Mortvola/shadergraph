/* global GPUBufferUsage, GPUTextureUsage, GPUShaderStage */
import { bindGroups } from '../../src/Renderer/BindGroups';
import Mesh, { reflected } from '../../src/Renderer/Drawables/Mesh';
import { check } from '../inspector/input.mjs';
import { receiver, combineShader } from './receiver-shaders.mjs';

export function largeReceiver(node) {
  const { min, max } = node.meshWorldBounds;
  const sizes = [0, 1, 2].map(i => max[i] - min[i]).sort((a, b) => b - a);
  return sizes[0] * sizes[1] >= 0.5;
}

// Immutable membership for the benchmark's translate-only motion. Capture
// actual batch slots after winding and overflow selection, outside playback.
async function capture(room, selective) {
  const large = new Set();
  if (selective) for (const node of room.study.nodes) {
    if (largeReceiver(node)) large.add(node.renderNode);
  }
  const pass = room.renderer.deferredRenderPass;
  const original = pass.addDrawable;
  const batches = new Map();
  pass.addDrawable = function(component, mesh, material) {
    original.call(this, component, mesh, material);
    if (!(mesh instanceof Mesh)) return;
    if (!batches.has(mesh)) batches.set(mesh, []);
    batches.get(mesh)[component.instanceIndex] = component.renderNode.isStatic
      && (!selective || large.has(component.renderNode));
  };
  try {
    await room.draw();
  } finally {
    pass.addDrawable = original;
  }
  return batches;
}

function stream(device, data, owned) {
  const buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true });
  new Float32Array(buffer.getMappedRange()).set(data);
  buffer.unmap();
  owned.push(buffer);
  return buffer;
}

async function geometry(room, owned, atlas, sampler) {
  const { device } = room;
  const batches = await capture(room, atlas.depthOrArrayLayers === 1);
  const ranges = [];
  const coords = new Map();
  const tiles = [];
  let mixed = 0, receivers = 0, active = 0;
  for (const [mesh, slots] of batches) {
    if (!slots.includes(true)) continue;
    active++;
    if (slots.includes(false)) mixed++;
    if (!coords.has(mesh.resource)) {
      const uv = new Float32Array(mesh.mesh.vertexCount * 2);
      for (let i = 0; i < uv.length; i++) uv[i] = (i * 0.618033989) % 1;
      coords.set(mesh.resource, stream(device, uv, owned));
    }
    const offset = tiles.length * 4;
    let run;
    for (const [i, fixed] of slots.entries()) {
      const tile = receivers % 1024;
      tiles.push(tile % 32 / 32, Math.floor(tile / 32) / 32, 1 / 32, Math.floor(receivers / 1024));
      if (!fixed) { run = undefined; continue; }
      receivers++;
      const reversed = reflected(mesh.modelMatrices, i);
      if (!run || run.reversed !== reversed) {
        run = { mesh, offset, first: i, count: 0, reversed, uv: coords.get(mesh.resource) };
        ranges.push(run);
      }
      run.count++;
    }
  }
  check(receivers > 0 && receivers <= 1024 * atlas.depthOrArrayLayers, 'Unexpected receiver count');
  const instances = stream(device, new Float32Array(tiles), owned);
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
  ] });
  const group = device.createBindGroup({ layout, entries: [
    { binding: 0, resource: atlas.createView({ dimension: '2d-array' }) }, { binding: 1, resource: sampler },
  ] });
  const module = device.createShaderModule({ code: receiver });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [
    bindGroups.getBindGroupLayout0(), bindGroups.getBindGroupLayout1(), layout,
  ] });
  const pipelines = await Promise.all(['ccw', 'cw'].map(frontFace => device.createRenderPipelineAsync({
    layout: pipelineLayout,
    vertex: { module, buffers: [16, 8, 16].map((arrayStride, shaderLocation) => ({
      arrayStride, stepMode: shaderLocation === 2 ? 'instance' : 'vertex',
      attributes: [{ shaderLocation, offset: 0, format: arrayStride === 8 ? 'float32x2' : 'float32x4' }],
    })) },
    fragment: { module, targets: [{ format: 'rgba16float' }] },
    primitive: { frontFace, cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthCompare: 'equal', depthWriteEnabled: false },
  })));
  return {
    stats: { receivers, batches: batches.size, active, mixed, draws: ranges.length,
      triangles: ranges.reduce((n, r) => n + r.mesh.indexCount * r.count / 3, 0) },
    render(encoder, frame, depth, view) {
      const pass = encoder.beginRenderPass({ label: 'R6 receiver',
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth, depthReadOnly: true },
      });
      pass.setBindGroup(0, frame);
      pass.setBindGroup(2, group);
      for (const { mesh, offset, first, count, reversed, uv } of ranges) {
        pass.setPipeline(pipelines[+reversed]);
        pass.setBindGroup(1, mesh.bindGroup);
        pass.setVertexBuffer(0, mesh.vertexBuffer);
        pass.setVertexBuffer(1, uv);
        pass.setVertexBuffer(2, instances, offset);
        pass.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
        pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, 0, first);
      }
      pass.end();
    },
  };
}

// Use the renderer's complete global + local layout, extending only group 2.
async function combine({ renderer, device }, field, hybrid) {
  const lighting = renderer.probeBinding.lighting;
  const global = renderer.environment.binding;
  const { probe, variants } = lighting;
  const entries = [
    { texture: { viewDimension: 'cube' }, resource: global.cube.diffuse },
    { sampler: {}, resource: variants.sampler },
    { buffer: { minBindingSize: 16 }, resource: { buffer: global.uniform } },
    { texture: { viewDimension: 'cube' }, resource: global.cube.specular },
    { texture: {}, resource: probe.brdf },
    { texture: { viewDimension: 'cube' }, resource: probe.specular },
    { buffer: { minBindingSize: 32 }, resource: { buffer: probe.uniform } },
    { texture: { viewDimension: '3d' }, resource: field.createView() },
  ];
  if (hybrid) entries.push({ texture: {} });
  const layout = device.createBindGroupLayout({
    entries: entries.map(({ texture, sampler, buffer }, binding) =>
      ({ binding, visibility: GPUShaderStage.FRAGMENT, texture, sampler, buffer })),
  });
  const shader = device.createShaderModule({ code: combineShader(hybrid) });
  const descriptor = renderer.combinePass.descriptor(false, false, true, { layout, shader });
  const pipeline = await device.createRenderPipelineAsync(descriptor);
  return view => {
    const group = device.createBindGroup({ layout,
      entries: entries.map(({ resource }, binding) => ({ binding, resource: resource ?? view })) });
    return { box: lighting.box, pipeline: () => pipeline, bind: () => {
      lighting.box.flush(device.queue, probe.uniform);
      return group;
    } };
  };
}

function upload(device, texture, mip, value) {
  const w = texture.width >> mip;
  const h = texture.height >> mip;
  const d = texture.depthOrArrayLayers;
  const data = new Float16Array(w*h*d*4);
  for (let i = 0; i < data.length; i++) data[i] = value(i % 4, Math.floor(i / (w*h*4)), i);
  device.queue.writeTexture({ texture, mipLevel: mip }, data,
    { bytesPerRow: w*8, rowsPerImage: h }, [w, h, d]);
  return data.byteLength;
}

export async function prepare(room, hybrid, selective = false) {
  const { device, renderer } = room;
  const owned = [];
  let bytes = 0, staging = 0;
  function create(size, dimension, mips, value) {
    const t = device.createTexture({ size, dimension, format: 'rgba16float', mipLevelCount: mips,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    owned.push(t);
    for (let mip = 0; mip < mips; mip++) {
      const count = upload(device, t, mip, value);
      staging = Math.max(staging, count);
      bytes += count;
    }
    return t;
  }
  const field = create(hybrid ? [12, 16, 27] : [48, 64, 51], '3d', 1,
    (c, z, i) => c ? 0.025 * c : 0.18 + 0.001 * (i % 31) + 0.002 * z);
  const makeBinding = await combine(room, field, hybrid);
  let pass;
  if (hybrid) {
    const atlas = create([1024, 1024, selective ? 1 : 2], '2d', 11,
      (c, z, i) => 0.4 + c * 0.05 + z * 0.1 + 0.001 * (i % 73));
    pass = await geometry(room, owned, atlas, renderer.probeBinding.lighting.variants.sampler);
  }
  await device.queue.onSubmittedWorkDone();
  const buffers = owned.reduce((n, r) => n + (r.size ?? 0), 0);
  return {
    stats: { bytes: bytes + buffers, upload: bytes, buffers, staging, geometry: pass?.stats },
    destroy() { for (const r of owned) r.destroy(); },
    attach() {
      const deferred = renderer.deferredRenderPass;
      const combine = renderer.combinePass;
      const original = combine.render;
      const render = deferred.render;
      let target;
      if (pass) {
        target = device.createTexture({ size: renderer.renderedDimensions.slice(0, 2),
          format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      }
      const view = target?.createView();
      const binding = makeBinding(view);
      if (pass) deferred.render = function(...args) {
        render.apply(this, args);
        pass.render(args[4], args[5], args[3], view);
      };
      combine.render = function(...args) {
        check(args[7] && args[8]?.box.enabled, 'Missing environment or local reflections');
        args[8] = binding;
        original.apply(this, args);
      };
      return {
        bytes: target ? target.width * target.height * 8 : 0,
        detach() { deferred.render = render; combine.render = original; },
        destroy() { target?.destroy(); },
      };
    },
  };
}
