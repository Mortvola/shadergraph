/* global GPUBufferUsage, GPUTextureUsage, GPUShaderStage */
import { gpu } from '../../src/Renderer/Gpu';
import { bindGroups } from '../../src/Renderer/BindGroups';
import { brdfTable } from '../../src/Environment/BrdfTable';
import { reflectionShader, sourceShader, traceShader } from './ssr-shaders.mjs';

export const modes = ['hit', 'confidence', 'distance', 'steps'];
const options = [...modes, 'combined', 'off'];
const combinedMode = options.indexOf('combined');
const offMode = options.indexOf('off');

async function fallback(device, env, probe, global) {
  if (probe) {
    const variant = global ? probe.variants.combined : probe.variants.local;
    return { layout: variant.layout, bind: binding => probe.bind(device, binding) };
  }
  if (env) return env;
  const visibility = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 1, visibility, sampler: {} }, { binding: 4, visibility, texture: {} },
  ] });
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const group = device.createBindGroup({ layout, entries: [
    { binding: 1, resource: sampler }, { binding: 4, resource: await brdfTable() },
  ] });
  return { layout, bind: () => group };
}

function activeProbe(renderer) {
  const probe = renderer.probeBinding?.lighting;
  return probe?.box.enabled ? probe : undefined;
}

// Install on the warmed Output combine only. Its G-buffer and shadow bindings
// already belong to this frame. A resize creates a new, unmodified combine.
export async function installTrace(renderer) {
  const device = gpu.device;
  const combine = renderer.combinePass;
  const generation = renderer.viewGeneration;
  const global = !!renderer.environment?.binding;
  const env = global ? combine.environment : undefined;
  const probe = activeProbe(renderer);
  const { width, height } = renderer.context.canvas;
  const current = () => renderer.combinePass === combine && device === gpu.device &&
    generation === renderer.viewGeneration && activeProbe(renderer) === probe &&
    !!renderer.environment?.binding === global;
  const lightingGroup = await fallback(device, env, probe, global);
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
  ] });
  const module = device.createShaderModule({ code: sourceShader(global) });
  const source = combine.descriptor(false, false, true,
    global ? { shader: module, layout: lightingGroup.layout } : undefined);
  source.vertex.module = source.fragment.module = module;
  const shader = device.createShaderModule({ code: traceShader });
  const composite = device.createShaderModule({ code: reflectionShader(global, !!probe) });
  for (const stage of [module, shader, composite]) {
    const { messages } = await stage.getCompilationInfo();
    for (const m of messages) if (m.type === 'error') throw new Error(m.lineNum + ' ' + m.message);
  }
  const trace = combine.descriptor(false, false, true, { shader, layout });
  trace.fragment.constants = { enableCoat: 1 };
  const display = combine.descriptor(false, false, true, { shader: composite, layout: lightingGroup.layout });
  display.layout = device.createPipelineLayout({ bindGroupLayouts: [
    bindGroups.getBindGroupLayout0(), combine.bindGroupLayout, lightingGroup.layout, layout,
  ] });
  const [lighting, diagnostics, combined] = await Promise.all([source, trace, display].map(desc =>
    device.createRenderPipelineAsync(desc)));
  if (!current()) return;
  const texture = device.createTexture({ label: 'SSR linear source', format: 'rgba16float',
    size: [Math.ceil(width / 2), Math.ceil(height / 2)],
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
  const view = texture.createView();
  const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout, entries: [
    { binding: 0, resource: view }, { binding: 1, resource: { buffer } },
  ] });
  const original = combine.render;
  const settings = new Float32Array(4);
  const study = {
    texture, frames: 0,
    select(mode, thickness = 0.03) {
      const index = options.indexOf(mode);
      if (index < 0 || !(thickness > 0 && Number.isFinite(thickness))) throw new Error('Invalid SSR settings');
      if (settings[0] === Math.fround(thickness) && settings[1] === index) return;
      settings.set([thickness, index]);
      device.queue.writeBuffer(buffer, 0, settings);
    },
    dispose() {
      if (combine.render === render) combine.render = original;
      buffer.destroy();
      texture.destroy();
    },
  };
  function render(destination, encoder, frame, ...args) {
    const binding = renderer.environment?.binding;
    if (settings[1] === offMode || renderer.viewMode !== 'output' || !current()) {
      return original.call(combine, destination, encoder, frame, ...args);
    }
    function run(label, target, pipeline, extra, reflection, timestampWrites) {
      const pass = encoder.beginRenderPass({ label, timestampWrites,
        colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, frame);
      pass.setBindGroup(1, combine.deferredCombineBindGroup);
      if (extra) pass.setBindGroup(2, extra);
      if (reflection) pass.setBindGroup(3, reflection);
      pass.draw(3);
      pass.end();
    }
    const combinedView = settings[1] === combinedMode;
    const fallbackGroup = (binding || combinedView) && lightingGroup.bind(binding);
    run('SSR source', view, lighting, global && fallbackGroup, undefined,
      combine.studyTiming?.recordPass('SSR source'));
    if (combinedView) {
      run('SSR lighting', destination, combined, fallbackGroup, group, args[2]);
    } else {
      run('SSR diagnostics', destination, diagnostics, group, undefined, args[2]);
    }
    study.frames++;
  }
  study.select('hit', 0.03);
  combine.render = render;
  return study;
}
