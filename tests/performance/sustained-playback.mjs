import { GpuTimingFrame } from '../../src/Renderer/GpuTiming';
import { playbackTimes } from './frame-times.mjs';
import { sustainedGpu } from './sustained-gpu.mjs';

export async function samplePlayback({ renderer, device }, edit, mode, warmup = 120, frames = 600, extraPasses = []) {
  const first = renderer.framesRendered + warmup + 1;
  const timer = mode === 'plain' ? null : sustainedGpu(renderer, device, GpuTimingFrame, extraPasses);
  let gpu, rows, playback;
  try {
    playback = await playbackTimes(renderer, device, warmup, frames, edit, undefined, (host, intervals) => {
      rows = host.map((ms, i) => [first + i, +ms.toFixed(3), +intervals[i].toFixed(3)]);
    });
  } finally {
    gpu = await timer?.finish();
  }
  if (gpu) gpu.samples = gpu.samples.filter(([id]) => id >= first);
  return { mode, first, playback, rows, gpu };
}
