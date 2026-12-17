/* global performance, window */
import { runInAction } from 'mobx';
import Playback from '../../src/Animation/Playback';
import { materialKey } from '../../src/Animation/Material';
import { seededRandom } from '../../src/Animation/Simulation';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import SceneObject from '../../src/Scene/Types/SceneObject';
import { cache, check, fixture, verifyAuthoring } from './scene.mjs';

const tint = { propertyId: 'tint', name: 'Tint', dataType: 'color', value: [1, 0, 0, 1] };
const property = materialKey('ParticleSystem', 7, tint);
const curve = value => [{ time: 0, value, interpolation: 'linear' },
  { time: 4, value: value + 256, interpolation: 'linear' }];
const track = (nodeId, property, channels, component = 'Transform') =>
  ({ target: { nodeId, instancePath: [], component, property }, channels });
const clip = (tracks, sequence = []) => ({ duration: 4, loop: true, tracks, sequence });

function inputs(name, count) {
  const data = fixture(count + 1, name === 'dense' || name === 'emitters');
  const tracks = [];
  for (const object of data.objects.slice(1)) {
    const id = object.id;
    if (name === 'dense') {
      tracks.push(track(id, 'translate', { x: curve(id), y: curve(2), z: curve(3) }),
        track(id, 'rotate', { x: curve(4), y: curve(5), z: curve(6) }),
        track(id, 'scale', { x: curve(7), y: curve(8), z: curve(9) }));
    } else if (name === 'emitters') {
      object.components.push('ParticleSystem');
      data.components.push({ sceneObjectId: id, type: 'ParticleSystem', props: { renderer: { materialId: 1 } } });
      tracks.push(track(id, property, { w: [{ time: 0, value: 0.5, interpolation: 'linear' }] }, 'ParticleSystem'));
    } else {
      const props = { clips: [{ alias: 'move', clipId: 1 }], autoplay: 'move', speed: 1 };
      if (name === 'nested') props.machine = {
        enabled: true, entry: 'base', states: [{ id: 'base', name: 'Base', clipId: 1, x: 0, y: 0 }],
        transitions: [], parameters: [], layers: [{ clipId: 4, weight: 0.25 }],
      };
      object.components.push('AnimationPlayer');
      data.components.push({ sceneObjectId: id, type: 'AnimationPlayer', props });
    }
  }
  if (name === 'emitters') runInAction(() => materialManager.materialItems.set(1, {
    shaderId: 7, shaderDescriptor: { properties: [tint] }, properties: [],
  }));
  const child = clipId => clip([], [{ id: 'child', kind: 'clip', clipId, time: 0 }]);
  const move = offset => clip([track(null, 'translate', { x: curve(offset) })]);
  const clips = name === 'nested' ? [child(2), child(3), move(2), move(42)]
    : [name === 'players' ? move(2) : clip(tracks)];
  return { name, count, data, clips };
}

// Each definition occurs exactly once in these fixtures. Build its components first
// so the browser can collect garbage before measuring hierarchy and graph ownership.
async function attach(state) {
  const { scene, objects } = state;
  const create = SceneObject.fromDescriptor;
  SceneObject.fromDescriptor = descriptor => {
    const object = objects.get(descriptor.id);
    check(objects.delete(descriptor.id), 'Missing or repeated definition');
    return object;
  };
  try {
    check(await scene.pushTree(1, 1), scene.treeError);
    check(!objects.size, 'Unused definition');
  } finally {
    SceneObject.fromDescriptor = create;
  }
  const graph = new SceneGraph();
  graph.addNode(scene.root.renderNode);
  const nodes = [scene.root];
  for (const node of nodes) nodes.push(...node.children);
  check(nodes.length === state.count + 1, 'Incomplete scene');
  state.nodes = nodes.slice(1);
  state.graph = graph;
  state.playback = new Playback(scene.root, { find: id => ({ clip: state.clips[id - 1] }) });
}

function start({ playback, count }) {
  // Time the actual initial binding observer inside play, including its first rebuild.
  const watch = playback.watch;
  let bindingMs;
  playback.watch = function() {
    const before = performance.now();
    watch.call(this);
    bindingMs = performance.now() - before;
  };
  try {
    playback.play();
    check(playback.targets.size === count && !playback.warning, 'Missing animation targets');
  } finally {
    delete playback.watch;
  }
  return bindingMs;
}

function pose({ playback, nodes, name }) {
  playback.seek(0.5);
  let sum = 0;
  for (const node of nodes) {
    if (name === 'emitters') {
      const color = node.particleSystem.preview[property];
      check(color[0] === 1 && color[3] === 0.5 && !node.particleSystem.particles.size, 'Incorrect idle tint');
      sum += color[3];
    } else {
      const { translate, angles, scale } = node.renderNode;
      const expected = name === 'dense' ? node.id + 32 : name === 'nested' ? 44 : 34;
      check(translate[0] === expected, 'Incorrect position');
      if (name === 'dense') check(translate[2] === 35 && angles[1] === 37 && scale[2] === 41, 'Missing channels');
      sum += translate[0];
    }
  }
  return sum;
}

let state;
const phases = {
  descriptors() {
    state.scene = cache(state.data);
    delete state.data;
  },
  components() {
    state.objects = new Map();
    for (const [id, { descriptor, components }] of state.scene.objects) {
      state.objects.set(id, SceneObject.fromDescriptor(descriptor, components));
    }
  },
  hierarchy: () => attach(state),
  play() { return { bindingMs: start(state) }; },
  pose() { return { checksum: pose(state) }; },
  async simulate() {
    check(state.graph.particleSystems.size === state.count, 'Missing emitters');
    let seed = 0;
    for (const system of state.graph.particleSystems) {
      system.resetSimulation(seededRandom(++seed));
      await system.update(0, 0, {});
      check(system.particles.size === 1, 'Expected one particle per emitter');
    }
  },
  stop() {
    state.playback.stop();
    check(!state.playback.targets.size && state.nodes.every(node =>
      !node.positionPreview && node.renderNode.translate[0] === node.id), 'Stop retained a pose');
  },
  dispose() {
    state.graph.removeNode(state.scene.root.renderNode);
    // The 8.0 control predates Scene.dispose. Release the entire fixture in both revisions.
    state.scene.dispose?.();
    state = undefined;
    check(!materialManager.placements?.size, 'Retained material bindings');
    runInAction(() => materialManager.materialItems.clear());
    verifyAuthoring();
  },
};

window.setupProfile = {
  prepare(name, count) { state = inputs(name, count); },
  async measure(phase) {
    const before = performance.now();
    const extra = await phases[phase]();
    return { ms: performance.now() - before, ...extra };
  },
};
