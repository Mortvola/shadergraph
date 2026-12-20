/* global GPUTextureUsage, GPUBufferUsage */
import { mat4 } from 'wgpu-matrix';
import { gpu } from '../../src/Renderer/Gpu';
import { bindGroups } from '../../src/Renderer/BindGroups';
import { RenderView, CameraUniforms } from '../../src/Renderer/RenderView';
import LightBuffer from '../../src/Renderer/LightBuffer';
import CombinePass from '../../src/Renderer/RenderPasses/CombinePass';
import DeferredRenderPass from '../../src/Renderer/RenderPasses/DeferredRenderPass';
import DecalPass from '../../src/Renderer/RenderPasses/DecalPass';
import { drawInstances } from '../../src/Renderer/RenderPasses/RenderPass';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import { pbrLighting } from '../../src/Renderer/shaders/functions/pbr';
import { mirrorView } from './planar-view.mjs';

const shader = /* wgsl */`
struct View {
  projection: mat4x4f,
  view: mat4x4f,
  model: mat4x4f,
  crop: vec4f,
}
@group(0) @binding(0) var<uniform> main: View;
@group(0) @binding(1) var radiance: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) front: f32,
}
@vertex fn vs(@location(0) point: vec4f, @location(1) normal: vec4f) -> Vertex {
  return Vertex(main.projection * main.view * main.model * point, normal.z);
}
${pbrLighting.slice(pbrLighting.indexOf('fn displayP3'))}
@fragment fn fs(v: Vertex) -> @location(0) vec4f {
  if (v.front < 0.99) { discard; }
  let uv = (main.crop.xy - v.position.xy) * main.crop.zw;
  let color = textureSampleLevel(radiance, linearSampler, uv, 0).rgb;
  return vec4f(displayP3(color), 1);
}`;

// The main render pass uploads the packed instance buffers before queue.submit.
// Replay the same winding runs without repacking or consuming its pending list.
function replay(source, insert) {
  return pass => {
    for (const { pipeline, materials } of source.pipelines) {
      pass.setPipeline(pipeline.pipeline);
      for (const [material, batches] of materials) {
        material.setBindGroups(pass);
        for (const batch of batches) {
          if (batch === insert || !(batch instanceof Mesh) || !batch.numInstances) continue;
          pass.setBindGroup(1, batch.bindGroup);
          drawInstances(pass, batch, pipeline);
        }
      }
    }
  };
}

