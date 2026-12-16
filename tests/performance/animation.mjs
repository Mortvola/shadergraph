import { runInAction } from 'mobx';
import Playback from '../../src/Animation/Playback';
import { materialKey, compileUniforms, UniformValues } from '../../src/Animation/Material';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import { check, fixture, tree, verifyAuthoring } from './scene.mjs';
import { install } from './workloads.mjs';

// Binary fractions keep every sample exact, including across the three timed batches.
const curve = offset => [
  { time: 0, value: offset, interpolation: 'linear' },
  { time: 4, value: offset + 256, interpolation: 'linear' },
];
const track = (nodeId, property, channels, component = 'Transform') =>
  ({ target: { nodeId, instancePath: [], component, property }, channels });
const clip = tracks => ({ duration: 4, loop: true, tracks });
const idle = async () => {};

function bind({ root, scene }, clips, count, swapping = false) {
  let lookups = 0;
  const playback = new Playback(root, { find(id) {
    lookups++;
    return { clip: clips[id - 1] };
  } });
  playback.play();
  check(playback.targets.size === count && !playback.warning, 'Incomplete initial bindings');
  const initial = lookups;
  return {
    playback,
    verify() {
      check(swapping || lookups === initial, 'Unexpected clip resolution during steady playback');
      check(!scene.canUndoScene && !scene.canRedoScene, 'Unexpected history');
      verifyAuthoring();
    },
  };
}

async function transforms(mode) {
  const dense = mode === 'denseTracks';
  const blend = mode === 'layerBlend';
  const count = dense ? 1024 : 512;
  const data = fixture(count + 1, true);
  if (blend) {
    data.components.find(component => component.type === 'AnimationPlayer').props.machine = {
      enabled: true, entry: 'base', states: [{ id: 'base', name: 'Base', clipId: 1, x: 0, y: 0 }],
      transitions: [], parameters: [], layers: [{ clipId: 2, weight: 0.25 }],
    };
  }
  const scene = await tree(data);
  const nodes = scene.nodes.slice(1);
  const tracks = [];
  for (const { id } of nodes) {
    tracks.push(track(id, 'translate', dense ? { x: curve(id), y: curve(2), z: curve(3) } : { x: curve(id) }));
    if (dense) {
      tracks.push(track(id, 'rotate', { x: curve(4), y: curve(5), z: curve(6) }));
      tracks.push(track(id, 'scale', { x: curve(7), y: curve(8), z: curve(9) }));
    }
  }
  const clips = [clip(tracks)];
  if (blend) clips.push(clip(nodes.map(({ id }) => track(id, 'translate', { x: curve(id + 40) }))));
  const { playback, verify } = bind(scene, clips, count);
  let tick = -1;
  const step = async () => {
    tick++;
    if (!dense && !blend) {
      for (const node of nodes) node.transformRuntime.setPosition(-tick, tick, node.id);
    }
    await playback.frame(tick * 1000 / 64, scene.graph, idle);
    return nodes.at(-1).renderNode.translate[0];
  };
  step.verify = () => {
    verify();
    check(!playback.warning, playback.warning);
    for (const node of nodes) {
      const { translate, angles, scale } = node.renderNode;
      check(translate[0] === node.id + tick + (blend ? 10 : 0), 'Incorrect sampled position');
      if (dense) {
        check(translate[1] === tick + 2 && translate[2] === tick + 3, 'Missing position channels');
        for (let i = 0; i < 3; i++) {
          check(angles[i] === tick + 4 + i && scale[i] === tick + 7 + i, 'Missing rotation or scale');
        }
      } else if (!blend) {
        check(translate[1] === tick && translate[2] === node.id && node.transformRuntime.position[0] === -tick,
          'Animation overwrote live position');
      }
    }
  };
  step.dispose = () => {
    if (!dense && !blend) {
      playback.control(scene.root.sceneObject.components.AnimationPlayer, 'stop');
      playback.seek(tick / 64);
      check(nodes.every(node => node.renderNode.translate[0] === -tick), 'Release lost masked live writes');
    }
    playback.stop();
    for (const node of nodes) {
      check(!node.positionPreview && node.renderNode.translate[0] === node.id && node.renderNode.translate[1] === 0,
        'Stop failed to restore position');
    }
    verify();
  };
  return step;
}

