/* global setTimeout, performance, requestAnimationFrame */
import { check } from '../inspector/input.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  check(n && sorted.every(Number.isFinite), 'Missing frame samples');
  return { samples: n, medianMs: +((sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2).toFixed(3),
    p95Ms: +sorted[Math.ceil(n * 0.95) - 1].toFixed(3) };
}

// Collect timestamps separately so the viewport sampler's 150 ms throttle and
// asynchronous readback do not perturb the host submission measurements.
export async function gpuSamples(renderer, draw, frames) {
  if (!renderer.supportsGpuTiming) return null;
  const samples = [];
  const stop = renderer.startGpuTiming(sample => samples.push(sample));
  try {
    for (let i = 0; i < frames; i++) {
      if (i) await wait(155);
      await draw(i);
      const deadline = performance.now() + 3000;
      while (samples.length <= i && performance.now() < deadline) await wait(1);
      check(samples[i], 'GPU timestamp readback failed');
    }
    return samples;
  } finally {
    stop();
  }
}

export function summarize(samples, includeSurfacePasses = false) {
  const frame = stats(samples.map(s => s.frameMs));
  if (!includeSurfacePasses) return frame;
  const pass = name => stats(samples.map(s => s.passes.find(p => p.name === name)?.ms));
  return { ...frame, geometry: pass('Geometry'), lighting: pass('Deferred lighting') };
}

export async function gpuTimes(renderer, draw, frames, includeSurfacePasses = false) {
  const samples = await gpuSamples(renderer, () => draw(), frames);
  return samples && summarize(samples, includeSurfacePasses);
}

// Match the editor scheduler. Let submissions overlap and drain only at the end.
export async function playbackTimes(renderer, device, warmup, frames, edit, warmed, collect) {
  const intervals = [];
  const host = [];
  let previous;
  let start;
  for (let i = 0; i <= warmup + frames; i++) {
    const timestamp = await new Promise(resolve => requestAnimationFrame(t => setTimeout(resolve, 0, t)));
    const delta = timestamp - (previous ?? timestamp);
    previous = timestamp;
    const begin = performance.now();
    edit?.(i);
    const before = renderer.framesRendered;
    await renderer.renderFrame(timestamp, Math.min(0.1, delta / 1000));
    check(renderer.framesRendered === before + 1 && renderer.playback.active, 'Missing playback frame');
    if (i === warmup) {
      warmed?.();
      start = performance.now();
    }
    if (i > warmup) {
      intervals.push(delta);
      host.push(performance.now() - begin);
    }
  }
  const submitted = performance.now();
  await device.queue.onSubmittedWorkDone();
  const end = performance.now();
  collect?.(host, intervals);
  return { interval: stats(intervals), host: stats(host),
    over25ms: intervals.filter(ms => ms > 25).length,
    drainMs: +(end - submitted).toFixed(2), elapsedMs: +(end - start).toFixed(2) };
}
