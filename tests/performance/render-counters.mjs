/* global GPURenderPassEncoder */
import { check } from '../inspector/input.mjs';

// Count a separate frame so the wrappers cannot perturb the timed samples.
export async function counters(queue, draw) {
  const result = { draws: 0, indexed: 0, bufferWrites: 0, bufferBytes: 0, textureWrites: 0 };
  const pass = GPURenderPassEncoder.prototype;
  const restore = [];
  function wrap(target, name, count) {
    const original = target[name];
    target[name] = function(...args) {
      count(...args);
      return original.apply(this, args);
    };
    restore.push(() => { target[name] = original; });
  }
  try {
    wrap(pass, 'draw', () => result.draws++);
    wrap(pass, 'drawIndexed', () => { result.draws++; result.indexed++; });
    wrap(queue, 'writeTexture', () => result.textureWrites++);
    wrap(queue, 'writeBuffer', (_buffer, _offset, data, start = 0, size) => {
      const stride = data.BYTES_PER_ELEMENT ?? 1;
      result.bufferWrites++;
      result.bufferBytes += size === undefined ? data.byteLength - start * stride : size * stride;
    });
    await draw();
    check(result.indexed > 0, 'Missing geometry counters');
    return result;
  } finally {
    restore.forEach(f => f());
  }
}