async function materials(swapping) {
  const count = 128;
  const data = fixture(count + 1, true);
  const slot = 'ParticleSystem';
  for (const object of data.objects.slice(1)) {
    object.components.push(slot);
    data.components.push({ sceneObjectId: object.id, type: slot, props: { renderer: { materialId: 1 } } });
  }
  const tint = { propertyId: 'tint', name: 'Tint', dataType: 'color', value: [0, 0.5, 1, 1] };
  const gain = { propertyId: 'gain', name: 'Gain', dataType: 'float', value: 1 };
  const shader = { properties: [tint, gain] };
  // Populate the production manager's cache without network requests or GPU resources.
  runInAction(() => {
    for (const id of [1, 2, 3]) {
      materialManager.materialItems.set(id, {
        shaderId: id === 3 ? 8 : 7, shaderDescriptor: shader,
        properties: [{ ...tint, value: { dataType: 'color', value: [id, 0.5, 1, 1] } }],
      });
    }
  });
  const scene = await tree(data);
  const nodes = scene.nodes.slice(1);
  const tracks = nodes.flatMap(({ id }) => [
    track(id, materialKey(slot, 7, tint), { w: curve(0) }, slot),
    track(id, materialKey(slot, 7, gain), { x: curve(id) }, slot),
  ]);
  const { playback, verify } = bind(scene, [clip(tracks)], count, swapping);
  const plan = compileUniforms(slot, 7, shader, shader.properties.map(field => ({ name: field.name, value: field })));
  const defaults = [1, 2, 3].map(id => ({
    Tint: materialManager.materialItems.get(id).properties[0].value.value, Gain: gain.value,
  }));
  const uniforms = nodes.map(() => new UniformValues(plan, defaults[0]));
  const outputs = new Array(count);
  const replacements = [2, 3, 1];
  let tick = -1;
  let selection = 1;
  const evaluate = sampleTick => {
    if (swapping) {
      selection = replacements[tick % replacements.length];
      nodes[0].particleRuntime.setMaterial(selection);
    }
    // Seek evaluates the actual playback bindings without advancing particle simulation.
    playback.seek(sampleTick / 64);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const state = uniforms[i];
      state.update(nodes[i].particleRuntime.material, defaults[i === 0 ? selection - 1 : 0]);
      const values = state.active ? state.values : undefined;
      outputs[i] = values;
      if (values) sum += values.Gain + values.Tint[0] + values.Tint[3];
    }
    return sum;
  };
  const step = () => evaluate(++tick);
  if (!swapping) {
    // A single evaluation can be shorter than the browser clock resolution.
    // Time eight distinct samples ending at the original checksum position.
    // Allocation and GC profiling still use individual steps.
    const repetitions = 8;
    step.timed = () => {
      for (let i = 1; i < repetitions; i++) evaluate(tick + i / repetitions);
      return step();
    };
    step.timed.repetitions = repetitions;
  }
  step.verify = () => {
    verify();
    check(selection === 3 ? playback.warning.includes('missing') : !playback.warning, 'Stale material warning');
    for (let i = 0; i < count; i++) {
      const values = outputs[i];
      const id = i === 0 ? selection : 1;
      if (id === 3) {
        check(!values && !nodes[i].particleSystem.preview, 'Incompatible shader retained a pose');
      } else {
        const color = values.Tint;
        check(values.Gain === nodes[i].id + tick && color[0] === id && color[1] === 0.5
          && color[2] === 1 && color[3] === tick, 'Incorrect material channels');
      }
    }
    check(nodes[0].sceneObject.components.ParticleSystem.renderer.materialId.get() === 1, 'Authored material changed');
  };
  step.dispose = () => {
    playback.stop();
    check(nodes[0].particleRuntime.settings.renderer.materialId === 1 && !nodes[0].particleSystem.preview,
      'Stop failed to restore material');
    verify();
    runInAction(() => materialManager.materialItems.clear());
  };
  return step;
}

install({
  denseTracks: () => transforms('denseTracks'),
  partialChannels: () => transforms('partialChannels'),
  layerBlend: () => transforms('layerBlend'),
  shaderParameters: () => materials(false),
  materialSwap: () => materials(true),
});
