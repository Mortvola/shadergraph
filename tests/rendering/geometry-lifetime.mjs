/* global navigator, GPUBufferUsage */
import { trackGeometry } from './geometry-probe.mjs';
import { shapes } from '../../src/Renderer/Drawables/Shapes/ShapeRegistry';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import { defaultBoxDefinition } from '../../src/Renderer/Drawables/Shapes/BoxDefinition';
import { gpu } from '../../src/Renderer/Gpu';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';

function makeNode(type = 'Cube', props = {}) {
  const components = new Map([['Transform', {}], [type, props]]);
  const object = SceneObject.fromDescriptor({ id: 1, name: type, components: [...components.keys()] }, components);
  return new SceneNode(1, 1, object, new Scene(1));
}

// No draw, frame boundary or explicit cache flush between release and checks.
function verifyImmediateEviction(check, device) {
  const { counts, checkBuffers, ownership, restore } = trackGeometry(device);
  try {
    checkBuffers(0, 0, 'Before eviction tests');
    const left = geometryManager.acquireCube(1, () => {});
    const right = geometryManager.acquireMesh(shapes.box.defaults, 1, () => {});
    const reserved = ownership('Unresolved material');
    check(reserved.geometries === 1 && reserved.leases === 2 && reserved.reserved === 1 &&
      reserved.cpuGeometryBytes === 1032 && reserved.gpuGeometryBytes === 1032,
      'Cube and Mesh did not share a reservation');
    const material = {};
    left.selectBatch(material);
    right.selectBatch();
    const split = ownership('Private split');
    check(split.reserved === 0 && split.shared === 1 && split.private === 1 &&
      split.cpuInstanceBytes === 320000 && split.gpuInstanceBytes === 320000,
      'Private batch or reservation alias counted incorrectly');
    right.selectBatch(material);
    const merged = ownership('Rejoined shared batch');
    check(merged.shared === 1 && !merged.private && merged.leases === 2 &&
      merged.cpuInstanceBytes === 160000 && merged.gpuInstanceBytes === 160000, 'Private storage retained');
    left.release();
    right.release();
    checkBuffers(0, 0, 'Ownership probe cleanup');
    for (const { defaults } of Object.values(shapes)) {
      const stage = defaults.type;
      const acquire = materialId => geometryManager.acquireMesh(defaults, materialId, () => {});
      const before = counts.builds;
      const first = acquire(0);
      const other = acquire(1);
      checkBuffers(1, 2, stage + ' sharing');
      check(first.batch.mesh === other.batch.mesh && first.batch.indexBuffer === other.batch.indexBuffer,
        stage + ' did not share CPU and GPU geometry');
      first.release();
      checkBuffers(1, 1, stage + ' independent survivor');
      const again = acquire(0);
      check(again.batch !== first.batch && again.batch.mesh === first.batch.mesh && counts.builds === before + 1,
        stage + ' should recreate only the shared batch');
      other.release();
      checkBuffers(1, 1, stage + ' shared survivor');
      again.release();
      checkBuffers(0, 0, stage + ' last lease');
      const fresh = acquire(0);
      again.release();
      checkBuffers(1, 1, stage + ' stale release');
      check(fresh.batch.mesh !== first.batch.mesh && fresh.batch.indexBuffer !== first.batch.indexBuffer &&
        counts.builds === before + 2, stage + ' retained unused geometry');
      fresh.release();
      checkBuffers(0, 0, stage + ' final disposal');
    }
  } finally {
    restore();
  }
}

