/* global window, performance, EventTarget, Event */
import { trackGeometry } from '../rendering/geometry-probe.mjs';
import { seededRandom } from '../../src/Animation/Simulation';
import { gpu } from '../../src/Renderer/Gpu';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import Light from '../../src/Renderer/Drawables/Light';
import LightProps from '../../src/Renderer/Properties/LightProps';
import ParticleSystem from '../../src/Renderer/ParticleSystem/ParticleSystem';
import ParticleSystemProps from '../../src/Renderer/ParticleSystem/ParticleSystemProps';
import { check } from '../inspector/input.mjs';
import { createViewport } from './room-fixture.mjs';
import { samplePlayback } from './sustained-playback.mjs';
import { counters } from './render-counters.mjs';
import { arena, loads, seed } from './arena-model.mjs';

const constant = n => ({ value: [n, n] });
export async function build(renderer, load, { fixedScenery = false, stationaryLights = false, lighting } = {}) {
  const root = new RenderNode();
  const parts = [];
  const acquire = () => geometryManager.acquireCube(undefined, () => {});
  const first = acquire();
  const prepare = settings => DrawableComponent.prepareBatch(first.batch, { shaderDescriptor: {
    properties: [], graphDescriptor: { vertex: { nodes: [], edges: [] }, fragment: {
      nodes: [{ id: 1, type: 'VertexColor' }, { id: 2, type: 'Display', settings }],
      edges: [[{ id: 1, port: 'out' }, { id: 2, port: 'rgb' }]],
    } },
  } });
  const create = await prepare(lighting?.legacy ? { lit: true } : { model: 'pbr' });
  const floor = lighting?.mixed ? await prepare({ lit: true }) : create;
  function cube(x, y, z, w, h, d, color) {
    const node = new RenderNode();
    node.setScale(w, h, d);
    node.setPosition(x, y, z);
    const part = parts.length ? create() : floor();
    part.geometryLease = parts.length ? acquire() : first;
    part.color.set(color);
    node.addComponent(part);
    root.addNode(node);
    parts.push(part);
    return part;
  }
  cube(0, -0.1, 0, 12, 0.2, 9, [0.2, 0.25, 0.32]);
  for (const z of [-3, -1.5, 1.5, 3]) cube(0, 0.5, z, 1, 1, 0.8, [0.55, 0.55, 0.55]);
  if (fixedScenery) for (const part of parts) part.renderNode.setStatic(true);
  const actors = Array.from({ length: load.actors }, (_, i) =>
    cube(0, 0, 0, 0.55, 1, 0.55, i % 2 ? [1, 0.12, 0.03] : [0.02, 0.48, 1]));
  const shots = Array.from({ length: load.shots }, () => cube(0, 0, 0, 0.16, 0.16, 0.16, [1, 0.85, 0.1]));
  const lights = Array.from({ length: load.lights }, (_, i) => {
    const node = new RenderNode();
    const spot = lighting && i > 0;
    if (spot) node.setFromAngles(-Math.PI / 2, 0, 0);
    node.addComponent(new Light(new LightProps({
      ...(spot && { lightType: 'spot', spotRange: 15, spotInnerAngle: 10, spotOuterAngle: lighting.angle }),
      pointCastShadows: i === 0 && !lighting?.unshadowed, pointShadowDistance: 15,
      color: i ? [0.15, 0.12, 0.1, 1] : [4, 4, 4, 1] }).runtime));
    root.addNode(node);
    return node;
  });
  const emitters = Array.from({ length: load.emitters }, (_, i) => {
    const node = new RenderNode();
    node.setPosition((i % 4 - 1.5) * 1.3, 0.5, 2 - Math.floor(i / 4));
    const props = new ParticleSystemProps({
      duration: 2, loop: true, lifetime: constant(1), maxPoints: 32, startSpeed: constant(0.7),
      startSize: { type: 'Constant', separateAxes: false, values: Array(3).fill(constant(0.07)) },
      shape: { type: 'Box' },
      renderer: { enabled: true, mode: 'Billboard', renderAlignment: 'View' },
      emissions: { rate: 0, bursts: [{ time: 0, cycles: 1, probability: 1, interval: 1, count: constant(32) }] },
    });
    const system = new ParticleSystem(props.emissions.runtime);
    node.addComponent(system);
    root.addNode(node);
    system.resetSimulation(seededRandom(seed + i));
    return system;
  });
  renderer.scene.addNode(root);
  const model = arena(load);
  let tick = 0;
  const bursts = [];
  let batch;
  renderer.playback = {
    active: true, shaderTime: 0,
    frame(timestamp, scene, simulate) {
      model.step();
      model.actors.forEach((a, i) => actors[i].renderNode.setPosition(a.x, 0.5, a.z));
      actors[0].color[0] = tick % 120 < 24 ? 0.8 : 0.02;
      model.shots.forEach((s, i) => {
        shots[i].enabled = s.active;
        if (s.active) shots[i].renderNode.setPosition(s.x, s.y, s.z);
      });
      lights.forEach((node, i) => {
        const angle = (stationaryLights ? 0 : tick) * Math.PI / 60 + i * 2 * Math.PI / lights.length;
        node.setPosition(2 * Math.cos(angle), 5, 2 * Math.sin(angle));
      });
      scene.updateTransforms();
      this.shaderTime = tick / 60;
      simulate(tick * 1000 / 60);
      if (tick % 120 === 35 || tick % 120 === 119) {
        bursts.push([tick, shots.filter(p => p.enabled).length, ...emitters.map(s => s.particles.size)]);
      }
      tick++;
    },
  };
  return {
    model, bursts,
    inspect() {
      batch ??= actors[0].drawable;
      check(actors[1].color[0] === 1 && parts.slice(lighting?.mixed ? 1 : 0).every(p => p.drawable === batch &&
        p.material === actors[0].material), 'Unexpected sibling or batch change');
      return { cubes: parts.length, batches: new Set(parts.map(p => p.drawable)).size,
        live: emitters.map(s => s.particles.size), shots: shots.filter(p => p.enabled).length };
    },
    dispose() {
      renderer.playback = undefined;
      for (const s of emitters) s.detachEmitter();
      renderer.scene.removeNode(root);
      for (const p of parts) p.geometryLease.release();
    },
  };
}

