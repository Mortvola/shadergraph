/* global GPUBufferUsage */
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import Mesh from '../../src/Renderer/Drawables/Mesh';

// Install after renderer initialization. Restore in finally, including on assertion failures.
export function trackGeometry(device, include = () => true, { meshInstancesOnly = false } = {}) {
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
  // Renderer initialization also constructs 2D drawables with the same buffer
  // labels. Limit attribution to synchronous mesh construction across handoffs.
  const fromResource = Mesh.fromResource;
  let constructing = 0;
  if (meshInstancesOnly) {
    Mesh.fromResource = function(...args) {
      constructing++;
      try {
        return fromResource.apply(this, args);
      } finally {
        constructing--;
      }
    };
  }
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
    const instance = meshInstancesOnly ? constructing > 0
      : ['instance color', 'model Matrix'].includes(descriptor.label);
    const tracked = descriptor.usage & geometryUsage ? live : instance ? instances : undefined;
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

  Mesh.prototype.render = function(pass, first = 0, count = this.numInstances, tangents) {
    if (include(this.mesh)) {
      counts.draws++;
      counts.instances += count;
    }
    return render.call(this, pass, first, count, tangents);
  };
  // For isolated manager-owned fixtures only. The retention experiment must
  // identify each deliberately idle entry. Production allows none.
  function batchGroups({ batches, caps, edge }) {
    return new Set([batches, caps, edge].filter(Boolean).flatMap(pool =>
      [...pool.reservations.values(), ...pool.resolved.values()]));
  }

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
      const groups = batchGroups(entry);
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

  // Sample isolated managed scenes at stable checkpoints. Return numbers only
  // so saving the measurements cannot keep retired meshes or bindings alive.
  function ownership(stage, bindings) {
    const entries = geometryManager.entries;
    const result = {
      geometries: entries.size, leases: 0, reserved: 0, shared: 0, private: 0, overflow: 0,
      cpuGeometryBytes: 0, gpuGeometryBytes: geometryBytes, cpuInstanceBytes: 0, gpuInstanceBytes: instanceBytes,
    };
    const buffers = new Set();
    function account(mesh, resource) {
      if (mesh.resource !== resource || mesh.disposed) throw new Error(stage + ' invalid batch resource');
      result.cpuInstanceBytes += mesh.modelMatrices.byteLength + mesh.inverseModelMatrices.byteLength +
        mesh.instanceInfo.arrayBuffer.byteLength;
      for (const buffer of [mesh.modelMatrixBuffer, mesh.inverseModelMatrixBuffer, mesh.instanceColorBuffer]) {
        if (!instances.has(buffer) || buffers.has(buffer)) throw new Error(stage + ' invalid instance buffer owner');
        buffers.add(buffer);
      }
    }
    for (const entry of entries.values()) {
      const { resource, users } = entry;
      result.leases += users.size;
      for (const key of ['vertices', 'normals', 'texcoords', 'indices']) {
        result.cpuGeometryBytes += resource.data.byteLength(key);
      }
      // A resolved batch may still serve as the reservation for its material.
      const groups = batchGroups(entry);
      let references = 1;
      for (const { mesh, key, asset } of groups) {
        if (key === undefined) result.reserved++;
        else if (asset === undefined) result.private++;
        else result.shared++;
        account(mesh, resource);
        references++;
        if (!mesh.overflow) continue;
        if (!mesh.overflow.owners.has(mesh)) throw new Error(stage + ' unregistered overflow');
        for (const extra of mesh.overflow.batches) {
          account(extra, resource);
          result.overflow++;
          references++;
        }
      }
      if (resource.references !== references) throw new Error(stage + ' unexpected geometry reference count');
    }
    checkBuffers(result.geometries, result.reserved + result.shared + result.private + result.overflow, stage);
    if (bindings) {
      // The caller supplies all bindings, including disposed ones being
      // observed until their superseded asynchronous preparations settle.
      let displayed = 0, pending = 0, queued = 0, waiting = 0, preparing = 0;
      for (const binding of bindings) {
        if (binding.current) displayed += binding.current.edge ? 2 : 1;
        if (binding.pending) pending += binding.pending.edge ? 2 : 1;
        if (binding.queued === 'microtask') queued++;
        if (binding.queued === 'waiting') waiting++;
        if (binding.firstMaterial !== undefined) preparing++;
        if (binding.secondMaterial !== undefined) preparing++;
      }
      if (displayed + pending !== result.leases) throw new Error(stage + ' unaccounted placement leases');
      Object.assign(result, { displayed, pending, queued, waiting, preparing });
    }
    return result;
  }

  function restore() {
    queue.writeBuffer = write;
    device.createBuffer = create;
    if (meshInstancesOnly) Mesh.fromResource = fromResource;
    Mesh.prototype.render = render;
    GeometryBuilder.prototype.finish = generate;
  }
  return { counts, live, instances, restore, checkBuffers, resetPeak, ownership };
}