// Delay drawable preparation across microtask boundaries while allocating real
// maximum-detail meshes. Count allocation-time peaks, including transient leases.
async function verifyDelayedEdits(check, device) {
  const { counts, checkBuffers, resetPeak, ownership, restore } = trackGeometry(device);
  const create = DrawableComponent.create;
  const requests = [];
  let panel;
  try {
    DrawableComponent.create = batch => {
      const request = Promise.withResolvers();
      requests.push({ ...request, batch });
      return request.promise;
    };
    const geometry = { type: 'box', bevelRadius: 0.1, bevelSegments: 64 };
    panel = makeNode('Mesh', { geometry, materialId: 1 });
    const bindings = [panel.binding];
    const initial = ownership('Initial load', bindings);
    check(initial.pending === 1 && !initial.displayed && initial.preparing === 1, 'Missing initial preparation');
    const finish = async index => {
      const request = requests[index];
      request.resolve({ drawable: request.batch });
      await Promise.resolve();
    };
    await finish(0);
    const visible = panel.meshDrawable;
    const bytes = counts.bytes;
    const peak = resetPeak();
    const edit = async (width, materialId) => {
      panel.sceneObject.components.Mesh.applyModifications({ geometry: { width }, materialId }, false);
      if (width === 2) {
        const queued = ownership('Queued width', bindings);
        check(queued.displayed === 1 && queued.queued === 1 && !queued.pending && !queued.preparing,
          'Queued width acquired a replacement early');
      }
      await Promise.resolve();
      check(panel.meshLoading && panel.meshDrawable === visible, 'Lost displayed panel while waiting');
    };
    await edit(2, 1);
    checkBuffers(2, 2, 'First delayed replacement');
    for (let width = 3; width <= 302; width++) await edit(width, 1);
    check(requests.length === 2 && counts.builds === 2, 'Repeated work for blocked material');
    checkBuffers(1, 1, 'Superseded delayed replacement');
    await edit(303, 2);
    checkBuffers(2, 2, 'Independent material');
    await edit(304, 3);
    checkBuffers(1, 1, 'Waiting for capacity');
    const blocked = ownership('Blocked replacement', bindings);
    check(blocked.displayed === 1 && !blocked.pending && blocked.waiting === 1 && blocked.preparing === 2,
      'Outstanding preparations counted as live leases');
    await finish(1);
    check(requests.length === 4 && panel.meshDrawable === visible, 'Stale completion displaced panel');
    checkBuffers(2, 2, 'Latest delayed replacement');
    await finish(3);
    check(!panel.meshLoading && panel.meshWorldBounds.max[0] === 152, 'Latest width did not publish');
    checkBuffers(1, 1, 'After delayed publication');
    check(peak.geometryBytes === 2 * bytes && peak.instanceBytes === 320000 &&
      counts.builds === 4 && counts.buffers === 16 && counts.instanceBuffers === 12,
      'Exceeded delayed mesh budget ' + JSON.stringify({ peak, counts }));
    panel.releaseBindings();
    const released = ownership('Released before completion', bindings);
    check(!released.leases && released.preparing === 1 && !released.waiting, 'Unexpected work after disposal');
    await finish(2);
    const settled = ownership('Delayed completion after disposal', bindings);
    check(Object.values(settled).every(value => value === 0), 'Ownership survived final completion');
  } finally {
    panel?.releaseBindings();
    DrawableComponent.create = create;
    restore();
  }
}

