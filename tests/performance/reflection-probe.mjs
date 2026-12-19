/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode, window, document, performance, setTimeout */
import { mat4, vec3 } from 'wgpu-matrix';
import { gpu } from '../../src/Renderer/Gpu';
import { RenderView } from '../../src/Renderer/RenderView';
import { encodeSpecular, specularPipeline } from '../../src/Environment/SpecularCube';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { radianceBytes, environmentLimits } from '../../src/Environment/EnvironmentMemory';
import { check } from '../inspector/input.mjs';
import { room, createViewport, waitForMeshes } from './room-fixture.mjs';
import { gpuTimes, stats } from './frame-times.mjs';

const size = 256;
const origin = [0, 1.25, 0];
const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// Keep the ordinary right-handed camera and culling. Mirror source pixel addresses
// in the fullscreen pass to match the cube face convention without a copy.
function captureShader(code) {
  return code.replace('fn fs(vertexOut: VertexOut)', 'fn fs(input: VertexOut)')
    .replace('var albedo = textureSample', `
      var vertexOut = input;
      vertexOut.position.x = f32(textureDimensions(positionTexture).x) - input.position.x;
      vertexOut.texcoord.x = 1.0 - input.texcoord.x;
      var albedo = textureSample`)
    .replace('return displayP3(direct', 'return (direct')
    .replace('return vec4f(albedo, 1.0);', 'return vec4f(clamp(albedo, vec3f(0), vec3f(65504)), 1);');
}

// Fixed positive global gain in the study. Apply it only to the global terms.
// Projection is in world space, independent of panorama yaw.
function localShader(code) {
  return code.replace('fn indirectLighting(surface:', `
    struct Box { center: vec3f, fade: f32, extent: vec3f, gain: f32 }
    @group(2) @binding(5) var localCube: texture_cube<f32>;
    @group(2) @binding(6) var<uniform> box: Box;
    fn localLight(global: vec3f, hit: vec3f, weight: f32, rough: f32) -> vec3f {
      if (weight <= 0.0) { return global; }
      let level = f32(textureNumLevels(localCube) - 1u) * rough;
      return mix(global, textureSampleLevel(localCube, environmentSampler, hit, level).rgb * box.gain, weight);
    }
    fn indirectLighting(position: vec3f, surface:`)
    .replace('indirectLighting(surface, normal', 'indirectLighting(position, surface, normal')
    .replace('let reflected = textureSampleLevel', `
      let p = (inverseViewMatrix * vec4f(position, 1)).xyz - box.center;
      let d = (inverseViewMatrix * vec4f(reflect(-viewDir, normal), 0)).xyz;
      let margin = box.extent - abs(p);
      let weight = saturate(min(margin.x, min(margin.y, margin.z)) / box.fade);
      let distances = (box.extent - sign(d) * p) / max(abs(d), vec3f(1e-8));
      let hit = p + d * min(distances.x, min(distances.y, distances.z));
      let reflected = textureSampleLevel`)
    .replace('diffuse + reflected * specular',
      'diffuse * intensity + localLight(reflected * intensity, hit, weight, roughness.x) * specular')
    .replace('coatLight * coat,', 'localLight(coatLight * intensity, hit, weight, roughness.y) * coat,')
    .replace('return indirect * intensity;', 'return indirect;');
}

async function readFaces(device, cube, mipLevel) {
  const width = size >> mipLevel;
  const bytesPerRow = Math.ceil(width * 8 / 256) * 256;
  const buffer = device.createBuffer({ size: bytesPerRow * width * 6,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: cube, mipLevel }, { buffer, bytesPerRow, rowsPerImage: width },
      [width, width, 6]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const data = new Float16Array(buffer.getMappedRange());
    return axes.map((_, face) => {
      let sum = 0, peak = 0;
      for (let y = 0; y < width; y++) {
        const row = (face * width + y) * bytesPerRow / 2;
        for (let x = 0; x < width; x++) {
          const i = row + x * 4;
          const value = Math.max(data[i], data[i + 1], data[i + 2]);
          sum += value;
          peak = Math.max(value, peak);
        }
      }
      check(Number.isFinite(sum) && sum > 0, 'Empty or invalid face ' + face);
      return { meanMaxChannel: +(sum / width ** 2).toFixed(5), peak };
    });
  } finally {
    buffer.destroy();
  }
}

