/* global GPUBufferUsage, GPUMapMode */
import { check } from '../inspector/input.mjs';

// Install only on the isolated benchmark renderer. Query writes and resolves
// are ordered on the same queue. A mapped batch never blocks a submission.
const batchSize = 16;
const stride = 256;
export function sustainedGpu(renderer, device, GpuTimingFrame, extraPasses = []) {
  check(!renderer.gpuTiming, 'Another timing session is active');
  const samples = [];
  const lost = [];
  if (!renderer.supportsGpuTiming) return { finish: async () => ({ status: 'unsupported', samples, lost }) };
  const queries = device.createQuerySet({ type: 'timestamp', count: stride / 8 });
  const resolve = device.createBuffer({ size: stride, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const slots = Array.from({ length: 4 }, () => ({
    buffer: device.createBuffer({ size: stride * batchSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
    entries: [], pending: null,
  }));
  let current;
  let error;
  function flush(slot) {
    slot.pending = (async () => {
      try {
        await slot.buffer.mapAsync(GPUMapMode.READ);
        const bytes = slot.buffer.getMappedRange();
        for (const [i, { id, frame }] of slot.entries.entries()) {
          const ticks = new BigUint64Array(bytes, stride * i, frame.queryCount);
          const sample = frame.read(ticks);
          const pass = name => sample.passes.find(p => p.name === name)?.ms;
          const shadows = [...sample.pointShadows, sample.spotShadow].filter(Boolean);
          const rebuilt = shadows.filter(s => s.rebuildMs !== undefined);
          samples.push([id, sample.frameMs, pass('Geometry'), pass('Deferred lighting'),
            rebuilt.reduce((sum, s) => sum + s.rebuildMs, 0), rebuilt.length, shadows.length,
            ...shadows.map(s => s.rebuildMs ?? null), ...extraPasses.map(pass)]);
        }
      } catch (e) {
        error = String(e);
        lost.push(...slot.entries.map(e => e.id));
      } finally {
        slot.buffer.unmap();
        slot.entries.length = 0;
        slot.pending = null;
      }
    })();
  }
  renderer.gpuTiming = {
    beginFrame(width, height) {
      current ??= slots.find(slot => !slot.pending);
      if (!current) {
        lost.push(renderer.framesRendered);
        return;
      }
      return new GpuTimingFrame(queries, width, height);
    },
    resolve(encoder, frame) {
      const offset = current.entries.length * stride;
      encoder.resolveQuerySet(queries, 0, frame.queryCount, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, current.buffer, offset, frame.queryCount * 8);
      current.entries.push({ id: renderer.framesRendered, frame });
    },
    recordSubmission() {},
    read() {
      if (current.entries.length === batchSize) {
        flush(current);
        current = undefined;
      }
    },
  };
  return {
    async finish() {
      renderer.gpuTiming = undefined;
      try {
        if (current?.entries.length) flush(current);
        await Promise.all(slots.map(slot => slot.pending));
        return { status: error ? 'failed' : 'supported', error, lost, samples: samples.sort((a, b) => a[0] - b[0]) };
      } finally {
        for (const slot of slots) slot.buffer.destroy();
        queries.destroy();
        resolve.destroy();
      }
    },
  };
}
