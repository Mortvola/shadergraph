import Scene from '../../src/Scene/Types/Scene';
import { check } from '../inspector/input.mjs';
import { delayReplacement } from './mesh-editing.mjs';

const empty = snapshot => Object.values(snapshot).every(value => value === 0);

// Close the project after actual tree expansion but before SceneProjectItem
// receives the scene. Only the load itself can dispose this late result.
async function verifyLateScene(project, item, ready, ownership) {
  const load = Scene.fromDescriptor;
  let bindings;
  Scene.fromDescriptor = async descriptor => {
    const scene = await load.call(Scene, descriptor);
    await ready(scene, scene.root.children);
    bindings = scene.root.children.map(node => node.binding);
    check(ownership('Unpublished scene', bindings).displayed === 2, 'Late scene missing its leases');
    project.releaseScenes();
    return scene;
  };
  try {
    const first = item.getItem();
    check(first === item.getItem(), 'Overlapping scene loads did not share the request');
    check(await first === null && bindings && !item.item && await item.getItem() === null,
      'A late scene was cached after project closure');
    check(empty(ownership('Late scene settled', bindings)), 'Late scene retained mesh resources');
  } finally {
    Scene.fromDescriptor = load;
    project.releaseScenes();
  }
}

export async function verifyMeshSwitching({
  project, projectId, overflowStage, meshStage, ready, draw, counts, ownership, renderer, replaceCanvas, recreate,
}) {
  const item = descriptor => project.getAllItemsOfType('scene').find(entry => entry.itemId === descriptor.id);
  const cycles = 3;
  const results = [];
  for (const outsideTree of [false, true]) {
    await project.open(projectId);
    const largeItem = item(overflowStage);
    const smallItem = item(meshStage);
    const before = counts.builds;
    const large = await largeItem.getItem();
    try {
      const panels = large.root.children.flatMap(bank => bank.children);
      const small = await smallItem.getItem();
      const pair = small.root.children;
      check(panels.length === 1024 && pair.length === 2, 'Incorrect panel fixtures');
      const [accent, sibling] = panels;
      accent.meshRuntime.materialId = 2;
      const nodes = [...panels, ...pair];
      await ready(large, panels);
      await ready(small, pair);
      const bindings = nodes.map(node => node.binding);
      const tint = accent.meshRuntime.material.parameter('tint');
      tint.value = [1, 0, 0, 1];
      large.renderScene();
      await draw(panels.length, 3);
      const shared = sibling.meshDrawable.drawable;
      const isolated = accent.meshDrawable.drawable;
      let graph = renderer.scene;
      function snapshot(stage, overflow) {
        const state = ownership(stage, bindings);
        check(state.geometries === 1 && state.displayed === nodes.length && state.leases === nodes.length &&
          state.shared === 1 && state.private === 1 && !state.reserved && state.overflow === overflow &&
          state.cpuInstanceBytes === (2 + overflow) * 160000 && state.gpuInstanceBytes === state.cpuInstanceBytes &&
          !state.queued && !state.waiting && !state.preparing && counts.builds === before + 1,
          stage + ' unexpected ownership ' + JSON.stringify(state));
        check(graph.overflowOwners.size === overflow && graph.overflowOwners.has(shared) === !!overflow &&
          sibling.meshDrawable.drawable === shared && accent.meshDrawable.drawable === isolated &&
          isolated !== shared && isolated.vertexBuffer === shared.vertexBuffer &&
          tint.valid && tint.value[0] === 1 && tint.value[1] === 0, stage + ' lost cached state');
        return state;
      }
      const expanded = snapshot('Large scene', 1);
      const allocated = counts.instanceBuffers;
      let trimmed;
      for (let i = 0; i < cycles; i++) {
        const extra = shared.overflow.batches[0];
        large.removeScene();
        check(await smallItem.getItem() === small, 'Small scene rebuilt');
        small.renderScene();
        snapshot('Before small frame', 1);
        await draw(2);
        trimmed = snapshot('After small frame', 0);
        check(extra.disposed && pair.every(node => node.meshDrawable.drawable === shared),
          'Small frame retained overflow or lost sharing');
        small.removeScene();
        check(await largeItem.getItem() === large, 'Large scene rebuilt');
        large.renderScene();
        snapshot('Before large frame', 0);
        await draw(panels.length, 3);
        snapshot('After large frame', 1);
        check(shared.overflow.batches[0] !== extra && counts.instanceBuffers === allocated + 3 * (i + 1),
          'Return should recreate only one overflow batch');
      }

      if (outsideTree) {
        const beforeSwap = counts.instanceBuffers;
        const oldGraph = graph;
        const material = accent.meshDrawable.material;
        const nextCanvas = replaceCanvas();
        snapshot('Canvas replaced', 0);
        await draw(panels.length, 3);
        snapshot('Replacement canvas rendered', 1);
        large.removeScene();
        renderer = await recreate(nextCanvas);
        graph = renderer.scene;
        check(graph !== oldGraph && !oldGraph.overflowOwners.size && !large.root.renderNode.parentNode,
          'Old renderer retained scene or overflow');
        snapshot('Renderer replaced', 0);
        check(await smallItem.getItem() === small && await largeItem.getItem() === large,
          'Renderer recreation evicted a cached scene');
        large.renderScene();
        await draw(panels.length, 3);
        snapshot('Replacement renderer submitted', 1);
        check(accent.meshDrawable.material === material && counts.instanceBuffers === beforeSwap + 6,
          'Canvas or renderer replacement rebuilt material or base buffers');

        // Simulate a refreshed listing that no longer includes the active item.
        const folder = largeItem.parent;
        folder.addItems(folder.items.filter(entry => entry !== largeItem));
        check(!item(overflowStage), 'Active scene still in project listing');
      }
      let closing, released;
      const retired = await delayReplacement(async () => {
        const runtime = pair[0].meshRuntime;
        runtime.setGeometry({ ...runtime.geometry, width: 2 });
        await Promise.resolve();
        sibling.meshRuntime.setGeometry({ ...sibling.meshRuntime.geometry, width: 3 });
        closing = ownership('Closing during replacement', bindings);
        check(closing.pending === 1 && closing.preparing === 1 && closing.queued === 1 && closing.overflow === 1 &&
          closing.geometries === 2 && closing.reserved === 1 && closing.gpuInstanceBytes === 640000,
          'Expected pending and queued replacements at project close');
        project.releaseScenes(large);
        released = ownership('Immediately after close', bindings);
        check(released.preparing === 1 && empty({ ...released, preparing: 0 }) &&
          !graph.overflowOwners.size && !large.root && !small.root && !tint.valid && !smallItem.item &&
          (outsideTree || !largeItem.item), 'Project retained active or cached resources');
      });
      const closed = ownership('Settled project close', bindings);
      check(!retired.geometryLease && empty(closed) && counts.builds === before + 2,
        'Late completion resurrected a mesh or queued a build');
      results.push({ outsideTree, cycles, expanded, trimmed, closing, released, closed });
    } finally {
      project.releaseScenes(large);
    }
  }
  await project.open(projectId);
  await verifyLateScene(project, item(meshStage), ready, ownership);
  return results;
}
