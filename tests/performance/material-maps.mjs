/* global GPUTextureUsage, performance */
import { trackBindings } from './coat-cost.mjs';
import { runInAction } from 'mobx';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import ShaderGraph from '../../src/Renderer/ShaderBuilder/ShaderGraph';
import { standardPbrDescriptor } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { check } from '../inspector/input.mjs';

const size = 512;
const ids = { baseColorMap: 51, occlusionMap: 52, roughnessMap: 53, metallicMap: 54, ormMap: 55, normalMap: 56 };
const modes = ['plain', 'separate', 'orm', 'separate-normal', 'orm-normal'];

// Identical linear scalar bytes in the separate red channels and packed RGB.
// All four swatches share the same images. Keep inactive assets resident during switches.
function installMaps(device, textures) {
  for (const [name, id] of Object.entries(ids)) {
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const o = 96 + (x % 160), r = 120 + (y % 136), m = 160 + ((x + y) % 96);
        if (name === 'normalMap') {
          pixels[i] = 128 + Math.round(47 * Math.sin(x * Math.PI / 16));
          pixels[i + 1] = 128 + Math.round(47 * Math.cos(y * Math.PI / 16));
          pixels[i + 2] = Math.round(128 + Math.sqrt(127 ** 2 - (pixels[i] - 128) ** 2 - (pixels[i + 1] - 128) ** 2));
        } else if (name === 'baseColorMap') {
          pixels.fill(200 + ((x ^ y) % 56), i, i + 3);
        } else if (name === 'ormMap') {
          pixels[i] = o;
          pixels[i + 1] = r;
          pixels[i + 2] = m;
        } else {
          pixels[i] = name === 'occlusionMap' ? o : name === 'roughnessMap' ? r : m;
        }
        pixels[i + 3] = 255;
      }
    }
    const texture = device.createTexture({ format: 'rgba8unorm', size: [size, size],
      viewFormats: ['rgba8unorm-srgb'], usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    textures.set(id, texture);
    device.queue.writeTexture({ texture }, pixels, { bytesPerRow: size * 4 }, [size, size]);
    textureManager.textures.set(id, { id, explicitTexture: texture });
  }
}

