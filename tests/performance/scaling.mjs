/* global performance, window */
import { observable, runInAction } from 'mobx';
import Playback from '../../src/Animation/Playback';
import { rootPosition } from '../../src/Animation/Clip';
import { materialKey } from '../../src/Animation/Material';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import SceneGraph from '../../src/Renderer/Drawables/SceneNodes/SceneGraph';
import { store } from '../../src/State/store';
import { cache, check, fixture, verifyAuthoring } from './scene.mjs';

const idle = async () => {};
const player = { clips: [{ alias: 'move', clipId: 1 }], autoplay: 'move', speed: 1 };
const curve = value => [{ time: 0, value, interpolation: 'linear' },
  { time: 4, value: value + 256, interpolation: 'linear' }];
const move = (nodeId, value) => ({ target: { ...rootPosition, nodeId }, channels: { x: curve(value) } });
const clip = (tracks, sequence = []) => ({ duration: 4, loop: true, tracks, sequence });

function add(data, id, type, props) {
  data.objects[id - 1].components.push(type);
  data.components.push({ sceneObjectId: id, type, props });
}

// Install the root through navigation so Scene.dispose owns its subscriptions.
async function tree(data) {
  const scene = cache(data);
  check(await scene.pushTree(1, 1), scene.treeError);
  const graph = new SceneGraph();
  graph.addNode(scene.root.renderNode);
  const nodes = [scene.root];
  for (const node of nodes) nodes.push(...node.children);
  check(nodes.length === data.nodes.length, 'Incomplete hierarchy');
  return { scene, graph, root: scene.root, nodes };
}

function start(scene, count, find) {
  const playback = new Playback(scene.root, { find });
  const before = performance.now();
  playback.play();
  const playMs = performance.now() - before;
  check(playback.targets.size === count && !playback.warning, 'Incomplete bindings');
  return { playback, playMs, dispose() {
    playback.stop();
    check(scene.nodes.every(node => !node.positionPreview), 'Unreleased pose');
    scene.graph.removeNode(scene.root.renderNode);
    scene.scene.dispose();
  } };
}

async function players(count, mode = 'players') {
  const nested = mode === 'nestedBlend' || mode === 'nestedOnly';
  const layered = mode === 'nestedBlend' || mode === 'layerOnly';
  const fade = mode === 'crossfade';
  const overlap = mode === 'overlap';
  const data = fixture(count + 1);
  const machine = { enabled: true, entry: 'base', states: [{ id: 'base', name: 'Base', clipId: 1, x: 0, y: 0 }],
    transitions: [], parameters: [], layers: [{ clipId: 4, weight: 0.25 }] };
  if (fade) {
    machine.layers = [];
    machine.states.push({ id: 'next', name: 'Next', clipId: 4, x: 1, y: 0 });
    machine.transitions.push({ from: 'base', to: 'next', fade: 2 });
  }
  if (overlap) add(data, 1, 'AnimationPlayer', { ...player, clips: [{ alias: 'move', clipId: 5 }] });
  for (let id = 2; id <= count + 1; id++) {
    add(data, id, 'AnimationPlayer', layered || fade ? { ...player, machine } : player);
  }
  const event = { id: 'beat', kind: 'event', name: 'beat', time: 0.25 };
  const child = clipId => clip([], [{ id: 'child', kind: 'clip', clipId, time: 0 }]);
  const base = clip([move(null, 2)], [event]);
  const clips = nested ? [child(2), child(3), base] : [base];
  if (fade) base.duration = 0.5;
  if (layered || fade) clips[3] = clip([move(null, 42)], fade ? [{ ...event, name: 'next' }] : []);
  if (overlap) clips[4] = clip(data.objects.slice(1).map(({ id }) => move(id, 42)));
  const scene = await tree(data);
  const nodes = scene.nodes.slice(1);
  const session = start(scene, count, id => ({ clip: clips[id - 1] }));
  const hits = new Set();
  const arrivals = new Set();
  let invalidEvent = false;
  function receive({ detail }) {
    if (detail.name === 'next') {
      if (!fade || !hits.has(detail.player) || arrivals.has(detail.player) || detail.preview) invalidEvent = true;
      arrivals.add(detail.player);
      return;
    }
    if (detail.name !== 'beat' || detail.preview || hits.has(detail.player)) invalidEvent = true;
    hits.add(detail.player);
  }
  window.addEventListener('animation-event', receive);
  let tick = -1;
  return { playMs: session.playMs, async step() {
    await session.playback.frame(++tick * 1000 / 64, scene.graph, idle);
  }, verify() {
    check(!invalidEvent && hits.size === (tick >= 16 ? count : 0), 'Incorrect event count');
    check(arrivals.size === (fade && tick >= 48 ? count : 0), 'Incorrect transition events');
    check(session.playback.warning === (overlap ? count + ' conflicting channels left unanimated' : ''),
      'Unexpected conflicting channels');
    // At tick 32 the outgoing loop holds its endpoint for the 128-tick fade.
    const weight = Math.min(1, (tick - 32) / 128);
    const value = fade && tick >= 32 ? 34 * (1 - weight) + (tick + 10) * weight : tick + (layered ? 12 : 2);
    for (const node of nodes) {
      check(node.renderNode.translate[0] === (overlap ? node.id : value)
        && node.transformRuntime.position[0] === node.id,
        'Incorrect blended pose');
    }
    return (overlap ? count * (count + 3) / 2 : value * count) + hits.size + arrivals.size;
  }, dispose() {
    window.removeEventListener('animation-event', receive);
    session.dispose();
  } };
}

