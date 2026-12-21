/* global document, performance, setTimeout */
import { vec4 } from 'wgpu-matrix';
import Playback from '../../src/Animation/Playback';
import { maxInstances } from '../../src/Renderer/Constants';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import MaterialRuntime from '../../src/Renderer/Materials/MaterialRuntime';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import { check } from '../inspector/input.mjs';
import { trackGeometry } from './geometry-probe.mjs';

// The first 998 placements are off camera. The visible center, left and right
// placements follow in traversal order. Splitting the left Mesh moves the
// right cube from overflow slot zero into the last slot of the shared batch.
export async function verifyBatchSelection({ left, box, right, parent, motion, renderer, device, draw, writes }) {
  const shared = box.cubeDrawable.drawable;
  const create = await DrawableComponent.prepareBatch(shared, 2);
  const filler = new RenderNode();
  filler.setPosition(100, 0, 0);
  const leases = [];
  const capture = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const shadows = renderer.directionalShadows;
  const render = shadows.render;
  const probe = trackGeometry(device);
  // Caster edits redraw the spot depth without rewriting its fixed projection.
  const spot = renderer.spotShadows;
  const light = { position: [0, 1, 4, 1], directionToLight: [0, 0, 1, 0], range: 10, outerAngle: 75 };
  const uploads = () => writes.get(spot.bindings.matrixBuffer) ?? 0;
  const initialUploads = uploads();
  spot.invalidate();
  let casters, redraws = 0;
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
    spot.render(encoder, ranges, light, () => { redraws++; });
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
  async function verify(label, selected, extraBatches, expectedCasters, { absent, redraw } = {}) {
    const previous = redraws;
    // Check the first frame after each change, before rendering the reference.
    const outlined = await image(selected.renderNode, label, extraBatches, expectedCasters);
    const submitted = redraws;
    check(uploads() === initialUploads + 1, label + ' unexpected projection upload');
    if (redraw !== undefined) check(submitted - previous === Number(redraw), label + ' stale or redundant shadow');
    const buffers = [...probe.instances];
    const plain = await image(null, label, extraBatches, expectedCasters);
    check(redraws === submitted, label + ' unchanged shadow rendered again');
    check(buffers.every(buffer => probe.instances.has(buffer)), label + ' replaced steady instance buffers');
    // Project all eight world-space corners, including any rotated ancestors.
    const { width, height } = capture.canvas;
    const xs = [], ys = [];
    const sides = [-0.5, 0.5];
    for (const x of sides) for (const y of sides) for (const z of sides) {
      const world = vec4.transformMat4([x, y, z, 1], selected.renderNode.transform);
      const clip = vec4.transformMat4(world, renderer.view.viewProjection);
      xs.push((1 + clip[0] / clip[3]) * width / 2);
      ys.push((1 - clip[1] / clip[3]) * height / 2);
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
    await verifyReflections({ parent, box, left, right, renderer, verify });
    for (let i = 0; i < maxInstances - 2; i++) {
      const component = create();
      component.materialRuntime = new MaterialRuntime('Cube');
      component.geometryLease = geometryManager.acquireCube(2, () => {});
      leases.push(component.geometryLease);
      component.castShadows = false;
      filler.addComponent(component);
    }
    renderer.scene.addNode(filler);
    await verify('Shared overflow', right, 1, [0, 1.4]);
    check(right.cubeDrawable.instanceIndex === 0, 'Expected first overflow slot');
    // Defer the selected center cube behind the left Mesh. The right cube
    // then moves out of overflow when the Mesh gains a private material.
    box.transformRuntime.setScale(-1, 1, 1);
    await verify('Deferred at capacity', box, 1, [0, 1.4]);
    check(box.cubeDrawable.instanceIndex === maxInstances - 1, 'Deferred selection lost the last shared slot');
    const tint = right.cubeRuntime.material.parameter('tint');
    for (let cycle = 0; cycle < 2; cycle++) {
      motion.seek(0);
      await verify('Animated neighbor', right, 1, [0, 1.4]);
      check(right.cubeDrawable.instanceIndex === maxInstances - 2 &&
        box.cubeDrawable.instanceIndex === maxInstances - 1, 'Rejoined cube displaced the deferred selection');
      tint.value = [1, 0, 0, 1];
      right.transformRuntime.setScale(1, -1, 1);
      right.cubeRuntime.castShadows = false;
      left.meshRuntime.castShadows = true;
      await verify('Two private batches', left, 2, [-1.4, 0]);
      right.transformRuntime.enabled = false;
      await verify('Disabled selection', right, 2, [-1.4, 0], { absent: right });
      right.transformRuntime.enabled = true;
      await verify('Re-enabled selection', right, 2, [-1.4, 0]);
      right.transformRuntime.setScale(1, 1, 1);
      right.cubeRuntime.castShadows = true;
      motion.stop();
      tint.reset();
      await verify('Rejoined overflow', right, 1, [0, 1.4]);
    }
    left.transformRuntime.setScale(1, -1, 1);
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
    await verify('Deleted selection', left, 0, [0, 1.4], { absent: left });
    await verify('Surviving sibling', right, 0, [0, 1.4], { absent: left });
  } finally {
    spot.invalidate();
    box.transformRuntime.setScale(1, 1, 1);
    renderer.setOutlineMesh(null);
    if (motion.active) motion.stop();
    shadows.render = render;
    filler.detachSelf();
    for (const lease of leases) lease.release();
    probe.restore();
  }
}

async function verifyReflections({ parent, box, left, right, renderer, verify }) {
  const clip = { duration: 2, loop: false, tracks: [{
    target: { nodeId: null, instancePath: [], component: 'Transform', property: 'scale' },
    channels: { y: [{ time: 0, value: 1, interpolation: 'linear' },
      { time: 1, value: -1, interpolation: 'linear' }] },
  }] };
  const playback = new Playback(left, { find: () => ({ clip }) });
  const tick = time => playback.frame(time, renderer.scene, async () => {});
  const mesh = left.meshDrawable;
  const casters = [0, 1.4];
  const all = [-1.4, 0, 1.4];
  try {
    playback.play();
    await tick(0);
    await verify('Positive scale', left, 0, casters, { redraw: true });
    await tick(500);
    await verify('Collapsed Mesh', left, 0, casters, { absent: left, redraw: false });
    check(!left.transformRuntime.worldInverse && mesh.drawable.windingSplit === 0, 'Expected singular midpoint');
    const offset = mesh.instanceIndex * 16;
    check(mesh.drawable.inverseModelMatrices.slice(offset, offset + 16).every(Number.isFinite),
      'Singular scale uploaded a nonfinite inverse');
    await tick(1000);
    playback.pause();
    await verify('Reflected non-caster', left, 0, casters, { redraw: false });
    check(left.transformRuntime.worldInverse && mesh.instanceIndex === 2 && right.cubeDrawable.instanceIndex === 1,
      'Reflected placement did not recover in the deferred slot');
    await tick(1500);
    left.meshRuntime.castShadows = true;
    await verify('Paused caster enabled', left, 0, all, { redraw: true });
    // Change only the caster matrix. Batch identity, slot and ranges stay fixed.
    left.transformRuntime.setScale(0.75, 1, 1);
    await verify('Resized paused caster', left, 0, all, { redraw: true });
    check(mesh.instanceIndex === 2 && mesh.drawable.windingSplit === 2, 'Resize changed winding');
    playback.seek(0);
    await verify('Scrub to regular', right, 0, all, { redraw: true });
    check(mesh.instanceIndex === 1 && right.cubeDrawable.instanceIndex === 2, 'Scrub did not restore traversal order');
    playback.seek(1);
    await verify('Scrub to mirrored', left, 0, all, { redraw: true });
    playback.stop();
    await verify('Stopped reflection', left, 0, casters, { redraw: true });
  } finally {
    if (playback.active) playback.stop();
  }

  // Keep the camera and light fixed while the two side placements inherit
  // a rotated, nonuniform scale. Their centers stay on the parent's X axis.
  const rig = new RenderNode();
  parent.renderNode.addNode(rig);
  rig.addNode(left.renderNode);
  rig.addNode(right.renderNode);
  try {
    rig.setFromAngles(Math.PI / 6, 0, 0);
    rig.setScale(1, -1.25, 0.75);
    await verify('Inherited reflection', right, 0, casters, { redraw: true });
    check(mesh.drawable.windingSplit === 1, 'Both children should inherit the reflected winding');
    right.transformRuntime.setScale(1, -1, 1);
    await verify('Double reflection', left, 0, casters, { redraw: true });
    check(mesh.drawable.windingSplit === 2 && mesh.instanceIndex === 2 &&
      right.cubeDrawable.instanceIndex === 1 && box.cubeDrawable.instanceIndex === 0,
    'Double reflection failed to cancel');
  } finally {
    right.transformRuntime.setScale(1, 1, 1);
    parent.renderNode.addNode(left.renderNode);
    parent.renderNode.addNode(right.renderNode);
    rig.detachSelf();
  }
}
