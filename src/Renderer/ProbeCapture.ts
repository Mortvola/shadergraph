import { type ProbeBox, ProbeLighting } from './RenderPasses/ProbeLighting';
import { mat4 } from 'wgpu-matrix';
import { brdfTable } from '../Environment/BrdfTable';
import { encodeSpecular, specularPipeline } from '../Environment/SpecularCube';
import type { SceneEnvironmentBinding } from '../Environment/SceneEnvironmentRuntime';
import { radianceBytes, type EnvironmentBuild } from '../Environment/EnvironmentMemory';
import type SceneGraph from './Drawables/SceneNodes/SceneGraph';
import { gpu } from './Gpu';
import { CameraUniforms, RenderView } from './RenderView';
import { outputFormat, positionFormat } from './RenderSettings';
import type { RenderNodeInterface } from './Types';
import type CombinePass from './RenderPasses/CombinePass';
import DecalPass from './RenderPasses/DecalPass';
import DeferredRenderPass from './RenderPasses/DeferredRenderPass';
import type { ShadowCasters } from './RenderPasses/ShadowCasterCache';

export const probeSize = 256;
export const probeBytes = radianceBytes(probeSize);
const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

interface Inputs {
  scene: SceneGraph;
  floor?: RenderNodeInterface;
  binding?: SceneEnvironmentBinding;
  time: number;
  isCurrent(): boolean;
  frameBytes: number;
  frame(): { bindGroup: GPUBindGroup; buffer: GPUBuffer[] };
  combine(albedo: GPUTextureView, position: GPUTextureView, normal: GPUTextureView, decal: GPUTextureView): CombinePass;
  light(view: RenderView, target: GPUBuffer, encoder: GPUCommandEncoder, casters: ShadowCasters,
    position: GPUTextureView): void;
}

// Pop before yielding. A concurrent viewport submission must never be covered by a probe scope.
async function checked<T>(device: GPUDevice, encode: () => T): Promise<T> {
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  let errors;
  let value;
  try {
    value = encode();
  } finally {
    errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
  }
  const failure = errors.find(error => error);
  if (failure) throw new Error('Reflection probe capture failed. ' + failure.message);
  return value;
}

// Only mip zero is initialized here. The build owner filters before publishing
// and releases the whole scope on cancellation, failed preparation or disposal.
export async function captureFaces(build: EnvironmentBuild, position: readonly number[], inputs: Inputs) {
  const { device, signal } = build;
  const { scene, binding } = inputs;
  const origin = new Float32Array(position);
  if (origin.length !== 3 || !origin.every(Number.isFinite)) throw new RangeError('Invalid reflection probe origin.');
  function current() {
    signal.throwIfAborted();
    if (device !== gpu.d || !inputs.isCurrent()) throw new DOMException('Obsolete probe capture', 'AbortError');
  }
  current();
  await build.waitForCapacity(probeSize ** 2 * 44 + inputs.frameBytes);
  current();
  const { cube, frame, albedo, normal, positionView, decal, depth, combine, decalPass } = await checked(device, () => {
    const target = (format: GPUTextureFormat, bytes: number) =>
      build.allocate(probeSize ** 2 * bytes, 'temporary', () => device.createTexture({
        label: 'Probe ' + format, size: [probeSize, probeSize], format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })).createView();
    const cube = build.allocate(probeBytes, 'resident', () => device.createTexture({
      label: 'Reflection probe', size: [probeSize, probeSize, 6], format: outputFormat,
      mipLevelCount: Math.log2(probeSize) + 1,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }));
    const albedo = target(outputFormat, 8);
    const positionView = target(positionFormat, 16);
    const normal = target(outputFormat, 8);
    const decal = target(outputFormat, 8);
    const depth = target('depth24plus', 4);
    const frame = inputs.frame();
    device.queue.writeBuffer(frame.buffer[7], 0, new Float32Array([inputs.time]));
    return { cube, frame, albedo, normal, positionView, decal, depth, decalPass: new DecalPass(positionView),
      combine: inputs.combine(albedo, positionView, normal, decal) };
  });
  current();
  await combine.prepareCapture(!!binding);
  const camera = new RenderView();
  camera.lens.verticalFov = 90;
  camera.lens.near = 0.05;
  const uniforms = new CameraUniforms();
  const geometry = new DeferredRenderPass();
  const passes = { scene, deferredRenderPass: geometry, decalPass, transparentPass: null, unlitRenderPass: null };
  // Yield to input between faces without accumulating nested timer delays.
  const scheduler = (globalThis as { scheduler?: { yield?(): Promise<void> } }).scheduler;
  for (const [face, axis] of axes.entries()) {
    if (face) await (scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
    current();
    await checked(device, () => {
      const up = axis[1] ? [0, 0, -axis[1]] : [0, 1, 0];
      const orientation = mat4.cameraAim([0, 0, 0], axis, up);
      camera.setPose({ cameraToWorld: mat4.setTranslation(orientation, origin), poseRevision: face + 1 });
      camera.update(probeSize, probeSize);
      uniforms.upload(device.queue, frame.buffer, camera);
      scene.updateTransforms();
      const encoder = device.createCommandEncoder({ label: 'Probe face ' + face });
      try {
        scene.addInstanceInfo(passes, inputs.floor, null, true);
        const casters = geometry.getShadowCasters();
        geometry.render(albedo, positionView, normal, depth, encoder, frame.bindGroup);
        inputs.light(camera, frame.buffer[5], encoder, casters, positionView);
        decalPass.render(decal, depth, encoder, frame.bindGroup);
        const destination = cube.createView({ dimension: '2d', baseArrayLayer: face, arrayLayerCount: 1,
          mipLevelCount: 1 });
        combine.render(destination, encoder, frame.bindGroup, false, false, undefined, true, binding);
        device.queue.submit([encoder.finish()]);
      } finally {
        geometry.discardPending();
        decalPass.discardPending();
        scene.finishInstances();
      }
    });
  }
  current();
  return { cube, combine };
}

// The box is two vec4s (center/fade and half-extents/intensity). The sampling
// owner fills it before first use and can edit it without recapturing.
export const probeResidentBytes = probeBytes + 32;

export async function filterProbe(build: EnvironmentBuild, cube: GPUTexture, origin: readonly number[],
  combine: CombinePass, box: ProbeBox, current: () => boolean) {
  const { device, signal } = build;
  const check = () => {
    signal.throwIfAborted();
    if (!current() || gpu.d !== device) throw new DOMException('Obsolete probe filter', 'AbortError');
  };
  check();
  const [pipeline, brdf, variants] = await Promise.all([
    specularPipeline(device), brdfTable(), combine.prepareProbeLighting(),
  ]);
  check();
  const binding = await checked(device, () => {
    const uniform = build.allocate(32, 'resident', () => device.createBuffer({
      label: 'Reflection probe box', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    // Never bind a writable mip in the sampled view of this same texture.
    const source = cube.createView({ dimension: 'cube', mipLevelCount: 1 });
    const encoder = device.createCommandEncoder({ label: 'Filter reflection probe' });
    encodeSpecular(device, encoder, pipeline, cube, source, sampler);
    const specular = cube.createView({ dimension: 'cube' });
    device.queue.submit([encoder.finish()]);
    const probe = { origin, cube, specular, brdf, uniform };
    return { ...probe, lighting: new ProbeLighting(variants, box, probe) };
  });
  // Only the background job waits. Keep the renderer on global lighting until
  // the entire mip chain has completed and the generation is still current.
  await device.queue.onSubmittedWorkDone();
  check();
  return binding;
}

export type ProbeBinding = Awaited<ReturnType<typeof filterProbe>>;
