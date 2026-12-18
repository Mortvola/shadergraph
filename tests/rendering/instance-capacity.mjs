/* global performance */
import { maxInstances } from '../../src/Renderer/Constants';
import Billboard from '../../src/Renderer/Drawables/Billboard';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import MaterialRuntime from '../../src/Renderer/Materials/MaterialRuntime';
import OutlinePass from '../../src/Renderer/RenderPasses/OutlinePass';
import { trackGeometry } from './geometry-probe.mjs';

// Use lightweight render nodes so this measures actual WebGPU submissions
// without constructing thousands of editor objects. Material 1 is the lit fixture.
export async function verifyInstanceCapacity(check, renderer, device) {
  const { counts, checkBuffers, restore, instances, ownership } = trackGeometry(device);
  const root = new RenderNode();
  renderer.scene.addNode(root);
  const pass = renderer.deferredRenderPass;
  const render = pass.render;
  const outline = OutlinePass.prototype.render;
  let selected, casters;
  pass.render = function(...args) {
    casters = this.getShadowCasters();
    return render.apply(this, args);
  };
  OutlinePass.prototype.render = function(view, frame, target, ...args) {
    selected = target;
    return outline.call(this, view, frame, target, ...args);
  };
  const leases = Array.from({ length: 2 * maxInstances + 1 }, () => geometryManager.acquireCube(1, () => {}));
  const mesh = leases[0].batch;
  const capacity = maxInstances;
  let billboard;
  try {
    const create = await DrawableComponent.prepareBatch(mesh, 1);
    const placements = leases.map((lease, i) => {
      const node = new RenderNode();
      node.setPosition(i * 2, 0, 0);
      const component = create();
      component.geometryLease = lease;
      component.materialRuntime = new MaterialRuntime('Cube');
      component.color[0] = i;
      component.castShadows = i % capacity !== 1;
      node.addComponent(component);
      root.addNode(node);
      return component;
    });
    async function draw(size, alternate = false) {
      for (const [i, component] of placements.entries()) {
        component.enabled = i < size;
        component.renderNode.setScale(1, alternate && i % 2 ? -1 : 1, 1);
      }
      const last = placements[size - 1];
      renderer.setOutlineMesh(last?.renderNode ?? placements[0].renderNode);
      selected = undefined;
      const before = { ...counts };
      renderer.scene.updateTransforms();
      await renderer.drawScene(performance.now());
      await device.queue.onSubmittedWorkDone();
      const batches = [...casters.keys()];
      const expected = Math.ceil(size / capacity);
      const draws = alternate ? expected * 2 - Number(size % capacity === 1) : expected;
      check(batches.length === expected && counts.draws - before.draws === draws &&
        counts.instances - before.instances === size, 'Incorrect submission at ' + size);
      const snapshot = ownership('Capacity ' + size);
      check(snapshot.geometries === 1 && snapshot.leases === leases.length && snapshot.shared === 1 &&
        !snapshot.private && !snapshot.reserved && snapshot.overflow === Math.max(0, expected - 1),
        'Unexpected overflow ownership at ' + size);
      check(counts.builds === 1 && counts.buffers === 4 && !counts.writes, 'Overflow rebuilt geometry');
      if (!size) {
        check(!selected, 'Disabled placement retained a stale outline');
        return batches;
      }
      const lastIndex = (size - 1) % capacity;
      const selectedIndex = alternate && lastIndex % 2 === 0 ? lastIndex / 2 : lastIndex;
      check(selected?.drawable === batches.at(-1) && selected.instanceIndex === selectedIndex,
        'Outline used the wrong batch or index at ' + size);
      check(root.modelHitTest([(size - 1) * 2, 0, 2, 1], [0, 0, -1, 0])?.node === last.renderNode,
        'Picking lost the last placement');
      for (const [index, batch] of batches.entries()) {
        check(batch.vertexBuffer === mesh.vertexBuffer && batch.indexBuffer === mesh.indexBuffer &&
          batch.modelMatrices.length === 16 * capacity && batch.inverseModelMatrices.length === 16 * capacity,
        'Unexpected geometry or matrix capacity');
        const length = Math.min(capacity, size - index * capacity);
        const ranges = casters.get(batch);
        // The second placement skips shadows. In a mixed batch it becomes
        // the first instance of the second winding, including in overflow.
        const split = alternate ? Math.ceil(length / 2) : 1;
        const tail = length - split - 1;
        check(ranges.length === (tail > 0 ? 2 : 1) && ranges[0].firstInstance === 0 && ranges[0].count === split &&
          (tail <= 0 || (ranges[1].firstInstance === split + 1 && ranges[1].count === tail)),
        'Incorrect batch-local shadow ranges');
        for (let local = 0; local < length; local++) {
          const source = alternate ? (local < split ? local * 2 : (local - split) * 2 + 1) : local;
          const i = index * capacity + source;
          check(placements[i].drawable === mesh && placements[i].instanceIndex === local &&
            batch.modelMatrices[local * 16 + 12] === i * 2 && batch.inverseModelMatrices[local * 16 + 12] === -i * 2 &&
            batch.instanceInfo.views[local].color[0] === i, 'Misplaced instance ' + i);
        }
      }
      return batches;
    }
    await draw(capacity - 1);
    await draw(capacity);
    // Reject a partial allocation after the base batch has already filled.
    const createBuffer = device.createBuffer;
    const failure = new Error('Injected overflow allocation failure');
    let rejected = false;
    device.createBuffer = function(descriptor) {
      if (descriptor.label === 'instance color') throw failure;
      return createBuffer.call(this, descriptor);
    };
    try {
      await draw(capacity + 1, true);
    } catch (error) {
      if (error !== failure) throw error;
      rejected = true;
    } finally {
      device.createBuffer = createBuffer;
    }
    check(rejected && mesh.numInstances === 0 && !pass.getShadowCasters().size,
      'Failed overflow left stale submission state');
    checkBuffers(1, 1, 'Partial overflow allocation');
    const pair = await draw(capacity + 1);
    const full = await draw(2 * capacity + 1);
    check(full[1] === pair[1], 'Growth replaced a reusable batch');
    const mixed = await draw(2 * capacity + 1, true);
    check(mixed.every((batch, i) => batch === full[i]), 'Winding replaced overflow buffers');
    const repeat = await draw(2 * capacity + 1);
    check(repeat.every((batch, i) => batch === full[i]), 'Steady frame allocated new overflow');
    const smaller = await draw(2 * capacity);
    check(smaller[1] === pair[1] && !instances.has(full[2].modelMatrixBuffer), 'Shrink retained spare buffers');
    await draw(2 * capacity - 1, true);
    await draw(0);
    const rebuilt = await draw(capacity + 1);
    check(rebuilt[1] !== pair[1], 'Reused disposed overflow');
    renderer.setOutlineMesh(null);
    renderer.scene.removeNode(root);
    for (const lease of leases) lease.release();
    checkBuffers(0, 0, 'Last lease with overflow');

    // Billboard particles use the same instance layout without geometry buffers.
    billboard = new Billboard();
    const particle = await DrawableComponent.prepareBatch(billboard, 1);
    const emitter = new RenderNode();
    for (let i = 0; i <= capacity; i++) emitter.addComponent(particle());
    renderer.scene.addNode(emitter);
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    await device.queue.onSubmittedWorkDone();
    checkBuffers(0, 2, 'Billboard overflow');
    renderer.scene.removeNode(emitter);
    billboard.dispose();
    billboard = undefined;
    checkBuffers(0, 0, 'Billboard disposal');
    return { capacity, largest: placements.length, batches: full.length };
  } finally {
    renderer.setOutlineMesh(null);
    root.detachSelf();
    for (const lease of leases) lease.release();
    billboard?.dispose();
    pass.render = render;
    OutlinePass.prototype.render = outline;
    restore();
  }
}
