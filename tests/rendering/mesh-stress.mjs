/* global performance */
import Scene from '../../src/Scene/Types/Scene';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { check } from '../inspector/input.mjs';

// A hundred placements of Rack each inherit the same rounded Panel. Drive the
// inspector targets and the real save queue, measuring only mesh buffers.
export async function verifyMeshStress({ workshop, renderer, ready, draw, counts, checkBuffers }) {
  const start = { ...counts };
  const size = 100;
  const panels = scene => scene.root.children.map(rack => rack.children[0]);
  const batch = node => node.meshDrawable.drawable;
  const scene = await Scene.fromDescriptor(workshop);
  let editedId;
  const edits = 300;
  let editMs;
  try {
    const nodes = panels(scene);
    check(nodes.length === size, 'Missing nested Mesh placements');
    const [front, sibling] = nodes;
    editedId = front.parent.actualNodeId;
    await ready(scene, nodes);
    scene.renderScene();
    const shared = batch(front);
    check(nodes.every(n => batch(n) === shared) && counts.builds === start.builds + 1, 'Cold Mesh sharing');
    checkBuffers(1, 1, 'Cold Mesh scene');
    const warm = { ...counts };
    const originalX = renderer.camera.position[0];
    for (let i = 0; i < 20; i++) {
      renderer.camera.position[0] = originalX + (i < 10 ? 0 : (i - 10) / 20);
      await draw(size);
    }
    renderer.camera.position[0] = originalX;
    for (let i = 0; i < 10; i++) {
      const custom = i % 2 === 0;
      front.meshRuntime.castShadows = !custom;
      front.meshRuntime.materialId = custom ? 1 : undefined;
      await ready(scene, [front]);
      check(batch(front).vertexBuffer === shared.vertexBuffer && front.meshDrawable.castShadows === !custom,
        'Mesh placement swap changed geometry or lost shadow flag');
      await draw(size, custom ? 2 : 1);
      checkBuffers(1, custom ? 2 : 1, 'Mesh placement swap');
    }
    check(counts.builds === warm.builds && counts.bytes === warm.bytes && counts.writes === warm.writes,
      'Static frames, navigation or placement edits regenerated geometry');

    const owner = front.sceneObject.components.Mesh;
    const begin = key => scene.beginPropertyEdit(front, meshFields[key].target(owner, front));
    const radius = begin('bevelRadius');
    check(radius.preview(0.5), 'Maximum radius rejected');
    await ready(scene, [front]);
    const clamped = batch(front);
    const built = counts.builds;
    for (let i = 1; i <= 100; i++) check(radius.preview(i), 'Clamped radius rejected');
    check(!front.meshLoading && batch(front) === clamped && counts.builds === built, 'Equivalent radii rebuilt');
    radius.cancel();
    await ready(scene, [front]);
    check(batch(front) === shared && !scene.canUndoScene, 'Cancelled edit retained a unique mesh');

    const edit = begin('width');
    const before = { ...counts };
    const then = performance.now();
    for (let i = 1; i <= edits; i++) {
      check(edit.preview(1 + i / edits), 'Live width edit failed');
      // Resolve every fifth request. The others are superseded before publication.
      if (i % 5 === 0) {
        await ready(scene, [front]);
        checkBuffers(2, 2, 'Published preview ' + i);
        check(Math.abs(front.meshWorldBounds.max[0] - (1 + i / edits) / 2) < 1e-6, 'Stale preview bounds');
      } else {
        const held = i < 5 ? 2 : 3;
        checkBuffers(held, held, 'Pending preview ' + i);
      }
      check(batch(sibling) === shared, 'Sibling lost shared geometry');
    }
    editMs = performance.now() - then;
    check(counts.builds - before.builds === edits && counts.buffers - before.buffers === 4 * edits,
      'Unexpected live edit allocations');
    edit.commit();
    await scene.pendingSaves;
    check(!scene.saveErrors.size && scene.sceneUndo.length === 1, 'Continuous edit split history');
    const history = async direction => {
      await scene.stepSceneHistory(direction);
      await ready(scene, nodes);
      check(!scene.saveErrors.size, 'Nested history failed ' + direction);
    };
    const committed = counts.builds;
    await history('undo');
    check(batch(front) === shared && counts.builds === committed, 'Undo rebuilt shared original');
    checkBuffers(1, 1, 'Undo width');
    await history('redo');
    check(batch(front) !== shared && owner.geometry.width.override, 'Missing width redo');
    const transfer = scene.getApplyTargets(front, 'Mesh', 'geometry.width')
      .find(item => item.label === 'Apply as override in Rack');
    check(transfer, 'Missing nested Mesh transfer');
    transfer.action();
    await scene.pendingSaves;
    await ready(scene, nodes);
    check(!scene.saveErrors.size && nodes.every(n => batch(n) === batch(front)) && !owner.geometry.width.override,
      'Nested transfer did not converge on one geometry');
    checkBuffers(1, 1, 'Nested transfer');
    await history('undo');
    check(owner.geometry.width.override && sibling.meshRuntime.geometry.width === 1, 'Nested transfer undo');
    await history('redo');
    check(sibling.meshRuntime.geometry.width === 2, 'Nested transfer redo');
    await history('undo');
    await draw(size, 2);
  } finally {
    scene.dispose();
  }
  checkBuffers(0, 0, 'Close edited scene');

  const reloads = 20;
  let savedWidth = 2;
  for (let i = 0; i < reloads; i++) {
    const reopened = await Scene.fromDescriptor(workshop);
    try {
      const nodes = panels(reopened);
      await ready(reopened, nodes);
      reopened.renderScene();
      const edited = nodes.filter(n => n.parent.actualNodeId === editedId);
      check(edited.length === 1 && nodes.every(n => {
        const local = n === edited[0];
        return n.meshRuntime.geometry.width === (local ? savedWidth : 1) && n.meshRuntime.geometry.bevelRadius === 0.25
          && n.sceneObject.components.Mesh.geometry.width.override === (local && savedWidth !== 1);
      }), 'Nested Mesh placement changed on reopen');
      const expected = savedWidth === 1 ? 1 : 2;
      await draw(size, expected);
      checkBuffers(expected, expected, 'Reopen ' + i);
      // Alternate a field revert and a new local edit. The following load
      // must see the last committed descriptor, including pruned groups.
      const node = edited[0];
      if (i % 2 === 0) {
        reopened.getApplyTargets(node, 'Mesh', 'geometry.width')
          .find(item => item.label === 'Revert Override').action();
        savedWidth = 1;
      } else {
        const target = meshFields.width.target(node.sceneObject.components.Mesh, node);
        const edit = reopened.beginPropertyEdit(node, target);
        savedWidth = 2 + i;
        check(edit.preview(savedWidth), 'Reopened width edit rejected');
        edit.commit();
      }
      await reopened.pendingSaves;
      await ready(reopened, nodes);
      check(!reopened.saveErrors.size && reopened.sceneUndo.length === 1 &&
        node.meshRuntime.geometry.width === savedWidth, 'Reopened edit failed');
      const unique = savedWidth === 1 ? 1 : 2;
      checkBuffers(unique, unique, 'Resave ' + i);
      await draw(size, unique);
    } finally {
      reopened.dispose();
    }
    checkBuffers(0, 0, 'Close ' + i);
  }
  check(counts.writes === start.writes, 'Rewrote immutable geometry');
  return { size, edits, editMs, reloads, builds: counts.builds - start.builds, bytes: counts.bytes - start.bytes };
}
