/* global performance, window */
import { check } from '../inspector/input.mjs';
import { stats } from './frame-times.mjs';

// Install before materialLab starts loading meshes. A synchronous pipeline call
// can defer work to submission, so also record the entire first completed frame.
export function traceFirstUse(device) {
  const sync = device.createRenderPipeline;
  const asyncPipeline = device.createRenderPipelineAsync;
  const calls = [];
  device.createRenderPipeline = function(descriptor) {
    const start = performance.now();
    const result = sync.call(this, descriptor);
    if (descriptor.label === 'Deferred Combine Pass') {
      calls.push({ label: descriptor.label, coat: !!descriptor.fragment.constants.enableCoat,
        hostMs: performance.now() - start });
    }
    return result;
  };
  device.createRenderPipelineAsync = async function(descriptor) {
    const start = performance.now();
    const result = await asyncPipeline.call(this, descriptor);
    calls.push({ label: descriptor.label, asyncMs: performance.now() - start });
    return result;
  };
  return {
    calls,
    stop() {
      device.createRenderPipeline = sync;
      device.createRenderPipelineAsync = asyncPipeline;
    },
  };
}

// Retain only weak references across the end of the browser evaluation.
// Active manager-owned defaults are not expected to die when a scene closes.
export function trackBindings() {
  const watched = [];
  window.bindingLifetime = () => ({
    watched: watched.length,
    buffers: watched.filter(w => w.buffer.deref()).length,
    groups: watched.filter(w => w.group.deref()).length,
  });
  return material => {
    const { uniformsBuffer, bindGroup } = material.fragBindings;
    watched.push({ buffer: new WeakRef(uniformsBuffer), group: new WeakRef(bindGroup) });
  };
}

export async function cachedCoat({ nodes, plainMaterials, materials, renderer, device, draw, writes }) {
  const watch = trackBindings();
  plainMaterials.forEach(watch);
  const decoder = renderer.combinePass.coatPipeline;
  const allocations = { uniformBuffers: 0, bindGroups: 0 };
  const create = device.createBuffer;
  const group = device.createBindGroup;
  const trace = traceFirstUse(device);
  device.createBuffer = function(d) {
    if (d.label === 'uniforms') allocations.uniformBuffers++;
    return create.call(this, d);
  };
  device.createBindGroup = function(d) {
    if (d.label === 'material') allocations.bindGroups++;
    return group.call(this, d);
  };
  try {
    const switches = [];
    for (let i = 0; i < 10; i++) {
      for (const set of [plainMaterials, materials]) {
        const start = performance.now();
        nodes.forEach((n, j) => { n.meshDrawable.material = set[j]; });
        await draw();
        switches.push(performance.now() - start);
      }
    }
    check(!allocations.uniformBuffers && !allocations.bindGroups, 'Cached material switch allocated bindings');
    const target = nodes[0];
    const runtime = target.meshRuntime.material;
    const amount = runtime.parameter('clearCoat');
    const roughness = runtime.parameter('coatRoughness');
    amount.value = 0;
    roughness.value = 0.15;
    const first = await writes(target);
    const privateMaterial = target.meshDrawable.material;
    check(privateMaterial !== materials[0] && allocations.uniformBuffers === 1 && allocations.bindGroups === 1,
      'Expected one private binding on first override');
    watch(privateMaterial);
    const unchanged = await writes(target);
    check(first.editedMaterialWrites === 1 && !unchanged.editedMaterialWrites, 'Initial coat upload');
    let edits = 0;
    for (let i = 1; i <= 32; i++) {
      amount.value = i % 2;
      roughness.value = i / 32;
      const changed = await writes(target);
      check(changed.editedMaterialWrites === 1 && target.meshDrawable.material === privateMaterial,
        'Crossing zero failed to reuse the edited binding');
      edits++;
    }
    runtime.reset();
    await draw();
    check(target.meshDrawable.material === materials[0], 'Reset failed to rejoin shared material');
    check(decoder && renderer.combinePass.coatPipeline === decoder && !trace.calls.length &&
      allocations.uniformBuffers === 1 && allocations.bindGroups === 1, 'Coat pipeline or binding churn');
    return { switches: stats(switches), edits, allocations, pipelineCreations: trace.calls.length,
      firstWrites: first.editedMaterialWrites, unchangedWrites: unchanged.editedMaterialWrites };
  } finally {
    trace.stop();
    device.createBuffer = create;
    device.createBindGroup = group;
  }
}