async function refresh(count, paused = false) {
  const scene = await tree(fixture(count + 1, true));
  const nodes = scene.nodes.slice(1);
  const clips = [0, 1].map(offset => clip(nodes.map(node => move(node.id, node.id + offset))));
  const revision = observable.box(0);
  let reads = 0;
  const session = start(scene, count, () => {
    reads++;
    return { clip: clips[revision.get()] };
  });
  // Measure the synchronous pose refresh separately from the binding-only control.
  if (paused) session.playback.seek(0);
  let before;
  return { playMs: session.playMs, step() {
    before = reads;
    runInAction(() => revision.set(1 - revision.get()));
  }, verify() {
    check(reads > before && session.playback.targets.size === count && !session.playback.warning,
      'Missing binding refresh');
    if (paused) check(nodes.every(node => node.renderNode.translate[0] === node.id + revision.get()),
      'Paused revision did not update synchronously');
    return count + revision.get();
  }, dispose() {
    session.playback.seek(0);
    check(nodes.every(node => node.renderNode.translate[0] === node.id + revision.get()), 'Stale clip');
    session.dispose();
  } };
}

async function pausedChannels(count, mode) {
  const light = mode === 'pausedLight';
  const masked = mode === 'maskedTransform';
  const blended = mode === 'pausedBlend' || mode === 'liveBlend';
  const nested = blended || mode === 'pausedNested';
  const data = fixture(count + 1, true);
  if (light) {
    for (let id = 2; id <= count + 1; id++) add(data, id, 'Light', { color: [1, 0, 0, 1] });
  }
  if (blended) {
    data.components.find(c => c.type === 'AnimationPlayer').props.machine = {
      enabled: true, entry: 'base', states: [{ id: 'base', name: 'Base', clipId: 1, x: 0, y: 0 }],
      transitions: [], parameters: [], layers: [{ clipId: 3, weight: 0.25 }],
    };
  }
  const scene = await tree(data);
  const nodes = scene.nodes.slice(1);
  const main = clip(nodes.map(({ id }) => light ? {
    target: { ...rootPosition, component: 'Light', property: 'color', nodeId: id },
    channels: { x: [{ time: 0, value: 0.5, interpolation: 'linear' }] },
  } : move(id, 4)));
  const clips = nested ? [clip([], [{ id: 'child', kind: 'clip', time: 0, clipId: 2 }]), main] : [main];
  const live = mode === 'liveBlend';
  if (blended) clips.push(clip(nodes.map(({ id }) => {
    const track = move(id, 12);
    if (live) track.channels = { y: curve(12) };
    return track;
  })));
  const session = start(scene, count, id => ({ clip: clips[id - 1] }));
  session.playback.seek(0);
  const first = nodes[0];
  let toggle = 0;
  return { playMs: session.playMs, async step() {
    toggle = 1 - toggle;
    if (light) first.lightRuntime.color = [1, toggle, 0, 1];
    else first.transformRuntime.setPosition(first.id + (masked ? toggle : 0), masked ? 0 : toggle, 0);
    await session.playback.frame(0, scene.graph, idle);
  }, verify() {
    for (const [i, node] of nodes.entries()) {
      const row = light ? node.light.renderColor : node.renderNode.translate;
      const y = !i && !masked ? toggle : 0;
      check(row[0] === (light ? 0.5 : blended && !live ? 6 : 4)
        && row[1] === (live ? y * 0.75 + 3 : y), 'Stale paused channels');
    }
    if (masked) check(first.transformRuntime.position[0] === first.id + toggle, 'Masked write lost');
    return count + toggle;
  }, dispose: session.dispose };
}

