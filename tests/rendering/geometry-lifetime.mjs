/* global navigator, GPUBufferUsage */
import { geometryManager } from '../../src/Renderer/GeometryManager';
import { gpu } from '../../src/Renderer/Gpu';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';

function makeCube() {
  const components = new Map([['Transform', {}], ['Cube', {}]]);
  const object = SceneObject.fromDescriptor({ id: 1, name: 'Cube', components: [...components.keys()] }, components);
  return new SceneNode(1, 1, object, {});
}

// Count actual destruction, including buffers allocated before a synchronous failure.
export async function verifyGeometryLifetime(check, renderer) {
  const device = gpu.device;
  const create = device.createBuffer;
  const buffers = new Set();
  const destroyed = new Set();
  let failAt = 0;
  let allocations = 0;
  const failure = new Error('Injected allocation failure');
  device.createBuffer = function(descriptor) {
    if (!(descriptor.usage & (GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX)) &&
        !['model Matrix', 'instance color'].includes(descriptor.label)) return create.call(this, descriptor);
    if (++allocations === failAt) throw failure;
    const buffer = create.call(this, descriptor);
    buffers.add(buffer);
    const destroy = buffer.destroy;
    buffer.destroy = function() {
      check(!destroyed.has(buffer), 'Buffer destroyed twice');
      destroyed.add(buffer);
      destroy.call(this);
    };
    return buffer;
  };

  const acquire = (independent = false) => geometryManager.acquireCube(independent, () => {});
  const allReleased = stage => check(buffers.size === destroyed.size, stage + ' leaked geometry or instance buffers');
  const createDrawable = DrawableComponent.create;
  try {
    for (const index of [3, 7]) {
      failAt = allocations + index;
      try {
        acquire();
        throw new Error('Expected allocation failure');
      } catch (error) {
        if (error !== failure) throw error;
      }
      allReleased('Partial allocation');
    }
    const a = acquire(), b = acquire(), custom = acquire(true);
    check(a.batch === b.batch && a.batch !== custom.batch &&
      custom.batch.vertexBuffer === a.batch.vertexBuffer, 'Batch ownership');
    a.release();
    a.release();
    check(!destroyed.has(b.batch.modelMatrixBuffer), 'Shared instance buffers released too early');
    b.release();
    check(destroyed.has(b.batch.modelMatrixBuffer) && !destroyed.has(custom.batch.indexBuffer),
      'Geometry released with the default batch');
    const copy = custom.batch.separateBatch();
    custom.release();
    check(!destroyed.has(copy.vertexBuffer), 'Independent batch lost its geometry');
    copy.dispose();
    copy.dispose();
    allReleased('Independent batch');

    const pending = [];
    DrawableComponent.create = batch => {
      const request = Promise.withResolvers();
      pending.push({ ...request, batch });
      return request.promise;
    };
    const node = makeCube();
    const original = pending[0].batch;
    check(original.vertexBuffer !== copy.vertexBuffer, 'Reacquired destroyed geometry');
    node.cubeRuntime.materialId = 1;
    check(destroyed.has(original.modelMatrixBuffer) && pending[1].batch.vertexBuffer === original.vertexBuffer,
      'Material swap rebuilt the last cube');
    pending[1].resolve({});
    pending[0].reject(failure);
    await Promise.resolve();
    check(node.cubeDrawable && !node.scene.treeError, 'Obsolete failure replaced a valid binding');
    renderer.scene.addNode(node.renderNode);
    renderer.scene.removeNode(node.renderNode, true);
    renderer.scene.addNode(node.renderNode);
    check(!destroyed.has(original.indexBuffer), 'Cached scene lost its geometry');
    renderer.scene.removeNode(node.renderNode);
    node.cubeRuntime.materialId = 2;
    node.releaseBindings();
    allReleased('Removal during material load');
    pending[2].resolve({});
    await Promise.resolve();
    check(!node.cubeDrawable, 'Late material resurrected the cube');

    const failed = makeCube();
    pending[3].reject(failure);
    await Promise.resolve();
    check(failed.scene.treeError && !failed.cubeDrawable, 'Current material failure was ignored');
    allReleased('Rejected material');
    failed.cubeRuntime.materialId = 1;
    pending[4].resolve({});
    await Promise.resolve();
    check(failed.cubeDrawable, 'Could not reacquire after failure');
    failed.sceneObject.removeComponent('Cube');
    failed.syncRenderComponent('Cube');
    allReleased('Component removal');

    // Device replacement is isolated to this browser fixture. No renderer-wide
    // recovery is required for the new device to acquire a fresh mesh batch.
    const displaced = makeCube();
    const adapter = await navigator.gpu.requestAdapter();
    const replacement = await adapter.requestDevice();
    try {
      replacement.pushErrorScope('validation');
      gpu.d = replacement;
      allReleased('Device replacement');
      pending[5].resolve({});
      await Promise.resolve();
      check(!displaced.cubeDrawable, 'Old-device material attached after replacement');
      let lost = false;
      const fresh = geometryManager.acquireCube(false, () => { lost = true; });
      check(fresh.batch.vertexBuffer !== pending[5].batch.vertexBuffer, 'Reused old device buffers');
      const error = await replacement.popErrorScope();
      check(!error, error?.message);
      replacement.destroy();
      await replacement.lost;
      check(lost && !gpu.d, 'Device loss retained a cached batch');
      fresh.release();
    } finally {
      gpu.d = device;
      replacement.destroy();
    }
    const restored = acquire();
    restored.release();
    allReleased('Reacquisition');
    return destroyed.size;
  } finally {
    DrawableComponent.create = createDrawable;
    device.createBuffer = create;
  }
}
