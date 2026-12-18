/* global document, performance, setTimeout */
import { vec4 } from 'wgpu-matrix';
import { maxInstances } from '../../src/Renderer/Constants';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import { check } from '../inspector/input.mjs';
import { trackGeometry } from './geometry-probe.mjs';

// The first 998 placements are off camera. The visible center, left and right
// placements follow in traversal order. Splitting the left Mesh moves the
// right cube from overflow slot zero into the last slot of the shared batch.
export async function verifyBatchSelection({ left, box, right, parent, motion, renderer, device, draw }) {
  const shared = box.cubeDrawable.drawable;
  const create = await DrawableComponent.prepareBatch(shared, 2);
  const filler = new RenderNode();
  filler.setPosition(100, 0, 0);
  const leases = [];
  const capture = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const shadows = renderer.directionalShadows;
  const render = shadows.render;
  const probe = trackGeometry(device);
  let casters;
  shadows.render = function(encoder, ranges, ...args) {
    // Read the submitted matrices, including overflow batches, to identify
    // actual casters independently of the component's cached instance index.
    casters = [];
    for (const [batch, spans] of ranges) {
      if (batch.vertexBuffer !== shared.vertexBuffer) continue; // Exclude the editor floor.
      for (const { firstInstance, count } of spans) {
        for (let i = firstInstance; i < firstInstance + count; i++) {
          casters.push(Math.round(batch.modelMatrices[i * 16 + 12] * 10) / 10);
        }
      }
    }
    return render.call(this, encoder, ranges, ...args);
  };

  async function image(target, label, extraBatches, expectedCasters) {
    renderer.setOutlineMesh(target);
    casters = undefined;
    let data;
    await draw(0, true, (_, canvas) => {
      const { width, height } = canvas;
      capture.canvas.width = width;
      capture.canvas.height = height;
      capture.drawImage(canvas, 0, 0);
      data = capture.getImageData(0, 0, width, height).data;
    });
    check(casters?.sort((a, b) => a - b).join() === expectedCasters.join(), label + ' shadow casters ' + casters);
    check(probe.instances.size === 3 * extraBatches, label + ' live extra instance buffers ' + probe.instances.size);
    check(box.cubeDrawable.drawable === shared && !probe.counts.builds && !probe.counts.buffers && !probe.counts.writes,
      label + ' replaced the shared batch or regenerated geometry');
    return data;
  }

  const nodes = [left, box, right];
  async function verify(label, selected, extraBatches, expectedCasters, absent) {
    // Check the first frame after each change, before rendering the reference.
    const outlined = await image(selected.renderNode, label, extraBatches, expectedCasters);
    const buffers = [...probe.instances];
    const plain = await image(null, label, extraBatches, expectedCasters);
    check(buffers.every(buffer => probe.instances.has(buffer)), label + ' replaced steady instance buffers');
    // Project the unit box at both depths. Perspective makes the outer
    // edge of each side placement wider than its center-plane projection.
    const { width, height } = capture.canvas;
    const xs = [], ys = [];
    const position = (nodes.indexOf(selected) - 1) * 1.4;
    for (const z of [-0.5, 0.5]) {
      for (const side of [-0.5, 0.5]) {
        const clip = vec4.transformMat4([position + side, 1 + side, z, 1], renderer.view.viewProjection);
        xs.push((1 + clip[0] / clip[3]) * width / 2);
        ys.push((1 - clip[1] / clip[3]) * height / 2);
      }
    }
    const minX = Math.min(...xs) - 2, maxX = Math.max(...xs) + 2;
    const minY = Math.min(...ys) - 2, maxY = Math.max(...ys) + 2;
    const center = (minX + maxX) / 2;
    let before = 0, after = 0;
    for (let i = 0; i < plain.length; i += 4) {
      if (plain[i] === outlined[i] && plain[i + 1] === outlined[i + 1] && plain[i + 2] === outlined[i + 2]) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      check(selected !== absent && x >= minX && x <= maxX && y >= minY && y <= maxY,
        label + ' unexpected outline pixel ' + [x, y] + ' outside ' + [minX, maxX, minY, maxY]);
      if (x < center) before++;
      else after++;
    }
    if (selected !== absent) check(before > 5 && after > 5, label + ' missing selection outline');
    for (const [i, node] of nodes.entries()) {
      const hit = parent.renderNode.modelHitTest([(i - 1) * 1.4, 1, 4, 1], [0, 0, -1, 0]);
      check((hit?.node ?? null) === (node === absent ? null : node.renderNode), label + ' picked wrong node ' + i);
    }
  }

  async function replace(id) {
    const previous = left.meshDrawable;
    left.meshRuntime.materialId = id;
    const deadline = performance.now() + 10000;
    while (left.meshLoading) {
      check(performance.now() < deadline, 'Timed out replacing selected material');
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    check(left.meshDrawable && left.meshDrawable !== previous, 'Material replacement did not publish a new drawable');
  }

  try {
    for (let i = 0; i < maxInstances - 2; i++) {
      const component = create();
      component.geometryLease = geometryManager.acquireCube(2, () => {});
      leases.push(component.geometryLease);
      component.castShadows = false;
      filler.addComponent(component);
    }
    renderer.scene.addNode(filler);
    await verify('Shared overflow', right, 1, [0, 1.4]);
    check(right.cubeDrawable.instanceIndex === 0, 'Expected first overflow slot');
    const tint = right.cubeRuntime.material.parameter('tint');
    for (let cycle = 0; cycle < 2; cycle++) {
      motion.seek(0);
      await verify('Animated neighbor', right, 1, [0, 1.4]);
      check(right.cubeDrawable.instanceIndex === maxInstances - 1, 'Expected last shared slot');
      tint.value = [1, 0, 0, 1];
      right.cubeRuntime.castShadows = false;
      left.meshRuntime.castShadows = true;
      await verify('Two private batches', left, 2, [-1.4, 0]);
      right.transformRuntime.enabled = false;
      await verify('Disabled selection', right, 2, [-1.4, 0], right);
      right.transformRuntime.enabled = true;
      await verify('Re-enabled selection', right, 2, [-1.4, 0]);
      right.cubeRuntime.castShadows = true;
      motion.stop();
      tint.reset();
      await verify('Rejoined overflow', right, 1, [0, 1.4]);
    }
    await replace(1);
    await verify('Replaced material', left, 1, [0, 1.4]);
    await replace(2);
    await verify('Restored material', left, 1, [0, 1.4]);
    const handle = left.meshRuntime.material.parameter('tint');
    handle.value = [0, 1, 0, 1];
    await verify('Selected private Mesh', left, 1, [0, 1.4]);
    left.detachSelf();
    left.releaseBindings();
    check(!handle.valid && !probe.instances.size, 'Deleted Mesh retained its handle or private batch');
    await verify('Deleted selection', left, 0, [0, 1.4], left);
    await verify('Surviving sibling', right, 0, [0, 1.4], left);
  } finally {
    renderer.setOutlineMesh(null);
    if (motion.active) motion.stop();
    shadows.render = render;
    filler.detachSelf();
    for (const lease of leases) lease.release();
    probe.restore();
  }
}