async function paused(count, mode = 'pausedTint') {
  const tint = { propertyId: 'tint', name: 'Tint', dataType: 'color', value: [1, 0, 0, 1] };
  runInAction(() => materialManager.materialItems.set(1, {
    shaderId: 7, shaderDescriptor: { properties: [tint] }, properties: [],
  }));
  const data = fixture(count + 1, true);
  for (let id = 2; id <= count + 1; id++) add(data, id, 'ParticleSystem', { renderer: { materialId: 1 } });
  const scene = await tree(data);
  const nodes = scene.nodes.slice(1);
  const property = materialKey('ParticleSystem', 7, tint);
  const animation = clip(nodes.map(({ id }) => ({
    target: { ...rootPosition, component: 'ParticleSystem', nodeId: id, property },
    channels: { w: [{ time: 0, value: 0.5, interpolation: 'linear' }] },
  })));
  const session = start(scene, count, () => ({ clip: animation }));
  session.playback.pause();
  await session.playback.frame(0, scene.graph, idle);
  const handle = nodes[0].particleRuntime.material.parameter('tint');
  let toggle = 0;
  const unexpected = () => { throw new Error('Paused edit replayed simulation'); };
  return { playMs: session.playMs, async step() {
    if (mode !== 'idleTint') {
      toggle = 1 - toggle;
      handle.value = mode === 'maskedTint' ? [1, 0, 0, toggle] : [1, toggle, 0, 1];
    }
    await session.playback.frame(0, scene.graph, unexpected);
  }, verify() {
    const green = mode === 'pausedTint' ? toggle : 0;
    if (mode === 'maskedTint') check(handle.value[3] === toggle, 'Masked alpha write lost');
    for (const [i, node] of nodes.entries()) {
      const color = node.positionPreview.components[property];
      check(color[0] === 1 && color[1] === (i ? 0 : green) && color[2] === 0 && color[3] === 0.5,
        'Paused tint leaked or lost masked channels');
    }
    return count * 0.5 + green;
  }, dispose() {
    session.dispose();
    runInAction(() => materialManager.materialItems.clear());
  } };
}

async function replay(ticks) {
  const data = fixture(2, true);
  const constant = { value: [16, 16] };
  add(data, 2, 'ParticleSystem', { lifetime: constant, renderer: { enabled: false },
    emissions: { rate: 0, bursts: [{ time: 0, cycles: 1, probability: 1, interval: 1, count: constant }] } });
  const scene = await tree(data);
  const animation = clip([move(2, 0)]);
  const session = start(scene, 1, () => ({ clip: animation }));
  const system = scene.nodes[1].particleSystem;
  const { playback } = session;
  playback.seek(ticks / 60);
  let updates;
  const update = async (ms, dt) => {
    updates++;
    await system.update(ms, dt, {});
  };
  return { ...session, async step() {
    updates = 0;
    playback.simulation.invalidate();
    await playback.frame(0, scene.graph, update);
  }, verify() {
    check(updates === ticks + 1 && system.particles.size === 16 && !playback.catchingUp, 'Incomplete replay');
    check(Math.abs(scene.nodes[1].renderNode.translate[0] - ticks * 64 / 60) < 0.001, 'Incorrect replay pose');
    return updates * system.particles.size;
  } };
}

// Two scene definitions wrap the same leaf tree. Each layer overrides its root position.
function nestedFixture(count) {
  const data = fixture(count);
  for (const node of data.nodes) node.sceneId = 3;
  for (const sceneId of [2, 1]) {
    const id = 4096 * sceneId;
    data.objects.push({ id, name: 'Wrapper', components: ['Transform'] });
    data.components.push({ sceneObjectId: id, type: 'Transform', props: {} });
    data.nodes.push({ id, sceneId, sceneObjectId: id, children: [id + 1024] }, {
      id: id + 1024, sceneId, rootSceneId: sceneId + 1, rootNodeId: sceneId === 1 ? 8192 : 1,
      modifications: [{ pathId: sceneId === 1 ? 9216 ^ 1 : 1, addedNodes: [],
        sceneObject: { Transform: { translate: [sceneId * 10, 0, 0] } } }],
    });
  }
  return data;
}

