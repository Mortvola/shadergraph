/* global GPUBufferUsage */
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import Mesh from '../../src/Renderer/Drawables/Mesh';

// Install after renderer initialization. Restore in finally, including on assertion failures.
export function trackGeometry(device, include = () => true) {
  // Mesh uploads are mapped at creation. Count subsequent queue writes separately
  // from the per-frame uniform writes for transforms and material parameters.
  const geometryUsage = GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX;
  const counts = { builds: 0, buffers: 0, bytes: 0, writes: 0, draws: 0, instances: 0 };
  const live = new Set();
  const instances = new Set();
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
      const destroy = buffer.destroy;
      buffer.destroy = function() {
        tracked.delete(this);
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
  function restore() {
    queue.writeBuffer = write;
    device.createBuffer = create;
    Mesh.prototype.render = render;
    GeometryBuilder.prototype.finish = generate;
  }
  return { counts, live, instances, restore };
}
