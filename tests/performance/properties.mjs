/* global window, performance */
import { PSNumber } from '../../src/Renderer/Properties/Property';
import Scene from '../../src/Scene/Types/Scene';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import ParticleRuntime from '../../src/Renderer/ParticleSystem/ParticleRuntime';
import ParticleSystem from '../../src/Renderer/ParticleSystem/ParticleSystem';
import ParticleSystemProps from '../../src/Renderer/ParticleSystem/ParticleSystemProps';
import Playback from '../../src/Animation/Playback';
import { seededRandom } from '../../src/Animation/Simulation';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Feed the same cached descriptors as a scene load, excluding network and database time.
function fixture(count, animated = false) {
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

function prefabs() {
  const data = fixture(16);
  // Three shared nested prefab definitions plus 64 outer placements.
  for (let level = 1; level <= 4; level++) {
    const id = 1 << (level + 5);
    for (let i = 0; i < (level === 4 ? 64 : 1); i++) {
      const pathId = (id - 64) ^ 1;
      const patch = level === 4 ? { translate: [i, 2, 3] } : { scale: [level, 1, 1] };
      data.nodes.push({ id: id + i, sceneId: level + 1, rootSceneId: level,
        rootNodeId: level === 1 ? 1 : id / 2,
        modifications: [{ pathId, addedNodes: [], sceneObject: { Transform: patch } }] });
    }
  }
  return data;
}

function cache(data) {
  const scene = new Scene(1);
  // Fail on any attempted persistence, even if an async operation swallows the error.
  scene.saves.enqueue = () => { authoringAttempts++; throw new Error('Unexpected save'); };
  scene.recordSceneEdit = () => { authoringAttempts++; throw new Error('Unexpected history entry'); };
  scene.processNodeResponse(data);
  return scene;
}

async function tree(count, animated = false) {
  const scene = cache(fixture(count, animated));
  const root = await scene.createTree(1, 1);
  const graph = new SceneGraph();
  graph.addNode(root.renderNode);
  const nodes = [root];
  for (const node of nodes) nodes.push(...node.children);
  check(nodes.length === count, 'Incomplete hierarchy');
  scene.getModifiers = () => { throw new Error('Unexpected prefab resolution during playback'); };
  return { scene, root, graph, nodes };
}

function reads(wrapped) {
  const fields = Array.from({ length: 1024 }, (_, i) => wrapped ? new PSNumber(i) : { value: i });
  return () => {
    let sum = 0;
    if (wrapped) {
      for (let i = 0; i < 1048576; i++) sum += fields[i & 1023].get();
    } else {
      for (let i = 0; i < 1048576; i++) sum += fields[i & 1023].value;
    }
    check(sum === 536346624, 'Read checksum');
    return sum;
  };
}

const workloads = {
  plain: () => reads(false),
  property: () => reads(true),
  runtime() {
    const fields = Array.from({ length: 1024 }, (_, i) => new ParticleRuntime(i));
    return () => {
      let sum = 0;
      for (let i = 0; i < 1048576; i++) sum += fields[i & 1023].emissionRate;
      check(sum === 536346624, 'Runtime read checksum');
      return sum;
    };
  },
  instantiate() {
    const data = prefabs();
    let roots;
    return async () => {
      const scene = cache(data);
      roots = [];
      for (let i = 0; i < 64; i++) roots.push(await scene.createTree(512 + i, 5));
      const last = roots.at(-1).renderNode;
      check(last.translate[0] === 63 && last.scale[0] === 3 && roots[0].renderNode.translate[0] === 0,
        'Prefab inheritance');
      return last.translate[0];
    };
  },
  async staticScene() {
    const { graph, nodes } = await tree(2048);
    graph.updateTransforms();
    // A clean root can exit faster than the browser clock resolution.
    const repetitions = 131072;
    const update = () => {
      for (let i = 0; i < repetitions; i++) graph.updateTransforms();
      const x = nodes.at(-1).renderNode.transform[12];
      check(x > 2048, 'World transforms');
      return x;
    };
    update.repetitions = repetitions;
    return update;
  },
  async animation() {
    const { root, graph, nodes, scene } = await tree(513, true);
    const clip = { duration: 1, loop: true, tracks: nodes.slice(1).map(({ id }) => ({
      target: { nodeId: id, instancePath: [], component: 'Transform', property: 'translate' },
      channels: { x: [{ time: 0, value: 0, interpolation: 'linear' },
        { time: 1, value: 60, interpolation: 'linear' }] },
    })) };
    const player = new Playback(root, { find: () => ({ clip }) });
    player.play();
    check(player.targets.size === 512, 'Missing animation bindings');
    player.rebuild = () => { throw new Error('Unexpected rebinding during playback'); };
    const live = root.animationPlayerRuntime;
    const authored = root.sceneObject.components.AnimationPlayer;
    const source = player.sources.get(authored);
    let tick = 0;
    return async () => {
      // Repeated writes at one scene time must coalesce without recompiling tracks.
      live.speed = 2;
      live.speed = 1;
      check(player.sources.get(authored) === source && source.events.length === 1 && authored.speed.get() === 1,
        'Speed change replaced the source or duplicated commands');
      await player.frame(tick * 1000 / 60, graph, async () => {});
      const x = nodes.at(-1).renderNode.translate[0];
      const boundary = tick % 60 === 0 && x === 60;
      check(!player.warning && (Math.abs(x - tick % 60) < 0.001 || boundary), 'Playback ' + x);
      check(!scene.canUndoScene && !scene.canRedoScene, 'Playback history');
      tick++;
      return x;
    };
  },
  async script() {
    const { graph, nodes, scene } = await tree(1024);
    graph.updateTransforms();
    const transforms = nodes.map(node => node.transformRuntime);
    const write = () => {
      // Use the public mutation path, including matrix invalidation.
      const before = transforms[0].position[0];
      for (let i = 0; i < 1048576; i++) transforms[i & 1023].translateBy(1, 0, 0);
      check(!scene.canUndoScene && !scene.canRedoScene
        && nodes[0].sceneObject.components.Transform.translate.get()[0] === 1,
        'Runtime writes escaped into authored state');
      check(transforms[0].position[0] === before + 1024, 'Runtime write count');
      return transforms[0].position[0];
    };
    // Keep the script budget scoped to writes. Flush between samples so each
    // batch starts clean and checks the resulting world coordinates.
    write.verify = () => {
      graph.updateTransforms();
      check(transforms[0].worldMatrix[12] === transforms[0].position[0], 'Stale world matrix');
    };
    return write;
  },
  async particles() {
    const props = new ParticleSystemProps({ maxPoints: 10000, duration: 60, lifetime: { value: [60, 60] },
      emissions: { rate: 10000 }, shape: { type: 'Sphere' }, collision: { enabled: false } });
    const system = new ParticleSystem(props);
    new RenderNode().addComponent(system);
    system.resetSimulation(seededRandom(3));
    let tick = 0;
    async function advance() {
      await system.update(tick++ * 1000 / 60, 1 / 60, {});
    }
    for (let i = 0; i <= 61; i++) await advance();
    return async () => {
      await advance();
      check(system.particles.size === 10000, 'Particle count ' + system.particles.size);
      return system.particles.values().next().value.position[0];
    };
  },
};

let authoringAttempts = 0;
let step;
window.bench = {
  names: Object.keys(workloads),
  async setup(name) {
    const start = performance.now();
    step = await workloads[name]();
    return performance.now() - start;
  },
  clear() { step = undefined; },
  async run(count) {
    const times = [];
    let checksum = 0;
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      checksum += await step();
      times.push((performance.now() - start) / (step.repetitions ?? 1));
      step.verify?.();
    }
    check(!authoringAttempts, 'Unexpected authoring side effects');
    check(Number.isFinite(checksum), 'Non-finite output');
    return { times, checksum };
  },
};
