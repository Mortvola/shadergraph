/* global GPUBufferUsage, GPUMapMode, crypto */
import ShadowCasterCache from '../../src/Renderer/RenderPasses/ShadowCasterCache';
import { check } from '../inspector/input.mjs';

// Isolated diagnostic frames only. Drain and read back after each transition.
// The sustained series uses the separate asynchronous sampler.
export function shadowAudit(renderer, device, reference) {
  const depth = renderer.spotShadows.depthPass;
  const cache = ShadowCasterCache.prototype;
  const { update, forLayer } = cache;
  const render = depth.renderLayer;
  const passes = () => [...renderer.pointShadows, renderer.spotShadows];
  const invalidate = () => { for (const pass of passes()) pass.invalidate(); };
  const maxPasses = 26; // two cubemaps and a spot, each with an optional static pass
  const queries = renderer.supportsGpuTiming && device.createQuerySet({ type: 'timestamp', count: 2 * maxPasses });
  const resolve = queries && device.createBuffer({ size: 16 * maxPasses,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = queries && device.createBuffer({ size: 16 * maxPasses,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  let row;
  const frames = [];
  invalidate();
  if (reference) cache.forLayer = all => all;
  cache.update = function(casters, views, reset) {
    const dirty = update.call(this, casters, views, reset);
    const slot = renderer.pointShadows.findIndex(pass => pass.cachedCasters === this);
    const name = slot < 0 ? 'spot' : 'point' + slot;
    check(!row.lights[name], 'Duplicate shadow update');
    let checks = 0, fixed = 0, bytes = 0;
    for (const entry of this.cachedCasters.values()) {
      checks += entry.masks.length;
      bytes += entry.matrices.byteLength + entry.masks.byteLength;
      if (entry.fixed) {
        bytes += entry.fixed.revisions.byteLength;
        for (const node of entry.fixed.nodes) if (node) fixed++;
      }
    }
    row.lights[name] = { checks, fixed, bytes, reset, dirty, fixedDirty: this.fixedDirty, layers: views.length };
    return dirty;
  };
  depth.renderLayer = function(encoder, layer, casters, label, timestamps, mode) {
    const slot = renderer.pointShadows.findIndex(pass => pass.layers.includes(layer));
    const light = slot < 0 ? 'spot' : 'point' + slot;
    const index = row.passes.length;
    check(index < maxPasses && !timestamps, 'Unexpected diagnostic pass');
    let draws = 0, instances = 0;
    for (const ranges of casters.values()) {
      draws += ranges.length;
      for (const range of ranges) instances += range.count;
    }
    row.passes.push({ light, layer: layer.index, mode: mode ?? 'clear', draws, instances });
    const writes = queries ? { querySet: queries, beginningOfPassWriteIndex: index * 2,
      endOfPassWriteIndex: index * 2 + 1 } : undefined;
    render.call(this, encoder, layer, casters, label, writes, mode);
  };
  const bytes = layer => layer.texture.width * layer.texture.height * 4;
  return {
    frames,
    async frame(name, draw) {
      if (reference) invalidate();
      row = { name, lights: {}, passes: [] };
      const url = await draw();
      if (url) {
        const data = Uint8Array.fromBase64(url.split(',')[1]);
        row.png = new Uint8Array(await crypto.subtle.digest('SHA-256', data)).toHex();
      }
      if (queries && row.passes.length) {
        const encoder = device.createCommandEncoder();
        encoder.resolveQuerySet(queries, 0, 2 * row.passes.length, resolve, 0);
        encoder.copyBufferToBuffer(resolve, 0, read, 0, 16 * row.passes.length);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const ticks = new BigUint64Array(read.getMappedRange());
        for (const [i, pass] of row.passes.entries()) {
          const begin = ticks[2 * i], end = ticks[2 * i + 1];
          pass.ms = begin && end >= begin ? Number(end - begin) / 1e6 : null;
        }
        read.unmap();
      }
      const layers = renderer.pointShadows.flatMap(p => p.layers);
      layers.push(renderer.spotShadows.layer);
      row.depthBytes = layers.reduce((n, layer) => n + bytes(layer), 0);
      row.staticBytes = depth.cachedBytes;
      check(row.staticBytes === layers.reduce((n, layer) => n + (layer.fixed ? bytes(layer) : 0), 0),
        'Static depth accounting mismatch');
      frames.push(row);
    },
    close() {
      cache.update = update;
      cache.forLayer = forLayer;
      depth.renderLayer = render;
      invalidate();
      queries?.destroy();
      resolve?.destroy();
      read?.destroy();
      check(!depth.cachedBytes, 'Static depth retained after invalidation');
    },
  };
}
