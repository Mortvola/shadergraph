import Scene from '../../src/Scene/Types/Scene';
import { check } from '../inspector/input.mjs';
import { delayReplacement } from './mesh-editing.mjs';

// Scene-owned meshes and two placements of one Cube prefab use the same unit box.
export async function verifyMeshRemoval({ lifetime, ready, draw, counts, ownership, checkBuffers }) {
  const scene = await Scene.fromDescriptor(lifetime);
  const root = scene.root;
  const group = root.children.find(n => n.sceneObject.name.get() === 'Group');
  const board = root.children.find(n => n.sceneObject.name.get() === 'Board');
  const survivor = root.children.find(n => n.cubeRuntime);
  const wrapper = root.children.find(n => n.sceneObject.name.get() === 'Wrapper');
  const nested = wrapper.children[0];
  const batch = node => node.meshDrawable.drawable;
  const history = async direction => {
    const action = (direction === 'undo' ? scene.sceneUndo : scene.sceneRedo).at(-1);
    check(action, 'No mesh edit available for ' + direction);
    await scene.stepSceneHistory(direction);
    check(!scene.saveErrors.size && !scene.treeError, 'Failed to ' + direction + ' ' + action.label + ' ' +
      JSON.stringify({ errors: [...scene.saveErrors], tree: scene.treeError }));
  };
  const resize = width => board.meshRuntime.setGeometry({ ...board.meshRuntime.geometry, width });
  try {
    const nodes = [survivor, group, nested, board];
    await ready(scene, nodes);
    scene.renderScene();
    await draw(4);
    const shared = batch(survivor);
    const original = survivor.meshDrawable;
    const originalBindings = nodes.map(n => n.binding);
    const initial = ownership('Shared Cube and Mesh', originalBindings);
    check(initial.shared === 1 && initial.leases === 4 && nodes.every(n => batch(n) === shared),
      'Fixture did not share the unit box');
    const unchanged = () => check(survivor.meshDrawable === original && batch(survivor) === shared &&
      !shared.disposed && !scene.saveErrors.size, 'Unrelated edit displaced surviving prefab');

    // Remove the component through persisted history while its replacement is preparing.
    const removed = await delayReplacement(async () => {
      resize(2);
      await Promise.resolve();
      ownership('Before component removal', originalBindings);
      checkBuffers(2, 2, 'Before component removal');
      await scene.setComponentPresence(board, 'Mesh', null);
      check(board.parent === root && !board.meshDrawable && !board.meshRuntime, 'Component removal lost node');
      const state = ownership('Component removed', originalBindings);
      check(state.leases === 3 && state.preparing === 1 && !state.pending, 'Removed component kept leases');
    });
    check(!removed.geometryLease && !board.meshDrawable, 'Removed component published late');
    check(!ownership('Component removal settled', originalBindings).preparing,
      'Component removal retained work');
    const builds = counts.builds;
    for (const direction of ['undo', 'redo', 'undo']) {
      await history(direction);
      const present = direction === 'undo';
      if (present) await ready(scene, [board]);
      check(present ? batch(board) === shared : !board.meshDrawable, 'Component history lost sharing');
      await draw(present ? 4 : 3);
      ownership('Component ' + direction, nodes.map(n => n.binding).filter(Boolean));
      checkBuffers(1, 1, 'Component ' + direction);
      unchanged();
    }
    check(counts.builds === builds, 'Restoring the component rebuilt live geometry');

    // Moving a placement must preserve even an unpublished lease.
    const binding = board.binding;
    const moved = await delayReplacement(async () => {
      resize(3);
      await Promise.resolve();
      const pending = binding.pending;
      await scene.moveNode(board, group);
      check(board.parent === group && pending && binding.pending === pending, 'Move replaced pending lease');
      for (const direction of ['undo', 'redo']) {
        await history(direction);
        check(board.parent === (direction === 'undo' ? root : group) && board.binding === binding &&
          binding.pending === pending && batch(board) === shared, 'Reparent history restarted preparation');
      }
    });
    await ready(scene, [board]);
    check(board.meshDrawable === moved && board.meshWorldBounds.max[0] === 1.5, 'Moved replacement lost');
    board.sceneObject.components.Mesh.resetRuntime();
    await ready(scene, [board]);
    check(batch(board) === shared, 'Reset failed to rejoin shared batch');

    // Split the parent into a private batch and delete it while its child
    // is waiting for a replacement surface.
    group.meshRuntime.materialId = 2;
    await ready(scene, [group]);
    group.meshRuntime.material.parameter('tint').value = [1, 0, 0, 1];
    await draw(4, 2);
    const split = ownership('Before subtree deletion', nodes.map(n => n.binding));
    const privateBatch = batch(group);
    check(split.shared === 1 && split.private === 1 && privateBatch.vertexBuffer === shared.vertexBuffer,
      'Private tint failed to split instance storage');
    const bindings = nodes.map(n => n.binding);
    const deleted = await delayReplacement(async () => {
      resize(4);
      await Promise.resolve();
      ownership('Pending subtree replacement', bindings);
      checkBuffers(2, 3, 'Pending subtree replacement');
      await scene.deleteNode(group);
      const after = ownership('Deleted subtree', bindings);
      check(after.leases === 2 && after.shared === 1 && !after.private && after.preparing === 1 &&
        privateBatch.disposed && !board.meshDrawable && !group.meshDrawable && batch(nested) === shared,
        'Deleted subtree retained mesh resources');
      unchanged();
    });
    check(!deleted.geometryLease && !ownership('Settled deletion', bindings).preparing,
      'Deleted subtree accepted late work');
    const beforeRestore = counts.builds;
    await history('undo');
    const restored = root.children.find(n => n.actualNodeId === group.actualNodeId);
    const subtree = [restored, ...restored.children];
    await ready(scene, subtree);
    check(subtree.length === 2 && subtree.every(n => batch(n) === shared) && counts.builds === beforeRestore,
      'Restored subtree lost shared geometry');
    await draw(4);
    const restoredBindings = [survivor, nested, ...subtree].map(n => n.binding);
    ownership('Subtree undo', restoredBindings);
    await history('redo');
    ownership('Subtree redo', restoredBindings);
    unchanged();
    checkBuffers(1, 1, 'Subtree redo');
    await draw(2);

    // The server currently issues no undo token for an ordinary subtree
    // containing a prefab. Verify its teardown independently of history.
    await scene.deleteNode(wrapper);
    const remaining = ownership('Removed mixed subtree', bindings);
    check(remaining.leases === 1 && !nested.meshDrawable && !wrapper.parent, 'Nested prefab lease survived');
    unchanged();
    await draw(1);

    await scene.deleteNode(survivor);
    checkBuffers(0, 0, 'Final placement removed');
    await history('undo');
    const [fresh] = root.children;
    await ready(scene, [fresh]);
    check(shared.disposed && batch(fresh).vertexBuffer !== shared.vertexBuffer &&
      batch(fresh).modelMatrixBuffer !== shared.modelMatrixBuffer && counts.builds === beforeRestore + 1,
      'History reused evicted buffers or rebuilt more than once');
    await draw(1);
    const freshBinding = fresh.binding;
    ownership('Final placement undo', [freshBinding]);
    await history('redo');
    ownership('Final placement redo', [freshBinding]);
    checkBuffers(0, 0, 'Final placement redo');
  } finally {
    scene.dispose();
  }
  checkBuffers(0, 0, 'Removal fixture closed');
}
