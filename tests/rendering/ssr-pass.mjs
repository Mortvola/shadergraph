/* global GPUBufferUsage, GPUTextureUsage, GPUShaderStage */
import { gpu } from '../../src/Renderer/Gpu';
import { sourceShader, traceShader } from './ssr-shaders.mjs';

export const modes = ['hit', 'confidence', 'distance', 'steps'];

// Install on the warmed Output combine only. Its G-buffer and shadow bindings
// already belong to this frame. A resize creates a new, unmodified combine.
export async function installTrace(renderer) {
  const device = gpu.device;
  const combine = renderer.combinePass;
  const generation = renderer.viewGeneration;
  const global = !!renderer.environment?.binding;
  const env = global ? combine.environment : undefined;
  const { width, height } = renderer.context.canvas;
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
  ] });
  const module = device.createShaderModule({ code: sourceShader(global) });
  const source = combine.descriptor(false, false, true, env);
  source.vertex.module = source.fragment.module = module;
  const shader = device.createShaderModule({ code: traceShader });
  for (const stage of [module, shader]) {
    const { messages } = await stage.getCompilationInfo();
    for (const m of messages) if (m.type === 'error') throw new Error(m.lineNum + ' ' + m.message);
  }
  const trace = combine.descriptor(false, false, true, { shader, layout });
  trace.fragment.constants = { enableCoat: 1 };
  const [lighting, diagnostics] = await Promise.all([source, trace].map(desc =>
    device.createRenderPipelineAsync(desc)));
  if (renderer.combinePass !== combine || gpu.device !== device || generation !== renderer.viewGeneration) return;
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
    select(mode, thickness) {
      const index = modes.indexOf(mode);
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
    if (renderer.viewMode !== 'output' || generation !== renderer.viewGeneration ||
      !!binding !== global || device !== gpu.device) {
      return original.call(combine, destination, encoder, frame, ...args);
    }
    function run(label, target, pipeline, extra) {
      const pass = encoder.beginRenderPass({ label,
        colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, frame);
      pass.setBindGroup(1, combine.deferredCombineBindGroup);
      if (extra) pass.setBindGroup(2, extra);
      pass.draw(3);
      pass.end();
    }
    run('SSR source', view, lighting, binding && env.bind(binding));
    // Debug output replaces the display combine. No read/write alias or history.
    run('SSR diagnostics', destination, diagnostics, group);
    study.frames++;
  }
  study.select('hit', 0.03);
  combine.render = render;
  return study;
}