export async function navigation(count, cached, watch) {
  const graph = new SceneGraph();
  store.mainView = {
    addSceneNode: node => graph.addNode(node),
    removeSceneNode: (node, keep) => graph.removeNode(node, keep),
    clock: { restart() {} },
  };
  const scene = cache(nestedFixture(count));
  const other = cached ? cache(nestedFixture(count)) : undefined;
  for (const item of other ? [scene, other] : [scene]) {
    check(await item.pushTree(4096, 1), item.treeError);
    watch?.(item);
  }
  scene.renderScene();
  function verify() {
    const leaf = scene.root.children[0].children[0];
    const { descriptor } = leaf.getParentDescriptor();
    check(scene.rootStack.length === 1 && !scene.selectedNode && descriptor.modifierNodeId === 5120
      && descriptor.pathId === (9216 ^ 1) && leaf.transformRuntime.position[0] === 10, 'Wrong restored placement');
    const nodes = [leaf];
    for (const node of nodes) nodes.push(...node.children);
    check(nodes.length === count, 'Incomplete nested prefab');
    return nodes.length + leaf.transformRuntime.position[0];
  }
  verify();
  return { async step() {
    const root = scene.root;
    if (other) {
      scene.removeScene();
      other.renderScene();
      other.removeScene();
      scene.renderScene();
      check(scene.root === root && scene.renderedScene === root && !other.renderedScene, 'Cache miss');
    } else {
      runInAction(() => { scene.selectedNode = root.children[0]; });
      check(await scene.pushTree(8192, 2), scene.treeError);
      watch?.(scene);
      scene.renderScene();
      check(!scene.selectedNode && scene.root.children[0].transformRuntime.position[0] === 20, 'Wrong inner override');
      check(await scene.pushTree(1, 3), scene.treeError);
      watch?.(scene);
      scene.renderScene();
      check(scene.root.transformRuntime.position[0] === 1, 'Override leaked to definition');
      check(await scene.popTree() && scene.root.sceneId === 2, 'Missing inner tree');
      watch?.(scene);
      scene.renderScene();
      check(await scene.popTree() && scene.root !== root, 'Missing outer tree');
      watch?.(scene);
      scene.renderScene();
    }
  }, verify, dispose() {
    scene.dispose();
    other?.dispose();
    delete store.mainView;
  } };
}

const factories = {
  players: count => players(count),
  nestedBlend: count => players(count, 'nestedBlend'),
  nestedOnly: count => players(count, 'nestedOnly'),
  layerOnly: count => players(count, 'layerOnly'),
  crossfade: count => players(count, 'crossfade'),
  overlap: count => players(count, 'overlap'),
  bindingRefresh: count => refresh(count),
  pausedTint: paused,
  maskedTint: count => paused(count, 'maskedTint'),
  idleTint: count => paused(count, 'idleTint'),
  pausedRefresh: count => refresh(count, true),
  pausedTransform: pausedChannels,
  maskedTransform: pausedChannels,
  pausedLight: pausedChannels,
  pausedNested: pausedChannels,
  pausedBlend: pausedChannels,
  liveBlend: pausedChannels,
  replayTicks: replay,
  prefabBack: count => navigation(count, false),
  cachedSwitch: count => navigation(count, true),
};

let current;
window.scaling = {
  async setup(name, size) {
    const start = performance.now();
    current = await factories[name](size, name);
    return { setupMs: performance.now() - start, playMs: current.playMs };
  },
  async run(count, repetitions) {
    const times = [];
    let checksum = 0;
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      for (let j = 0; j < repetitions; j++) await current.step();
      times.push((performance.now() - start) / repetitions);
      checksum += current.verify();
    }
    verifyAuthoring();
    return { times, checksum };
  },
  async sample(steps) {
    for (let i = 0; i < steps; i++) await current.step();
  },
  verify() {
    current.verify();
    verifyAuthoring();
  },
  clear() {
    current.dispose();
    current = undefined;
    check(!materialManager.placements.size, 'Unreleased material subscription');
    verifyAuthoring();
  },
};
