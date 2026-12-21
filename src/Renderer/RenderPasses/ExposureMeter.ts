import type Playback from '../../Animation/Playback';
import type { GpuTimingFrame } from '../GpuTiming';
import type { RenderView } from '../RenderView';
import { gpu } from '../Gpu';
import { exposureShader } from '../shaders/exposure';

// The meter and the final composite share this view's eight-byte history.
// No readback. Replacing the pass on resize also discards the old history.
export class ExposureMeter {
  private readonly step = new Float32Array([NaN]);
  private readonly delta = gpu.device.createBuffer({
    label: 'Exposure interval', size: 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  private readonly history = gpu.device.createBuffer({
    label: 'Metered gain and stops', size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.UNIFORM,
  });
  private readonly pipeline = gpu.device.createComputePipeline({
    label: 'Exposure meter', layout: 'auto',
    compute: { module: gpu.device.createShaderModule({ code: exposureShader }), entryPoint: 'meter' },
  });
  private readonly inputs: GPUBindGroup;
  readonly layout = gpu.device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
    ],
  });
  readonly group: GPUBindGroup;
  private view?: RenderView;
  private shot = -1;
  private timeline = -1;
  private time = 0;

  constructor(screen: GPUTextureView) {
    this.inputs = gpu.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: screen },
        { binding: 1, resource: { buffer: this.delta } },
        { binding: 2, resource: { buffer: this.history } },
      ],
    });
    this.group = gpu.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: gpu.device.createSampler() },
        { binding: 1, resource: screen },
        { binding: 2, resource: { buffer: this.history } },
      ],
    });
  }

  encode(encoder: GPUCommandEncoder, view: RenderView, timestamp: number,
    playback?: Playback, timing?: GpuTimingFrame) {
    const time = playback?.shaderTime ?? timestamp / 1000;
    const timeline = playback?.timelineRevision ?? 0;
    const reset = view !== this.view || view.exposureRevision !== this.shot || this.timeline !== timeline
      || time < this.time || !!playback?.solo;
    if (!reset && playback?.active && !playback.playing) return;
    const seconds = reset ? -1 : Math.fround(time - this.time);
    this.view = view;
    this.shot = view.exposureRevision;
    this.timeline = timeline;
    this.time = time;
    if (this.step[0] !== seconds) {
      this.step[0] = seconds;
      gpu.device.queue.writeBuffer(this.delta, 0, this.step);
    }
    const pass = encoder.beginComputePass({
      label: 'Exposure meter', timestampWrites: timing?.recordPass('Exposure meter'),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.inputs);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  destroy() {
    this.delta.destroy();
    this.history.destroy();
  }
}
