import type { SceneEnvironmentBinding } from '../../Environment/SceneEnvironmentRuntime';
import type { ProbeSettings } from '../Properties/ReflectionProbeProps';
import { deferredCombineShader } from '../shaders/deferredCombine';

// Pack only when an edit arrives. Multiple changes before a draw share one upload.
export class ProbeBox {
  private readonly data = new Float32Array(8);
  private dirty = true;
  enabled = false;

  constructor(origin: readonly number[], settings: ProbeSettings) {
    this.data.set(origin);
    this.update(settings);
  }

  update(settings: ProbeSettings) {
    this.enabled = settings.enabled;
    const x = Math.fround(settings.sizeX / 2);
    const y = Math.fround(settings.sizeY / 2);
    const z = Math.fround(settings.sizeZ / 2);
    const fade = Math.fround(Math.min(settings.fadeDistance, x, y, z));
    const gain = Math.fround(settings.intensity);
    const v = this.data;
    if (v[3] === fade && v[4] === x && v[5] === y && v[6] === z && v[7] === gain) return;
    v.set([fade, x, y, z, gain], 3);
    this.dirty = true;
  }

  flush(queue: GPUQueue, buffer: GPUBuffer) {
    if (!this.dirty) return;
    queue.writeBuffer(buffer, 0, this.data);
    this.dirty = false;
  }
}

type Variant = { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline };
type Variants = { local: Variant; combined: Variant; sampler: GPUSampler };
const variants = new WeakMap<GPUDevice, Promise<Variants>>();

// Both pipelines decode plain and coated pixels. Compile during refresh, never
// on the first playback frame, and keep device caches free of scene resources.
export function prepareProbeLighting(device: GPUDevice,
  descriptor: (lighting: { layout: GPUBindGroupLayout; shader: GPUShaderModule }) => GPURenderPipelineDescriptor) {
  const existing = variants.get(device);
  if (existing) return existing;
  async function variant(global: boolean) {
    const visibility = GPUShaderStage.FRAGMENT;
    const texture = { viewDimension: 'cube' } as const;
    const entries: GPUBindGroupLayoutEntry[] = [
      { binding: 1, visibility, sampler: {} },
      { binding: 4, visibility, texture: {} },
      { binding: 5, visibility, texture },
      { binding: 6, visibility, buffer: { minBindingSize: 32 } },
    ];
    if (global) entries.push(
      { binding: 0, visibility, texture },
      { binding: 2, visibility, buffer: { minBindingSize: 16 } },
      { binding: 3, visibility, texture },
    );
    const label = global ? 'Global and local reflections' : 'Local reflections';
    const layout = device.createBindGroupLayout({ label, entries });
    const shader = device.createShaderModule({ label, code: deferredCombineShader(global, false, true) });
    const pipeline = await device.createRenderPipelineAsync(descriptor({ layout, shader }));
    return { layout, pipeline };
  }
  const pending = Promise.all([variant(false), variant(true)]).then(([local, combined]) => ({
    local, combined,
    sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' }),
  }));
  variants.set(device, pending);
  void pending.catch(() => variants.delete(device));
  return pending;
}

export class ProbeLighting {
  private current?: SceneEnvironmentBinding;
  private group?: GPUBindGroup;

  constructor(private readonly variants: Variants, readonly box: ProbeBox,
    private readonly probe: { uniform: GPUBuffer; specular: GPUTextureView; brdf: GPUTextureView }) {}

  bind(device: GPUDevice, global?: SceneEnvironmentBinding) {
    const variant = global ? this.variants.combined : this.variants.local;
    this.box.flush(device.queue, this.probe.uniform);
    if (!this.group || this.current !== global) {
      const entries: GPUBindGroupEntry[] = [
        { binding: 1, resource: this.variants.sampler },
        { binding: 4, resource: this.probe.brdf },
        { binding: 5, resource: this.probe.specular },
        { binding: 6, resource: { buffer: this.probe.uniform } },
      ];
      if (global) entries.push(
        { binding: 0, resource: global.cube.diffuse },
        { binding: 2, resource: { buffer: global.uniform } },
        { binding: 3, resource: global.cube.specular },
      );
      this.group = device.createBindGroup({ label: 'Probe lighting', layout: variant.layout, entries });
      this.current = global;
    }
    return this.group;
  }

  pipeline(global?: SceneEnvironmentBinding) {
    return (global ? this.variants.combined : this.variants.local).pipeline;
  }
}