export async function measureMaps({
  fixture, device, probe, draw, capture, measure, batches, bytes, timing, writes, stats,
}) {
  const watch = trackBindings();
  const nodes = fixture.nodes.slice(0, 4);
  const target = nodes[0];
  const shared = nodes.map(n => n.meshDrawable.material);
  const items = await Promise.all(nodes.map(n => materialManager.getItem(n.meshRuntime.materialId)));
  const { type, vertexProperties, resource } = target.meshDrawable.drawable;
  const textures = new Map();
  const pipelines = new Map();
  const results = {};
  const allocations = { pipelines: 0, uniformBuffers: 0, uniformBytes: 0, bindGroups: 0, textures: 0 };
  const original = {};
  const pipelineTimes = [];
  function trace(method, count) {
    original[method] = device[method];
    device[method] = function(descriptor) {
      count(descriptor);
      return original[method].call(this, descriptor);
    };
  }

  async function select(mode) {
    const normal = mode.endsWith('-normal');
    await Promise.all(items.map(async item => {
      runInAction(() => {
        for (const field of item.properties) {
          if (field.name === 'mapMode') field.value.value = mode.startsWith('orm') ? 'orm' : 'separate';
          if (field.name in ids) {
            field.value.value = mode === 'plain' || (field.name === 'normalMap' && !normal) ? null : ids[field.name];
          }
        }
      });
      await materialManager.get(item.id, type, vertexProperties, true);
      check(!materialManager.getRenderError(item.id), 'Mapped material failed');
    }));
    const pipeline = shared[0].pipeline;
    check(nodes.every((n, i) => n.meshDrawable.material === shared[i] && shared[i].pipeline === pipeline &&
      !shared[i].hasMissingTextures), 'Shared material or pipeline lost ' + mode);
    check(!!pipeline.settings.tangents === normal, 'Incorrect tangent layout ' + mode);
    if (pipelines.has(mode)) check(pipelines.get(mode) === pipeline, 'Recompiled ' + mode);
    pipelines.set(mode, pipeline);
    const before = probe.counts.draws;
    await draw();
    check(batches() === 6 && probe.counts.draws - before === 6, 'Changed lab batches');
  }

  try {
    installMaps(device, textures);
    await device.queue.onSubmittedWorkDone();
    original.createRenderPipelineAsync = device.createRenderPipelineAsync;
    device.createRenderPipelineAsync = async function(descriptor) {
      allocations.pipelines++;
      const start = performance.now();
      const pipeline = await original.createRenderPipelineAsync.call(this, descriptor);
      pipelineTimes.push(performance.now() - start);
      return pipeline;
    };
    trace('createTexture', () => allocations.textures++);
    trace('createBindGroup', d => { if (d.label === 'material') allocations.bindGroups++; });
    trace('createBuffer', d => {
      if (d.label !== 'uniforms') return;
      allocations.uniformBuffers++;
      allocations.uniformBytes += d.size;
    });
    const initialBytes = bytes(probe.live);
    let tangentMs;
    for (const mode of modes) {
      if (mode === 'separate-normal') {
        check(!resource.tangentBuffers, 'Eager tangent allocation');
        const start = performance.now();
        await resource.prepareTangents();
        tangentMs = performance.now() - start;
      }
      pipelineTimes.length = 0;
      const start = performance.now();
      await select(mode);
      const switchMs = performance.now() - start;
      const graph = new ShaderGraph(standardPbrDescriptor(items[0].properties));
      const [code] = graph.generateShaderCode(type, vertexProperties);
      const samples = code.match(/textureSample\(/g)?.length ?? 0;
      const expected = mode === 'plain' ? 0 : (mode.startsWith('orm') ? 2 : 4) + Number(mode.endsWith('-normal'));
      check(samples === expected && shared.every(m => m.textures.length === expected), 'Sample count ' + mode);
      const active = new Set(shared.flatMap(m => m.textureIds));
      check(active.size === samples && !active.has(undefined), 'Unexpected map sharing');
      const activeTextureBytes = [...active].reduce((sum, id) => {
        const texture = textures.get(id);
        return sum + texture.width * texture.height * 4;
      }, 0);
      const stable = { ...allocations };
      const warm = await writes(target);
      const still = await measure();
      const gpuFrame = await timing();
      const left = await capture(mode + '-left');
      fixture.light.transformRuntime.setRotation(-0.42, 1.22, 0);
      const right = await capture(mode + '-right');
      fixture.light.transformRuntime.setRotation(-0.42, -0.65, 0);
      check(left.lit[0] !== right.lit[0] && String(left.unlit) === String(right.unlit), 'Lighting controls');
      check(Object.keys(stable).every(k => allocations[k] === stable[k]), 'Steady allocation ' + mode);
      const runtime = target.meshRuntime.material;
      const field = mode.endsWith('-normal') ? 'normalStrength' : 'roughness';
      const handle = runtime.parameter(field);
      handle.value = 0.75;
      const changed = await writes(target);
      watch(target.meshDrawable.material);
      const privateState = { ...allocations };
      const unchanged = await writes(target);
      check(!warm.editedMaterialWrites && changed.editedMaterialWrites === 1 && !unchanged.editedMaterialWrites,
        'Incorrect dirty tracking ' + mode);
      const edit = await measure(i => { handle.value = i % 2 ? 0.75 : 0.25; });
      check(target.meshDrawable.material.pipeline === pipelines.get(mode), 'Runtime edit changed pipeline');
      check(Object.keys(privateState).every(k => allocations[k] === privateState[k]), 'Edit allocation ' + mode);
      runtime.reset();
      await draw();
      results[mode] = { samples, activeTextureBytes, geometryBytes: bytes(probe.live),
        instanceBytes: bytes(probe.instances),
        switchMs, pipelineMs: [...pipelineTimes], warm, still, gpuFrame, edit: { field, changed, unchanged, ...edit } };
    }
    check(new Set(pipelines.values()).size === modes.length, 'Layout collision');
    const prepared = resource.tangentBuffers;
    const before = { ...allocations };
    const cold = { ...probe.counts };
    const cycles = 5;
    const switches = [];
    for (let i = 0; i < cycles; i++) {
      for (const mode of modes) {
        shared.forEach(watch);
        const start = performance.now();
        await select(mode);
        switches.push(performance.now() - start);
      }
    }
    const repeat = Object.fromEntries(Object.keys(before).map(k => [k, allocations[k] - before[k]]));
    const replacements = switches.length * nodes.length;
    check(repeat.uniformBuffers <= replacements && repeat.bindGroups <= replacements,
      'More than one material binding replacement per switch');
    check(!repeat.pipelines && !repeat.textures && resource.tangentBuffers === prepared &&
      probe.counts.builds === cold.builds && probe.counts.buffers === cold.buffers &&
      probe.counts.instanceBuffers === cold.instanceBuffers && !probe.counts.writes, 'Resource churn on layout reuse');
    return { results, tangentMs, tangentBytes: bytes(probe.live) - initialBytes,
      residentMapBytes: textures.size * size * size * 4, pipelines: pipelines.size, firstPass: before,
      cachedSwitch: stats(switches), repeat };
  } finally {
    Object.assign(device, original);
    for (const [id, texture] of textures) {
      textureManager.textures.delete(id);
      texture.destroy();
    }
  }
}
