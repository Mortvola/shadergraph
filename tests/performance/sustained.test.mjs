import test from 'node:test';
import assert from 'node:assert/strict';
import { sustainedGpu } from './sustained-gpu.mjs';
import { compare, summarizeTrial } from './sustained-checks.mjs';
import { order } from './sustained-plan.mjs';

function trial() {
  return {
    mode: 'unassigned', first: 121,
    rows: [[121, 3, 30], [122, 5, 26], [123, 99, 10]],
    playback: { host: { samples: 3, medianMs: 5, p95Ms: 99 }, interval: { samples: 3, medianMs: 26, p95Ms: 30 },
      over25ms: 2, elapsedMs: 123, drainMs: 0 },
    gpu: { status: 'supported', lost: [], samples: [
      [121, 50, 2, 3, 4, 2, 3, 1, 3, null],
      [122, 10, 3, 2, 0, 0, 3, null, null, null],
      [123, 12, 1, 6, 7, 3, 3, 1, 2, 4],
    ] },
  };
}
const summarize = value => summarizeTrial(value, 3, 121, 'unassigned');

test('slow frames and cache hits are valid, dropped or mismatched frames are not', () => {
  const { longest, metrics, rebuilds } = summarize(trial());
  assert.equal(longest, 2);
  assert.equal(metrics.frame.p95Ms, 50);
  assert.equal(metrics.spot.medianMs, 0);
  assert.equal(rebuilds, 5);
  for (const corrupt of [
    t => t.rows.pop(),
    t => t.rows[0][0]++,
    t => t.gpu.samples.pop(),
    t => t.gpu.samples[1][0]--,
    t => t.gpu.lost.push(124),
    t => t.gpu.samples[1][2] = null,
    t => t.gpu.samples[1][4]++,
    t => t.gpu.status = 'failed',
  ]) {
    const t = trial();
    corrupt(t);
    assert.throws(() => summarize(t), assert.AssertionError);
  }
});

test('no timestamp support retains host measurements without fabricated GPU values', async () => {
  const t = trial();
  t.gpu = await sustainedGpu({ supportsGpuTiming: false }).finish();
  const result = summarize(t);
  assert.equal(result.gpu, 'unsupported');
  assert.equal(result.metrics.frame, undefined);
  assert.equal(result.metrics.host.p95Ms, 99);
});

test('alternating paired orders and A/A noise guard against spurious improvement claims', () => {
  const metric = p95Ms => ({ metrics: { frame: { p95Ms } } });
  const blocks = Array.from({ length: 6 }, (_, i) => ({
    unassigned: metric(10), repeat: metric(i === 2 ? 12 : 10), static: metric(i % 2 ? 8 : 4),
  }));
  for (const i of [0, 2, 4]) assert.deepEqual(order(i), order(i + 1).reverse());
  const result = () => compare(blocks, 'static', 'unassigned', 'frame');
  assert.equal(result().noise, 2);
  assert.equal(result().verdict, 'inconclusive');
  for (const b of blocks) b.static = metric(7);
  assert.equal(result().verdict, 'lower');
  for (const i of [1, 3, 5]) blocks[i].static = metric(13);
  assert.equal(result().verdict, 'inconclusive');
});

test('bounded batches drop rather than block, drain partial batches and dispose all resources', async () => {
  globalThis.GPUBufferUsage = { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 };
  globalThis.GPUMapMode = { READ: 1 };
  let live = 0;
  function resource() {
    live++;
    return { destroy() { live--; } };
  }
  const device = {
    createQuerySet: resource,
    createBuffer: ({ size }) => ({
      ...resource(), mapAsync: async () => {}, unmap() {}, getMappedRange: () => new ArrayBuffer(size),
    }),
  };
  class Frame {
    queryCount = 2;
    read() { return { frameMs: 5, passes: [], pointShadows: [] }; }
  }
  const encoder = { resolveQuerySet() {}, copyBufferToBuffer() {} };
  const renderer = { supportsGpuTiming: true, framesRendered: 0 };
  const session = sustainedGpu(renderer, device, Frame);
  function submit() {
    const timer = renderer.gpuTiming;
    const frame = timer.beginFrame(10, 10);
    if (frame) {
      timer.resolve(encoder, frame);
      timer.read();
    }
    renderer.framesRendered++;
  }
  for (let i = 0; i < 65; i++) submit();
  await Promise.resolve();
  submit();
  const result = await session.finish();
  assert.deepEqual(result.lost, [64]);
  assert.equal(result.samples.length, 65);
  assert.equal(result.samples.at(-1)[0], 65);
  assert.equal(renderer.gpuTiming, undefined);
  assert.equal(live, 0);
});