window.probeStudy = async (project, scene) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const { device } = gpu;
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const start = performance.now();
  const fixture = await room(renderer, project, scene);
  const cube = device.createTexture({ size: [size, size, 6], format: 'rgba16float', mipLevelCount: 9,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC });
  const box = device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM });
  device.pushErrorScope('validation');
  try {
    await waitForMeshes(fixture.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing global environment');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const resident = environmentCubes.usage.residentBytes + radianceBytes(size) + box.size;
    check(resident <= environmentLimits.steadyBytes, 'Probe exceeds steady limit');
    const result = { adapter: device.adapterInfo.architecture, size, origin, resident,
      sampledTextureLimit: device.limits.maxSampledTexturesPerShaderStage };
    renderer.scene.updateTransforms();
    canvas.width = canvas.height = size;
    renderer.setViewportPixelSize(size, size);
    window.probeShader = captureShader;
    const camera = new RenderView();
    camera.lens.verticalFov = 90;
    camera.lens.near = 0.05;
    const faces = axes.map((axis, baseArrayLayer) => ({
      cameraToWorld: mat4.cameraAim(origin, vec3.add(origin, axis), axis[1] ? [0, 0, axis[1]] : [0, 1, 0]),
      poseRevision: 1,
      view: cube.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1, mipLevelCount: 1 }),
    }));
    const filter = await specularPipeline(device);
    const source = cube.createView({ dimension: 'cube', mipLevelCount: 1 });
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const samples = [];
    for (let i = 0; i < 7; i++) {
      const begin = performance.now();
      for (const face of faces) {
        camera.setPose(face);
        window.probeFace = face.view;
        await renderer.drawScene(0, camera);
      }
      const submitted = performance.now();
      await device.queue.onSubmittedWorkDone();
      const captured = performance.now();
      const encoder = device.createCommandEncoder();
      encodeSpecular(device, encoder, filter, cube, source, sampler);
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      samples.push([submitted - begin, captured - begin, performance.now() - captured]);
    }
    result.firstMs = samples.shift();
    result.warm = ['submit', 'capture', 'filter'].reduce((out, key, i) => {
      out[key] = stats(samples.map(s => s[i]));
      return out;
    }, {});
    window.probeFace = undefined;
    result.faces = await readFaces(device, cube, 0);
    check(result.faces.some(face => face.peak > 1), 'Lost HDR highlights');
    result.roughest = await readFaces(device, cube, 8);
    canvas.width = 1400;
    canvas.height = 1050;
    renderer.setViewportPixelSize(canvas.width, canvas.height, 4 / 3);
    fixture.select('Reference Photo');
    const full = cube.createView({ dimension: 'cube' });
    window.probeBox = box;
    device.queue.writeBuffer(box, 0, new Float32Array([...origin, 0.3, 2.6, 1.5, 3.2, 1]));
    const draw = async () => {
      await renderer.drawScene(0);
      await device.queue.onSubmittedWorkDone();
    };
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d', { willReadFrequently: true });
    const pixels = async () => {
      await renderer.drawScene(0);
      context.drawImage(canvas, 0, 0);
      return context.getImageData(0, 0, copy.width, copy.height).data;
    };
    let baseline;
    result.trials = [];
    for (const local of [false, true, true, false]) {
      window.localCube = local ? full : undefined;
      window.probeShader = local ? localShader : code => code;
      if (renderer.combinePass) renderer.combinePass.environment = undefined;
      const begin = performance.now();
      await draw();
      const firstMs = performance.now() - begin;
      const timing = await gpuTimes(renderer, draw, 21, true);
      check(timing, 'GPU timestamps required');
      const data = await pixels();
      baseline ??= data;
      let changed = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== baseline[i] || data[i + 1] !== baseline[i + 1] || data[i + 2] !== baseline[i + 2]) changed++;
      }
      check(local ? changed > 0 : changed === 0, 'Probe or global fallback failed');
      result.trials.push({ local, firstMs, changed, timing });
    }
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return result;
  } finally {
    fixture.dispose();
    renderer.clearCanvas(canvas);
    canvas.remove();
    box.destroy();
    cube.destroy();
  }
};
