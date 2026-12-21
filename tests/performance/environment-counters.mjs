/* global window, GPUComputePassEncoder, GPURenderPassEncoder */
import Project from '../../src/Project/Types/Project';
import { check } from '../inspector/input.mjs';

// Count only the scene environment's allocations, even when a renderer also
// creates identically sized buffers and textures for other passes.
export function instrument(device, beforeRadiance) {
  const counts = { lookups: 0, requests: 0, downloads: 0, uploads: 0, uniforms: 0, destroyed: 0, writes: 0,
    tables: 0, groups: 0, pipelines: 0, filters: 0, specularMips: 0 };
  const restore = [];
  let draws = 0;
  for (const method of ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect']) {
    const prototype = GPURenderPassEncoder.prototype;
    const original = prototype[method];
    prototype[method] = function(...args) {
      draws++;
      return original.apply(this, args);
    };
    restore.push(() => { prototype[method] = original; });
  }
  function wrap(target, key, intercept) {
    const method = target[key];
    target[key] = intercept(method.bind(target));
    restore.push(() => { target[key] = method; });
  }
  wrap(Project.prototype, 'getItemByItemId', () => {
    const find = Project.prototype.getItemByItemId;
    return function(id, type) {
      if (type === 'environment') counts.lookups++;
      return find.call(this, id, type);
    };
  });
  wrap(window, 'fetch', fetch => (url, options) => {
    counts.requests++;
    if (/^\/api\/environments\/\d+\/file$/.test(url)) counts.downloads++;
    return fetch(url, options);
  });
  const dispatch = GPUComputePassEncoder.prototype.dispatchWorkgroups;
  GPUComputePassEncoder.prototype.dispatchWorkgroups = function(...args) {
    if (this.label.startsWith('Diffuse environment ')) counts.filters++;
    if (this.label === 'Specular environment') counts.specularMips++;
    return dispatch.apply(this, args);
  };
  restore.push(() => { GPUComputePassEncoder.prototype.dispatchWorkgroups = dispatch; });
  const label = 'Scene environment settings';
  wrap(device, 'createBindGroup', create => descriptor => {
    if (descriptor.label === 'Environment lighting') counts.groups++;
    return create(descriptor);
  });
  wrap(device, 'createRenderPipeline', create => descriptor => {
    if (descriptor.fragment?.module.label === 'Deferred environment lighting') counts.pipelines++;
    return create(descriptor);
  });
  wrap(device, 'createTexture', create => descriptor => {
    if (descriptor.label === 'Environment radiance') beforeRadiance?.();
    if (descriptor.label === 'Environment BRDF') counts.tables++;
    return create(descriptor);
  });
  wrap(device, 'createBuffer', create => descriptor => {
    const buffer = create(descriptor);
    if (descriptor.label === label) {
      check(buffer.size === 16, 'Unexpected environment uniform size');
      counts.uniforms++;
      const destroy = buffer.destroy.bind(buffer);
      buffer.destroy = () => { counts.destroyed++; destroy(); };
    }
    return buffer;
  });
  wrap(device.queue, 'writeTexture', write => (destination, ...args) => {
    if (destination.texture.label === 'Environment panorama') counts.uploads++;
    return write(destination, ...args);
  });
  wrap(device.queue, 'writeBuffer', write => (buffer, ...args) => {
    if (buffer.label === label) counts.writes++;
    return write(buffer, ...args);
  });
  return { counts, drawCount: () => draws, restore() { for (const reset of restore) reset(); } };
}
