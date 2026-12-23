/* global GPUBufferUsage, GPUCommandEncoder, GPUMapMode, performance */
import { environmentMemory } from '../../src/Environment/EnvironmentManager';
import { check } from '../inspector/input.mjs';

// One pair per face (geometry start through combine end) and one for all
// specular mip dispatches. Resolve only after publication, outside playback.
export async function measureRefresh({ device, renderer, study }) {
  check(renderer.supportsGpuTiming, 'Probe analysis requires GPU timestamps');
  const querySet = device.createQuerySet({ type: 'timestamp', count: 14 });
  const resolve = device.createBuffer({ size: 112, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 112, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = GPUCommandEncoder.prototype;
  const { beginRenderPass, beginComputePass } = encoder;
  const probe = study.scene.probeRuntime;
  const old = renderer.probeBinding;
  const marks = [];
  let allocatedBytes;
  const mark = index => {
    marks.push(index);
    return index;
  };
  encoder.beginRenderPass = function(desc) {
    const face = /^Probe face ([0-5])$/.exec(this.label);
    if (face && desc.label === 'deferred render pass') {
      desc = { ...desc, timestampWrites: { querySet, beginningOfPassWriteIndex: mark(2 * face[1]) } };
    }
    if (face && desc.label === 'deferred combine pass') {
      desc = { ...desc, timestampWrites: { querySet, endOfPassWriteIndex: mark(2 * face[1] + 1) } };
    }
    return beginRenderPass.call(this, desc);
  };
  encoder.beginComputePass = function(desc) {
    if (this.label === 'Filter reflection probe') {
      allocatedBytes = environmentMemory(device).usage.allocatedBytes;
      desc = { ...desc, timestampWrites: { querySet, beginningOfPassWriteIndex: mark(12),
        endOfPassWriteIndex: mark(13) } };
    }
    return beginComputePass.call(this, desc);
  };
  try {
    const start = performance.now();
    const pending = probe.refresh();
    check(probe.status === 'Capturing' && !renderer.probeBinding, 'Refresh retained obsolete binding');
    await pending;
    const wallMs = +(performance.now() - start).toFixed(3);
    check(probe.status === 'Ready' && renderer.probeBinding && renderer.probeBinding !== old,
      probe.error || 'Missing replacement');
    check(marks.length === 14 && marks.every((m, i) => i === m), 'Unexpected capture sequence');
    const commands = device.createCommandEncoder();
    commands.resolveQuerySet(querySet, 0, 14, resolve, 0);
    commands.copyBufferToBuffer(resolve, 0, read, 0, 112);
    device.queue.submit([commands.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const ticks = new BigUint64Array(read.getMappedRange());
    const ms = i => {
      check(ticks[i] && ticks[i + 1] >= ticks[i], 'Invalid probe timestamps');
      return Number(ticks[i + 1] - ticks[i]) / 1e6;
    };
    return { wallMs, allocatedBytes, facesMs: Array.from({ length: 6 }, (_, i) => ms(i * 2)), filterMs: ms(12) };
  } finally {
    encoder.beginRenderPass = beginRenderPass;
    encoder.beginComputePass = beginComputePass;
    querySet.destroy();
    read.destroy();
    resolve.destroy();
  }
}
