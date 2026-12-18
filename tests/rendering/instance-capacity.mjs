/* global performance */
import { maxInstances } from '../../src/Renderer/Constants';
import Billboard from '../../src/Renderer/Drawables/Billboard';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import OutlinePass from '../../src/Renderer/RenderPasses/OutlinePass';
import { trackGeometry } from './geometry-probe.mjs';

// Use lightweight render nodes so this measures actual WebGPU submissions
// without constructing thousands of editor objects. Material 1 is the lit fixture.
export async function verifyInstanceCapacity(check, renderer, device) {
  const { counts, checkBuffers, restore, instances } = trackGeometry(device);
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
      component.color[0] = i;
      component.castShadows = i % capacity !== 1;
      node.addComponent(component);
      root.addNode(node);
      return component;
    });
    async function draw(size) {
      for (let i = 0; i < placements.length; i++) placements[i].enabled = i < size;
      const last = placements[size - 1];
      renderer.setOutlineMesh(last?.renderNode ?? placements[0].renderNode);
      selected = undefined;
      const before = { ...counts };
      renderer.scene.updateTransforms();
      await renderer.drawScene(performance.now());
      await device.queue.onSubmittedWorkDone();
      const batches = [...casters.keys()];
      const expected = Math.ceil(size / capacity);
      check(batches.length === expected && counts.draws - before.draws === expected &&
        counts.instances - before.instances === size, 'Incorrect submission at ' + size);
      checkBuffers(1, Math.max(1, expected), 'Capacity ' + size);
      check(counts.builds === 1 && counts.buffers === 4 && !counts.writes, 'Overflow rebuilt geometry');
      if (!size) {
        check(!selected, 'Disabled placement retained a stale outline');
        return batches;
      }
      check(selected?.drawable === batches.at(-1) && selected.instanceIndex === (size - 1) % capacity,
        'Outline used the wrong batch or index at ' + size);
      check(root.modelHitTest([(size - 1) * 2, 0, 2, 1], [0, 0, -1, 0])?.node === last.renderNode,
        'Picking lost the last placement');
      for (const [index, batch] of batches.entries()) {
        check(batch.vertexBuffer === mesh.vertexBuffer && batch.indexBuffer === mesh.indexBuffer &&
          batch.modelMatrices.length === 16 * capacity && batch.inverseModelMatrices.length === 16 * capacity,
        'Unexpected geometry or matrix capacity');
        const length = Math.min(capacity, size - index * capacity);
        const ranges = casters.get(batch);
        check(ranges.length === (length > 2 ? 2 : 1) && ranges[0].firstInstance === 0 && ranges[0].count === 1 &&
          (length <= 2 || (ranges[1].firstInstance === 2 && ranges[1].count === length - 2)),
        'Incorrect batch-local shadow ranges');
        for (let local = 0; local < length; local++) {
          const i = index * capacity + local;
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
      await draw(capacity + 1);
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
    const repeat = await draw(2 * capacity + 1);
    check(repeat.every((batch, i) => batch === full[i]), 'Steady frame allocated new overflow');
    const smaller = await draw(2 * capacity);
    check(smaller[1] === pair[1] && !instances.has(full[2].modelMatrixBuffer), 'Shrink retained spare buffers');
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
