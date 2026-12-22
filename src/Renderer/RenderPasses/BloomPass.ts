import { bindGroups } from '../BindGroups';
import type { CameraSettings } from '../CameraRuntime';
import type { RenderView } from '../RenderView';
import { WhiteBalance } from '../WhiteBalance';
import { gpu } from '../Gpu';
import { outputFormat } from '../RenderSettings';
import { bloomShader } from '../shaders/bloom';
import BlurPass from './BlurPass';
import type { GpuTimingFrame } from '../GpuTiming';
import type Playback from '../../Animation/Playback';
import { ExposureMeter } from './ExposureMeter';

export const createTexture = (context: GPUCanvasContext, format: GPUTextureFormat = outputFormat) => {
  return gpu.device.createTexture({
    format,
    size: { width: context.canvas.width, height: context.canvas.height },
    usage: GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
  });
}

const label = 'post process';

type CompositeMode = 'Legacy' | CameraSettings['toneMapping'];
type Variants = { module?: GPUShaderModule; bloom?: GPURenderPipeline; plain?: GPURenderPipeline };
type Composites = Variants & { automatic?: Variants };

class BalanceBinding {
  readonly transform = new WhiteBalance();
  readonly composites: Record<CameraSettings['toneMapping'], Composites> = { None: {}, 'Reinhard Shoulder': {} };
  readonly buffer = gpu.device.createBuffer({
    label: 'Camera white balance', size: this.transform.matrix.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  readonly layout = gpu.device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} }],
  });
  readonly group = gpu.device.createBindGroup({
    layout: this.layout, entries: [{ binding: 0, resource: { buffer: this.buffer } }],
  });
}

class BloomPass {
  private balance?: BalanceBinding;
  private meter?: ExposureMeter;

  readGain(signal: AbortSignal) {
    if (!this.meter) throw new Error('Automatic exposure is unavailable.');
    return this.meter.readGain(signal);
  }

  destroy() {
    this.balance?.buffer.destroy();
    this.meter?.destroy();
  }

  private readonly composites: Record<CompositeMode, Composites> = {
    Legacy: {}, None: {}, 'Reinhard Shoulder': {},
  };
  private readonly bindGroupLayout: GPUBindGroupLayout;

  screenBindGroup: GPUBindGroup

  bloomBindGroup: GPUBindGroup

  screenTextureView: GPUTextureView

  bloomTextureView: GPUTextureView

  blurPass: BlurPass

  constructor(context: GPUCanvasContext, screenTexture: GPUTextureView, scratchTextureView: GPUTextureView) {
    this.blurPass = new BlurPass(scratchTextureView)

    this.screenTextureView = screenTexture
    this.bloomTextureView = createTexture(context).createView()

    const bindGroupLayout = gpu.device.createBindGroupLayout({
      label,
      entries: [
        { // Sampler
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: {},
        },
        { // Texture 2D
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        },
      ],
    });

    const sampler = gpu.device.createSampler();

    this.screenBindGroup = gpu.device.createBindGroup({
      label,
      layout: bindGroupLayout,
      entries: [
        {
          binding: 0,
          resource: sampler,
        },
        {
          binding: 1, resource: this.screenTextureView,
        },
      ],
    });

    this.bloomBindGroup = gpu.device.createBindGroup({
      label,
      layout: bindGroupLayout,
      entries: [
        {
          binding: 0,
          resource: sampler,
        },
        {
          binding: 1, resource: this.bloomTextureView,
        },
      ],
    });

    this.bindGroupLayout = bindGroupLayout;
    this.composites.Legacy.bloom = this.createPipeline(true, 'Legacy', this.composites.Legacy);
  }

  private createPipeline(applyBloom: boolean, mode: CompositeMode, variants: Variants,
    balance?: BalanceBinding, meter?: ExposureMeter) {
    const module = variants.module ??= gpu.device.createShaderModule({
      label, code: bloomShader(mode, !!balance, !!meter),
    });
    const layouts = [meter?.layout ?? this.bindGroupLayout, this.bindGroupLayout];
    if (mode !== 'Legacy') layouts.push(bindGroups.getBindGroupLayout0());
    if (balance) layouts.push(balance.layout);
    const pipelineDescriptor: GPURenderPipelineDescriptor = {
      label,
      vertex: {
        module,
        entryPoint: 'vs',
      },
      fragment: {
        module,
        entryPoint: 'fs',
        constants: { applyBloom: Number(applyBloom) },
        targets: [
          {
            format: outputFormat,
          },
        ],
      },
      primitive: {
        topology: 'triangle-list',
        cullMode: 'none',
        frontFace: 'ccw',
      },
      layout: gpu.device.createPipelineLayout({
        label,
        bindGroupLayouts: layouts,
      }),
    };

    return gpu.device.createRenderPipeline(pipelineDescriptor);
  }

  render(
    view: GPUTextureView,
    commandEncoder: GPUCommandEncoder,
    hasBloomContributors: boolean,
    camera: RenderView,
    frame: GPUBindGroup,
    timestamp: number,
    playback?: Playback,
    timing?: GpuTimingFrame,
  ) {
    const meter = camera.automaticExposure ? this.meter ??= new ExposureMeter(this.screenTextureView) : undefined;
    meter?.encode(commandEncoder, camera, timestamp, playback, timing);
    if (hasBloomContributors) {
      const blurTiming = timing?.recordPassRange('Bloom blur');
      const iterations = 5;
      for (let iteration = 0; iteration < iterations; iteration++) {
        this.blurPass.render(
          this.bloomTextureView, this.bloomBindGroup, commandEncoder,
          iteration === 0 ? blurTiming?.first : undefined,
          iteration === iterations - 1 ? blurTiming?.last : undefined,
        );
      }
    }

    const passEncoder = commandEncoder.beginRenderPass({
      timestampWrites: timing?.recordPass('Final composite'),
      label: 'bloom render pass',
      colorAttachments: [
        {
          view,
          clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
          loadOp: 'clear' as GPULoadOp,
          storeOp: 'store' as GPUStoreOp,
        },
      ],
    });

    const mode = camera.linearHDR ? camera.toneMapping : 'Legacy';
    const balance = camera.linearHDR && (camera.whiteBalanceK !== 6500 || camera.tint !== 0)
      ? this.balance ??= new BalanceBinding() : undefined;
    const base = balance ? balance.composites[camera.toneMapping] : this.composites[mode];
    const variants = meter ? base.automatic ??= {} : base;
    const key = hasBloomContributors ? 'bloom' : 'plain';
    variants[key] ??= this.createPipeline(hasBloomContributors, mode, variants, balance, meter);
    passEncoder.setPipeline(variants[key]);
    passEncoder.setBindGroup(0, meter?.group ?? this.screenBindGroup);
    passEncoder.setBindGroup(1, this.bloomBindGroup);
    if (camera.linearHDR) passEncoder.setBindGroup(2, frame);
    if (balance) {
      if (balance.transform.update(camera.whiteBalanceK, camera.tint)) {
        gpu.device.queue.writeBuffer(balance.buffer, 0, balance.transform.matrix);
      }
      passEncoder.setBindGroup(3, balance.group);
    }
    passEncoder.draw(3, 1);

    passEncoder.end();
  }
}

export default BloomPass;