export async function createMirror(renderer, insert, width = 192, height = 240) {
  const device = gpu.device;
  const generation = renderer.viewGeneration;
  const scene = renderer.scene;
  const current = () => device === gpu.device && scene === renderer.scene && generation === renderer.viewGeneration;
  const resources = [];
  const texture = (format, label) => {
    const target = device.createTexture({ label: 'Planar ' + label, format, size: [width, height],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | (format === 'depth24plus' ? 0 : GPUTextureUsage.TEXTURE_BINDING)
        | (['radiance', 'position'].includes(label) ? GPUTextureUsage.COPY_SRC : 0) });
    resources.push(target);
    return target;
  };
  const dispose = () => {
    if (renderer.planar === mirror) renderer.planar = undefined;
    resources.forEach(r => r.destroy());
    resources.length = 0;
  };
  let mirror;
  try {
    const albedo = texture('rgba16float', 'albedo').createView();
    const normal = texture('rgba16float', 'normal').createView();
    const positions = texture('rgba32float', 'position');
    const position = positions.createView();
    const decal = texture('rgba16float', 'decal').createView();
    const depth = texture('depth24plus', 'depth').createView();
    const target = texture('rgba16float', 'radiance');
    const output = target.createView();
    const frame = renderer.createFrameBuffers(bindGroups.getBindGroupLayout0());
    resources.push(...frame.buffer);
    const uniforms = new CameraUniforms();
    const lights = new LightBuffer();
    const camera = new RenderView();
    const geometry = new DeferredRenderPass();
    const decals = new DecalPass(position);
    const shadows = renderer.pointShadows.slice();
    const combine = new CombinePass(albedo, position, normal, decal, renderer.directionalShadows.bindings,
      shadows.map(s => s.view), renderer.spotShadows.bindings, true);
    const global = !!renderer.environment?.binding;
    await combine.prepareCapture(global);
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      label: 'Mirror front face', layout: 'auto',
      vertex: { module, entryPoint: 'vs', buffers: [0, 1].map(shaderLocation => ({
        arrayStride: 16, attributes: [{ shaderLocation, format: 'float32x4', offset: 0 }],
      })) },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'equal' },
    });
    if (!current()) {
      dispose();
      return;
    }
    const data = new Float32Array(52);
    const buffer = device.createBuffer({ size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    resources.push(buffer);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer } }, { binding: 1, resource: output },
      { binding: 2, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
    ] });
    let active, source, reflected, revision = 0;
    let viewRevision = -1, viewportRevision = -1;
    function updateView(view, model) {
      if (source === view && viewRevision === view.revision && viewportRevision === view.viewportRevision
        && model.every((v, i) => v === data[32 + i])) return;
      source = view;
      viewRevision = view.revision;
      viewportRevision = view.viewportRevision;
      data.set(model, 32);
      reflected = mirrorView(view, model);
      if (!reflected) return;
      camera.setPose({ cameraToWorld: reflected.cameraToWorld, poseRevision: ++revision });
      camera.width = width;
      camera.height = height;
      camera.aspect[0] = view.aspect[0];
      camera.lens.mode = view.lens.mode;
      mat4.copy(reflected.projection, camera.lens.matrix);
      camera.lens.revision++;
      mat4.multiply(camera.lens.matrix, camera.worldToCamera, camera.viewProjection);
      uniforms.upload(device.queue, frame.buffer, camera);
      const { l, b, r, t } = reflected.bounds;
      data.set(view.lens.matrix);
      data.set(view.worldToCamera, 16);
      data.set([(r + 1) * view.width / 2, (1 - t) * view.height / 2,
        2 / ((r - l) * view.width), -2 / ((t - b) * view.height)], 48);
      device.queue.writeBuffer(buffer, 0, data);
    }
    mirror = {
      target, positions, camera, dispose, captures: 0, reason: '',
      geometry(view, encoder, directional, timing) {
        active = undefined;
        this.reason = '';
        if (!current() || renderer.viewMode !== 'output') return;
        const batch = insert.cubeDrawable?.drawable;
        if (!insert.renderNode.active || !batch?.numInstances) return;
        if (directional || batch.numInstances !== 1 || !!renderer.environment?.binding !== global ||
          shadows.length !== renderer.pointShadows.length || shadows.some((s, i) => s !== renderer.pointShadows[i])) {
          this.reason = directional ? 'Directional shadow coverage unsupported' : 'Incompatible batch or bindings';
          return;
        }
        updateView(view, insert.renderNode.transform);
        if (!reflected) return;
        device.queue.writeBuffer(frame.buffer[7], 0, renderer.timeBuffer);
        renderer.uploadLights(camera, lights, frame.buffer[5], true);
        geometry.runPipelines = replay(renderer.deferredRenderPass, batch);
        decals.runPipelines = replay(renderer.decalPass, batch);
        geometry.render(albedo, position, normal, depth, encoder, frame.bindGroup,
          timing?.recordPass('Mirror geometry'));
        decals.render(decal, depth, encoder, frame.bindGroup, timing?.recordPass('Mirror decals'));
        active = batch;
      },
      composite(encoder, timing) {
        if (!active) return;
        const batch = active;
        active = undefined;
        // Main-view shadows are ready now. Never render another shadow pass.
        combine.render(output, encoder, frame.bindGroup, false, false, timing?.recordPass('Mirror lighting'),
          true, renderer.environment?.binding);
        const pass = encoder.beginRenderPass({ label: 'Planar composite',
          timestampWrites: timing?.recordPass('Mirror composite'),
          colorAttachments: [{ view: renderer.screenTextureView, loadOp: 'load', storeOp: 'store' }],
          depthStencilAttachment: { view: renderer.depthTextureView, depthReadOnly: true },
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, batch.vertexBuffer);
        pass.setVertexBuffer(1, batch.normalBuffer);
        pass.setIndexBuffer(batch.indexBuffer, batch.indexFormat);
        pass.drawIndexed(batch.mesh.indexCount);
        pass.end();
        this.captures++;
      },
    };
    renderer.planar = mirror;
    return mirror;
  } catch (error) {
    dispose();
    throw error;
  }
}
