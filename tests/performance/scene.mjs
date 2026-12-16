import Scene from '../../src/Scene/Types/Scene';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';

export function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Feed the same cached descriptors as a scene load, excluding network and database time.
export function fixture(count, animated = false) {
  const data = { nodes: [], components: [], objects: [] };
  for (let id = 1; id <= count; id++) {
    const parent = Math.floor((id - 2) / 8);
    if (id > 1) data.nodes[parent].children.push(id);
    data.nodes.push({ sceneId: 1, id, sceneObjectId: id, children: [] });
    data.objects.push({ id, name: 'Node ' + id, components: ['Transform'] });
    data.components.push({ sceneObjectId: id, type: 'Transform', props: { translate: [id, 0, 0] } });
  }
  if (animated) {
    data.objects[0].components.push('AnimationPlayer');
    data.components.push({ sceneObjectId: 1, type: 'AnimationPlayer', props: {
      clips: [{ alias: 'move', clipId: 1 }], autoplay: 'move', speed: 1,
    } });
  }
  return data;
}

export function cache(data) {
  const scene = new Scene(1);
  // Fail on any attempted persistence, even if an async operation swallows the error.
  scene.saves.enqueue = () => { authoringAttempts++; throw new Error('Unexpected save'); };
  scene.recordSceneEdit = () => { authoringAttempts++; throw new Error('Unexpected history entry'); };
  scene.processNodeResponse(data);
  return scene;
}

export async function tree(data) {
  const scene = cache(data);
  const root = await scene.createTree(1, 1);
  const graph = new SceneGraph();
  graph.addNode(root.renderNode);
  const nodes = [root];
  for (const node of nodes) nodes.push(...node.children);
  check(nodes.length === data.nodes.length, 'Incomplete hierarchy');
  scene.getModifiers = () => { throw new Error('Unexpected prefab resolution during playback'); };
  return { scene, root, graph, nodes };
}

let authoringAttempts = 0;
export function verifyAuthoring() {
  check(!authoringAttempts, 'Unexpected authoring side effects');
}