// Count actual destruction, including buffers allocated before a synchronous failure.
export async function verifyGeometryLifetime(check, renderer) {
  const device = gpu.device;
  verifyImmediateEviction(check, device);
  await verifyDelayedEdits(check, device);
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

  const acquire = (materialId = 0) => geometryManager.acquireCube(materialId, () => {});
  const allReleased = stage => check(buffers.size === destroyed.size, stage + ' leaked geometry or instance buffers');
  const createDrawable = DrawableComponent.create;
  try {
    const slab = { type: 'box', ...defaultBoxDefinition, width: 3, bevelRadius: 0.2 };
    const acquireSlab = (materialId = 0, invalidate = () => {}) =>
      geometryManager.acquireMesh(slab, materialId, invalidate);
    function failAllocation(request, index) {
      failAt = allocations + index;
      try {
        request();
        throw new Error('Expected allocation failure');
      } catch (error) {
        if (error !== failure) throw error;
      }
    }
    for (const index of [3, 7]) {
      failAllocation(acquire, index);
      allReleased('Partial allocation');
    }

    // Real batch allocation and lifetime, with synthetic binding identities.
    // One asset can resolve to distinct bindings, even on the same pipeline.
    const left = acquire(3), right = acquire(3);
    const shared = left.batch;
    const material = { pipeline: { settings: { transparent: false } } };
    const other = { ...material };
    check(left.selectBatch(material) === shared && right.selectBatch(material) === shared,
      'Opaque bindings did not adopt their reservation');
    failAllocation(() => right.selectBatch(other), 2);
    check(right.batch === shared && buffers.size - destroyed.size === 7, 'Failed split damaged the original batch');
    const split = right.selectBatch(other);
    check(split !== shared && split.vertexBuffer === shared.vertexBuffer, 'Material split lost geometry sharing');
    check(right.selectBatch(material) === shared && destroyed.has(split.modelMatrixBuffer),
      'Rejoin retained an unused batch');
    const late = acquire(3);
    check(late.batch === shared && late.selectBatch(material) === shared, 'Late placement missed live batch');
    late.release();
    left.release();
    right.release();
    allReleased('Resolved material batches');

    const survivor = acquire();
    for (const index of [3, 7]) {
      failAllocation(acquireSlab, index);
      check(buffers.size - destroyed.size === 7 && !destroyed.has(survivor.batch.indexBuffer),
        'Failed replacement affected the original resource');
    }
    const replacementSlab = acquireSlab();
    failAllocation(() => acquireSlab(1), 2);
    const secondSlab = acquireSlab();
    check(secondSlab.batch === replacementSlab.batch && !destroyed.has(secondSlab.batch.vertexBuffer),
      'Failed independent allocation evicted a live batch');
    survivor.release();
    check(destroyed.has(survivor.batch.indexBuffer) && !destroyed.has(secondSlab.batch.indexBuffer),
      'Eviction crossed geometry keys');
    replacementSlab.release();
    secondSlab.release();
    allReleased('Replacement');

    const a = acquire(), b = acquire(), custom = acquire(1);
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
    check(!geometryManager.entries.size, 'Separate batch kept the managed entry alive');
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
    const node = makeNode();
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

    const failed = makeNode();
    pending[3].reject(failure);
    await Promise.resolve();
    check(failed.scene.treeError && !failed.cubeDrawable, 'Current material failure was ignored');
    allReleased('Rejected material');
    failed.cubeRuntime.materialId = 1;
    pending[4].resolve({});
    await Promise.resolve();
    check(failed.cubeDrawable && !failed.scene.treeError, 'Could not reacquire after failure');
    failed.sceneObject.removeComponent('Cube');
    failed.syncRenderComponent('Cube');
    allReleased('Component removal');

    // Device replacement is isolated to this browser fixture. No renderer-wide
    // recovery is required for the new device to acquire a fresh mesh batch.
    const displaced = makeNode();
    const oldRequest = pending.at(-1);
    const panel = makeNode('Mesh', { geometry: slab });
    const initial = pending.at(-1);
    initial.resolve({ drawable: initial.batch });
    await Promise.resolve();
    const resize = width => panel.sceneObject.components.Mesh.applyModifications({ geometry: { width } }, false);
    const visible = panel.meshDrawable;
    failAt = allocations + 3;
    resize(4);
    await Promise.resolve();
    check(panel.scene.treeError && !panel.meshLoading && panel.meshDrawable === visible &&
      !destroyed.has(initial.batch.vertexBuffer), 'Allocation failure removed the visible panel');
    resize(5);
    await Promise.resolve();
    const slow = pending.at(-1);
    // A distinct material can start while the first one is still unresolved.
    panel.sceneObject.components.Mesh.applyModifications({ geometry: { width: 6 }, materialId: 1 }, false);
    await Promise.resolve();
    const rejected = pending.at(-1);
    rejected.reject(failure);
    slow.resolve({ drawable: slow.batch });
    await Promise.resolve();
    check(panel.meshDrawable === visible && !panel.meshLoading &&
      destroyed.has(slow.batch.vertexBuffer) && destroyed.has(rejected.batch.vertexBuffer),
      'Stale completion or rejection displaced the visible panel');
    panel.scene.treeError = 'Hierarchy error';
    resize(7);
    await Promise.resolve();
    const recovered = pending.at(-1);
    recovered.resolve({ drawable: recovered.batch });
    await Promise.resolve();
    check(panel.meshDrawable.drawable === recovered.batch && destroyed.has(initial.batch.vertexBuffer),
      'Panel failed to recover after allocation or material failure');
    check(panel.scene.treeError === 'Hierarchy error', 'Mesh recovery cleared an unrelated failure');
    panel.scene.treeError = null;
    check(!panel.scene.treeError, 'Mesh recovery retained a stale error');
    resize(8);
    await Promise.resolve();
    const inFlight = pending.at(-1);
    let rebound;
    let invalidated = 0;
    const oldCube = geometryManager.acquireCube(1, () => {
      invalidated++;
      rebound = acquireSlab(0, () => invalidated++);
    });
    const oldSlab = acquireSlab(0, () => invalidated++);
    const oldCustom = acquireSlab(1, () => invalidated++);
    const privateBatch = oldCustom.selectBatch();
    const overflowOwners = new Set();
    const extra = oldSlab.batch.overflowBatch(overflowOwners);
    const adapter = await navigator.gpu.requestAdapter();
    const replacement = await adapter.requestDevice();
    const probe = trackGeometry(replacement);
    try {
      replacement.pushErrorScope('validation');
      // Neither binding has a displayed lease. Both give up their initial
      // reservation before the manager walks the invalidated device's leases.
      const blocked = makeNode('Mesh', { geometry: slab });
      const first = pending.at(-1);
      blocked.meshRuntime.materialId = 1;
      const second = pending.at(-1);
      blocked.meshRuntime.materialId = 2;
      const queued = makeNode('Mesh', { geometry: slab });
      const queuedRequest = pending.at(-1);
      queued.meshRuntime.setGeometry({ ...slab, width: 9 });
      const beforeSwap = pending.length;
      check(blocked.meshLoading && queued.meshLoading && !blocked.binding.pending && !queued.binding.pending,
        'Missing lease-free queued work');
      gpu.d = replacement;
      allReleased('Device replacement');
      check(privateBatch.disposed && extra.disposed && !overflowOwners.size,
        'Device replacement retained private or overflow storage');
      await Promise.resolve();
      check(!blocked.meshLoading && !queued.meshLoading && pending.length === beforeSwap,
        'Queued or blocked work survived device replacement');
      const [current] = geometryManager.entries.values();
      check(geometryManager.entries.size === 1 && current.resource.device === replacement,
        'Device replacement retained stale cache entries');
      check(invalidated === 3 && rebound.batch.vertexBuffer !== oldSlab.batch.vertexBuffer,
        'Replacement reused stale geometry or missed a lease');
      oldCube.release();
      oldSlab.release();
      oldCustom.release();
      const again = acquireSlab();
      check(again.batch === rebound.batch, 'Stale release evicted the replacement');
      again.release();
      // Explicitly request the same material as an obsolete preparation on
      // this binding. Its old completion must not free the new slot.
      blocked.meshRuntime.materialId = 1;
      const retry = pending.at(-1);
      check(pending.length === beforeSwap + 1 && retry.batch !== second.batch,
        'Obsolete preparation prevented explicit reacquisition');
      second.reject(failure);
      first.resolve({ drawable: first.batch });
      queuedRequest.resolve({ drawable: queuedRequest.batch });
      oldRequest.resolve({});
      inFlight.resolve({ drawable: inFlight.batch });
      await Promise.resolve();
      check(!blocked.scene.treeError && blocked.meshLoading && !blocked.meshDrawable &&
        blocked.binding.firstMaterial === 1 && blocked.binding.secondMaterial === undefined &&
        !queued.meshDrawable && !queued.meshLoading && !queued.binding.queued &&
        queued.binding.firstMaterial === undefined && pending.length === beforeSwap + 1,
        'Retired completion changed replacement state');
      retry.resolve({ drawable: retry.batch });
      await Promise.resolve();
      check(blocked.meshDrawable?.drawable === retry.batch, 'Fresh drawable failed to publish');
      blocked.releaseBindings();
      queued.releaseBindings();
      check(!displaced.cubeDrawable && !panel.meshDrawable && !panel.meshLoading,
        'Old-device drawable survived replacement');
      const freshPanel = makeNode('Mesh', { geometry: slab });
      const request = pending.at(-1);
      request.resolve({ drawable: request.batch });
      await Promise.resolve();
      check(freshPanel.meshDrawable.drawable === rebound.batch, 'New panel missed the replacement geometry');
      let lost = false;
      const fresh = geometryManager.acquireCube(0, () => { lost = true; });
      check(fresh.batch.vertexBuffer !== oldRequest.batch.vertexBuffer, 'Reused old device buffers');
      const waiting = makeNode('Mesh', { geometry: slab });
      const delayed = pending.at(-1);
      waiting.meshRuntime.setGeometry({ ...slab, width: 10 });
      await Promise.resolve();
      check(waiting.meshLoading && !waiting.binding.pending, 'Expected edit waiting for the same material');
      const error = await replacement.popErrorScope();
      check(!error, error?.message);
      replacement.destroy();
      await replacement.lost;
      check(!waiting.meshLoading, 'Lost device left a blocked edit');
      probe.checkBuffers(0, 0, 'Device lost before late completion');
      delayed.reject(failure);
      await Promise.resolve();
      check(!waiting.meshDrawable && !waiting.scene.treeError && pending.at(-1) === delayed &&
        !waiting.binding.queued && waiting.binding.firstMaterial === undefined,
        'Obsolete failure retried an edit after device loss');
      waiting.releaseBindings();
      check(!geometryManager.entries.size, 'Lost device retained geometry entries');
      check(lost && !freshPanel.meshDrawable && !gpu.d && invalidated === 4, 'Device loss retained a cached batch');
      rebound.release();
      fresh.release();
      probe.checkBuffers(0, 0, 'Late releases after device loss');
    } finally {
      probe.restore();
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
