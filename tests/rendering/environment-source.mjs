/* global window, GPUBufferUsage, performance, setTimeout, Response, ReadableStream */
import { createEnvironmentManager } from '../../src/Environment/EnvironmentSource';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';

async function until(condition, message) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    check(performance.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

// Exercise the real file endpoint and queue without introducing texture
// conversion or a renderer dependency into the Inspector.
window.verifyEnvironmentSource = async id => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const original = window.fetch;
  let blocked;
  let attempt = 0;
  const signals = [];
  const destroyed = [];
  let builds = 0;
  const manager = createEnvironmentManager(async (_, build, source) => {
    builds++;
    check(source.width === 16 && source.height === 8 && source.pixels[0] === 192.5 / 128,
      'Incorrect compass source');
    const buffer = build.allocate(16, 'resident', () => {
      const resource = build.device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST });
      return { resource, destroy() { resource.destroy(); destroyed.push(resource); } };
    });
    build.device.queue.writeBuffer(buffer.resource, 0, source.pixels.buffer, 0, 16);
    return buffer.resource;
  });
  window.fetch = (url, options) => {
    if (url === '/api/environments/' + id + '/file') {
      if (++attempt === 1) {
        blocked = options.signal;
        return new Promise((_, reject) => {
          blocked.addEventListener('abort', () => reject(blocked.reason), { once: true });
        });
      }
      if (attempt === 2) return Promise.resolve(new Response('{"message":"Source unavailable"}',
        { status: 404, headers: { 'Content-Type': 'application/json' } }));
      if (attempt === 3) return Promise.resolve(new Response('#?RADIANCE\n'));
      if (attempt === 4) return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([35, 63]));
          controller.error(new Error('Interrupted download'));
        },
      })));
      signals.push(options.signal);
    }
    return original(url, options);
  };
  try {
    const request = { id, revision: 1, resolution: 512, filterVersion: 1 };
    const abandoned = manager.acquire(request, () => {});
    await until(() => blocked, 'Source request missing');
    abandoned.release();
    check(blocked.aborted, 'Download did not abort on release');
    const left = manager.acquire(request, () => {});
    const right = manager.acquire(request, () => {});
    await until(() => left.state.status === 'error', 'Missing server error');
    check(right.state.error.message === 'Source unavailable' && !builds, 'Incorrect download failure');
    left.retry();
    await until(() => right.state.status === 'error', 'Missing corrupt source error');
    check(right.state.error.message.includes('header') && !builds, 'Invalid source reached GPU preparation');
    right.retry();
    await until(() => left.state.status === 'error', 'Ignored interrupted download');
    // Browsers may replace the stream error with a generic body read failure.
    check(attempt === 4 && left.state.error === right.state.error && !builds, 'Partial download reached GPU');
    right.retry();
    await until(() => left.state.status !== 'loading', 'Loading timed out');
    check(left.state.status === 'ready', left.state.error?.message || 'Source missing');
    const initial = left.state.resource;
    check(initial === right.state.resource && signals.length === 1 && builds === 1, 'Duplicate source work');
    left.release();
    check(!signals[0].aborted && manager.usage.residentBytes === 16, 'Released shared resource too soon');
    gpu.device.destroy();
    await until(() => right.state.status === 'waiting', 'Device loss ignored');
    check(signals[0].aborted, 'Invalidated signal still active');
    check(await gpu.ready(), 'Replacement device unavailable');
    await until(() => right.state.status === 'ready', 'Failed to recover');
    check(right.state.resource !== initial && signals.length === 2 && builds === 2, 'Stale device resource');
    right.release();
    await until(() => destroyed.length === 2, 'Leaked buffers');
    check(new Set(destroyed).size === 2 && !manager.usage.allocatedBytes, 'Wrong retirement accounting');
  } finally {
    manager.dispose();
    window.fetch = original;
  }
};
