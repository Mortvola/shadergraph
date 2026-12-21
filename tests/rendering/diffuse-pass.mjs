/* global GPUBufferUsage, GPUTextureUsage, GPUMapMode */
import { mat4 } from 'wgpu-matrix';
import { gpu } from '../../src/Renderer/Gpu';
import { bindGroups } from '../../src/Renderer/BindGroups';
import CombinePass from '../../src/Renderer/RenderPasses/CombinePass';
import { getDisabledShadowBindings } from '../../src/Renderer/RenderPasses/DirectionalShadowPass';
import { getDisabledSpotShadowBindings } from '../../src/Renderer/RenderPasses/SpotShadowPass';
import { maxDirectionalLights, maxPointLights } from '../../src/Renderer/shaders/lights';
import { shadowCascadeCount } from '../../src/Renderer/DirectionalShadowCascades';
import { check } from '../inspector/input.mjs';
import { payload } from './diffuse-lighting.mjs';

// One controlled G-buffer pixel through the production combine pass. Create
// fresh pass resources on each device, including its disabled shadow bindings.
export async function withDiffusePass(verify, shadows = false, [width, height] = [1, 1], capture = false) {
  const device = gpu.device;
  const resources = [];
  const keep = resource => { resources.push(resource); return resource; };
  const buffer = (size, usage = GPUBufferUsage.UNIFORM) => keep(device.createBuffer({
    size, usage: usage | GPUBufferUsage.COPY_DST,
  }));
  const texture = (format = 'rgba16float', layers = 1) => keep(device.createTexture({
    size: [width, height, layers], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_SRC,
  }));
  const write = (target, values) => device.queue.writeBuffer(target, 0, new Float32Array(values));
  device.pushErrorScope('validation');
  try {
    const views = ['rgba16float', 'rgba32float', 'rgba16float', 'rgba16float'].map(f => texture(f).createView());
    const output = texture();
    const read = buffer(8, GPUBufferUsage.MAP_READ);
    const uniforms = Array.from({ length: 8 }, (_, i) =>
      i === 5 || i === 6 ? buffer(8192, GPUBufferUsage.STORAGE) : buffer(64));
    const frame = device.createBindGroup({
      layout: bindGroups.getBindGroupLayout0(),
      entries: uniforms.map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    const disabled = getDisabledShadowBindings();
    const depth = shadows && texture('depth32float', shadowCascadeCount);
    const directional = depth ? { ...disabled, buffer: buffer(288),
      view: depth.createView({ dimension: '2d-array' }) } : disabled;
    const spot = shadows ? { view: texture('depth32float').createView(), matrixBuffer: buffer(64) }
      : getDisabledSpotShadowBindings();
    if (depth) {
      // First cascade maps the receiver to the center of the map at depth 0.5.
      const data = new Float32Array(72);
      data[14] = 0.5;
      data[15] = 1;
      data[64] = 10;
      data[68] = 9;
      write(directional.buffer, data);
      write(spot.matrixBuffer, data.slice(0, 16));
    }
    const pass = new CombinePass(...views, directional, [], spot, capture);
    if (capture) await pass.prepareCapture(false);
    async function pixel(binding, { metal = 0, ao = 1, coverage = 0, roughness, coatRoughness,
      empty = false, probe, pose, x = 0, ortho = false, rotation = 0, timer, linearHDR = false,
      base = [1, 1, 1], decal = [0, 0, 0, 0], spotOccluded,
      translation = [0, 0, 0], lights = 0, occluded = false, debug = false, checker = false, legacy = false } = {}) {
      write(uniforms[3], [...translation, Number(linearHDR)]);
      write(uniforms[0], ortho ? mat4.ortho(-1, 1, -1, 1, 0.1, 100) : mat4.perspective(1, 1, 0.1, 100));
      write(uniforms[2], pose ?? mat4.setTranslation(mat4.rotationY(rotation), translation));
      const data = new Float32Array([0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1]);
      new Int32Array(data.buffer).set([lights, lights ? 0 : -1]);
      write(uniforms[5], data);
      // Each count header occupies a vec4 before its aligned light array.
      const spotOffset = 4 + 8 * maxDirectionalLights + 4 + 16 * maxPointLights;
      const spotData = new Float32Array(20);
      if (spotOccluded !== undefined) {
        new Int32Array(spotData.buffer).set([1, 0]);
        spotData.set([0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 1, 10, 0.9, 0.8], 4);
      }
      device.queue.writeBuffer(uniforms[5], spotOffset * 4, spotData);
      const encoder = device.createCommandEncoder();
      if (depth) {
        if (spotOccluded !== undefined) {
          encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: {
            view: spot.view, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: spotOccluded ? 0 : 1,
          } }).end();
        }
        encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: {
          view: depth.createView({ dimension: '2d', arrayLayerCount: 1 }),
          depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: occluded ? 0 : 1,
        } }).end();
      }
      const [z, w, alpha] = payload(metal, ao, coverage, roughness, coatRoughness);
      const clear = [0, 0, 0, 1];
      const colors = empty ? [clear, clear, clear, decal]
        : [[...base, alpha], [x, 0, -4, 1], legacy ? [0, 0, 1, 0] : [0, 0, z, w], decal];
      for (const [i, view] of views.entries()) {
        encoder.beginRenderPass({ colorAttachments: [
          { view, clearValue: colors[i], loadOp: 'clear', storeOp: 'store' },
        ] }).end();
      }
      pass.render(output.createView(), encoder, frame, checker, debug, timer?.writes, !!coverage, binding, probe);
      if (timer) return timer.measure(encoder);
      encoder.copyTextureToBuffer({ texture: output }, { buffer: read }, [1, 1]);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const rgb = [...new Float16Array(read.getMappedRange()).slice(0, 3)];
      read.unmap();
      return rgb;
    }
    await verify(pixel, pass);
  } finally {
    for (const resource of resources) resource.destroy();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
}

export function close(actual, expected, label) {
  check(expected.every((v, i) => Math.abs(actual[i] - v) <= Math.max(0.001, 0.002 * v)),
    label + ' expected ' + expected + ', got ' + actual);
}