window.fixtureArena = async (name, smoke) => {
  const start = performance.now();
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  renderer.camera.offset = 16;
  renderer.camera.rotateX = -50;
  const load = loads[name];
  const scene = await build(renderer, load);
  const draw = () => renderer.renderFrame(performance.now(), 1 / 60);
  let image, peak;
  for (let i = 0; i < 35; i++) await draw();
  const writes = await counters(device.queue, async () => {
    await draw();
    image = canvas.toDataURL('image/webp', 0.97);
    peak = scene.inspect();
  });
  for (let i = 36; i < 120; i++) await draw();
  const idle = scene.inspect();
  const setupMs = performance.now() - start;
  const trial = await samplePlayback({ renderer, device }, undefined, name, 120, smoke ? 12 : 600);
  const end = scene.inspect();
  const outcome = { actors: scene.model.actors, events: scene.model.events, bursts: scene.bursts };
  scene.dispose();
  await device.queue.onSubmittedWorkDone();
  const cycles = name === 'normal' ? await restart(renderer, device, canvas, draw, smoke ? 2 : 24, image) : [];
  const error = await device.popErrorScope();
  check(!error, error?.message);
  return { adapter: device.adapterInfo.architecture, load, cycles, setupMs, peak, idle, end,
    outcome, trial, writes, image };
};

// Explicit completion points stand in for worker replies and pending asset loads.
export async function restart(renderer, device, canvas, draw, count, reference, observe) {
  const input = new EventTarget();
  const probe = trackGeometry(device);
  const checkpoints = [];
  let accepted = 0, rejected = 0, requests = 0;
  try {
    for (let i = 0; i < count; i++) {
      const peak = observe && probe.resetPeak();
      const scene = await build(renderer, loads.normal);
      let actor = scene.model.actors[0];
      const pending = [];
      function replan() {
        const handle = actor;
        const revision = ++requests;
        pending.push(() => {
          if (!actor || actor !== handle || revision !== requests) rejected++;
          else {
            actor.phase += 1;
            accepted++;
          }
        });
      }
      input.addEventListener('move', replan);
      for (let j = 0; j < 36; j++) await draw();
      check(canvas.toDataURL('image/webp', 0.97) === reference, 'Restart changed output');
      observe?.(scene,probe,peak);
      input.dispatchEvent(new Event('move'));
      input.dispatchEvent(new Event('move'));
      await Promise.all(pending.splice(0).map(reply => Promise.resolve().then(reply)));
      await draw();
      input.dispatchEvent(new Event('move'));
      actor = null;
      input.removeEventListener('move', replan);
      scene.dispose();
      input.dispatchEvent(new Event('move'));
      await Promise.all(pending.splice(0).map(reply => Promise.resolve().then(reply)));
      await device.queue.onSubmittedWorkDone();
      checkpoints.push({ accepted, rejected, requests, pending: pending.length,
        geometry: geometryManager.entries.size, systems: renderer.scene.particleSystems.size,
        buffers: probe.live.size, instances: probe.instances.size, allocated: { ...probe.counts } });
    }
    return checkpoints;
  } finally {
    probe.restore();
  }
}
