/* global GPUBufferUsage */
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import Mesh from '../../src/Renderer/Drawables/Mesh';

// Install after renderer initialization. Restore in finally, including on assertion failures.
export function trackGeometry(device, include = () => true) {
  // Mesh uploads are mapped at creation. Count subsequent queue writes separately
  // from the per-frame uniform writes for transforms and material parameters.
  const geometryUsage = GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX;
  const counts = { builds: 0, buffers: 0, bytes: 0, writes: 0, draws: 0, instances: 0,
    instanceBuffers: 0, allocatedInstanceBytes: 0 };
  const live = new Set();
  const instances = new Set();
  // Track allocation-time peaks, including replacements allocated just before
  // the superseded lease is dropped within the same synchronous preview.
  let geometryBytes = 0;
  let instanceBytes = 0;
  let peak;
  function resetPeak() {
    peak = { geometryBytes, instanceBytes };
    return peak;
  }
  resetPeak();
  const queue = device.queue;
  const write = queue.writeBuffer;
  queue.writeBuffer = function(buffer, ...args) {
    if (buffer.usage & geometryUsage) counts.writes++;
    return write.call(this, buffer, ...args);
  };
  const generate = GeometryBuilder.prototype.finish;
  const create = device.createBuffer;
  const render = Mesh.prototype.render;
  GeometryBuilder.prototype.finish = function(...args) {
    counts.builds++;
    return generate.apply(this, args);
  };
  device.createBuffer = function(descriptor) {
    const buffer = create.call(this, descriptor);
    if (descriptor.usage & geometryUsage) {
      counts.buffers++;
      counts.bytes += buffer.size;
    }
    const tracked = descriptor.usage & geometryUsage ? live
      : ['instance color', 'model Matrix'].includes(descriptor.label) ? instances : undefined;
    if (tracked) {
      tracked.add(buffer);
      if (tracked === live) geometryBytes += buffer.size;
      else {
        counts.instanceBuffers++;
        counts.allocatedInstanceBytes += buffer.size;
        instanceBytes += buffer.size;
      }
      peak.geometryBytes = Math.max(peak.geometryBytes, geometryBytes);
      peak.instanceBytes = Math.max(peak.instanceBytes, instanceBytes);
      const destroy = buffer.destroy;
      buffer.destroy = function() {
        if (!tracked.delete(this)) throw new Error('Duplicate mesh buffer destruction');
        if (tracked === live) geometryBytes -= this.size;
        else instanceBytes -= this.size;
        return destroy.call(this);
      };
    }
    return buffer;
  };

  Mesh.prototype.render = function(pass, first = 0, count = this.numInstances) {
    if (include(this.mesh)) {
      counts.draws++;
      counts.instances += count;
    }
    return render.call(this, pass, first, count);
  };
  // For isolated manager-owned fixtures only. The retention experiment must
  // identify each deliberately idle entry. Production allows none.
  function checkBuffers(geometries, batches, stage, idle) {
    const entries = geometryManager.entries;
    if (entries.size !== geometries || live.size !== 4 * geometries || instances.size !== 3 * batches ||
        instanceBytes > batches * 160000) {
      throw new Error(stage + ' unexpected entries, geometry buffers, instance buffers or instance bytes ' +
        [entries.size, live.size, instances.size, instanceBytes]);
    }
    let expectedBytes = 0;
    for (const [key, entry] of entries) {
      const r = entry.resource;
      const pool = entry.batches;
      const groups = new Set([...pool.reservations.values(), ...pool.resolved.values()]);
      let users = 0;
      for (const group of groups) {
        if (!group.users || group.mesh.vertexBuffer !== r.vertexBuffer ||
            !instances.has(group.mesh.modelMatrixBuffer)) throw new Error(stage + ' stale batch for ' + key);
        users += group.users;
      }
      if (entry.key !== key || r.device !== device || (entry.users.size === 0) !== Boolean(idle?.has(entry)) ||
          users !== entry.users.size) {
        throw new Error(stage + ' invalid ownership for ' + key);
      }
      for (const buffer of [r.vertexBuffer, r.normalBuffer, r.texcoordBuffer, r.indexBuffer]) {
        if (!live.has(buffer)) throw new Error(stage + ' missing geometry buffer for ' + key);
        expectedBytes += buffer.size;
      }
    }
    if (geometryBytes !== expectedBytes) throw new Error(stage + ' unaccounted geometry bytes');
  }

  function restore() {
    queue.writeBuffer = write;
    device.createBuffer = create;
    Mesh.prototype.render = render;
    GeometryBuilder.prototype.finish = generate;
  }
  return { counts, live, instances, restore, checkBuffers, resetPeak };
}
