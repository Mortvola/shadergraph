/* global document */
import { seededRandom } from '../../src/Animation/Simulation';
import ParticleSystem from '../../src/Renderer/ParticleSystem/ParticleSystem';
import ParticleSystemProps from '../../src/Renderer/ParticleSystem/ParticleSystemProps';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { install } from './workloads.mjs';

const constant = value => ({ value: [value, value] });
const curve = (a, b) => ({ points: [{ x: 0, y: a }, { x: 1, y: b }] });
const randomCurve = { type: 'RandomCurve', curve: [curve(0, 0.5), curve(1, 0.75)], curveRange: [0.25, 1] };
const vector = { type: 'RandomCurve', separateAxes: true, values: [randomCurve, randomCurve, randomCurve] };
const gradient = value => ({
  colorKeys: [{ position: 0, value }, { position: 1, value: [1, 1, 1] }],
  alphaKeys: [{ position: 0, value: 1 }, { position: 1, value: 0 }],
});
function emitter(count, settings) {
  const props = new ParticleSystemProps({
    duration: 10, loop: false, lifetime: constant(10), maxPoints: count,
    shape: { type: 'Box' }, renderer: { enabled: false },
    emissions: { rate: 0, bursts: [{ time: 0, cycles: 1, probability: 1, interval: 1, count: constant(count) }] },
    ...settings,
  });
  const system = new ParticleSystem(props.emissions.runtime);
  new RenderNode().addComponent(system);
  system.resetSimulation(seededRandom(17));
  return system;
}

function first(system, count) {
  if (system.particles.size !== count) throw new Error('Unexpected live count ' + system.particles.size);
  return system.particles.values().next().value;
}

async function billboards(draw) {
  if (!await gpu.ready()) throw new Error('A WebGPU adapter is required');
  gpu.device.pushErrorScope('validation');
  const renderer = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.setCanvas(canvas);
  const system = emitter(256, {
    renderer: { enabled: true, mode: 'Billboard', renderAlignment: 'View' },
    lifetimeColor: { enabled: true, color: { type: 'RandomGradient',
      gradients: [gradient([1, 0, 0]), gradient([0, 1, 0])] } },
    lifetimeSize: { enabled: true, size: vector },
  });
  renderer.scene.addNode(system.renderNode);
  await system.update(0, 0, renderer.camera);
  await system.present(renderer.camera);
  const particle = first(system, 256);
  const drawable = particle.drawable.drawable;
  let instances = 0;
  const render = drawable.render.bind(drawable);
  drawable.render = pass => {
    instances += drawable.numInstances;
    return render(pass);
  };
  let tick = 0;
  const step = async () => {
    const time = ++tick * 1000 / 60;
    await system.update(time, 1 / 60, renderer.camera);
    await system.present(renderer.camera);
    if (draw) {
      instances = 0;
      renderer.scene.updateTransforms();
      await renderer.drawScene(time);
      await gpu.device.queue.onSubmittedWorkDone();
      if (instances !== 256) throw new Error('Expected 256 billboard instances, got ' + instances);
    }
    return particle.renderNode.transform[0] + particle.drawable.color[0];
  };
  step.dispose = async () => {
    const error = await gpu.device.popErrorScope();
    if (error) throw new Error(error.message);
  };
  return step;
}

install({
  burstBirths() {
    const system = emitter(512, { startSpeed: randomCurve, startSize: vector });
    return async () => {
      system.resetSimulation(seededRandom(17));
      await system.update(0, 0, {});
      const p = first(system, 512);
      return p.position[0] + p.velocity[1] + p.startSize[2];
    };
  },
  async lifetimeMotion() {
    const system = emitter(512, {
      lifetimeRotation: { enabled: true, angularVelocity: vector },
      lifetimeVelocity: { enabled: true, speedModifier: randomCurve },
      gravityModifier: randomCurve,
    });
    await system.update(0, 0, {});
    let tick = 0;
    return async () => {
      await system.update(++tick * 1000 / 60, 1 / 60, {});
      const p = first(system, 512);
      return p.position[1] + p.rotation[2] + p.velocity[1];
    };
  },
  async groundImpacts() {
    const system = emitter(2048, {
      startSpeed: constant(0), gravityModifier: constant(1),
      collision: { enabled: true, bounce: 0, dampen: 0.1 },
    });
    await system.update(0, 0, {});
    let tick = 0;
    return async () => {
      await system.update(++tick * 1000 / 60, 1 / 60, {});
      const p = first(system, 2048);
      if (p.position[1] !== 0.5 || p.velocity[1] !== 0) throw new Error('Unstable ground contact');
      return p.position[1];
    };
  },
  billboardPose: () => billboards(false),
  billboardDraw: () => billboards(true),
});
