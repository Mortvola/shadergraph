import { bindGroups } from '../BindGroups';
import type { CameraSettings } from '../CameraRuntime';
import type { RenderView } from '../RenderView';
import { WhiteBalance } from '../WhiteBalance';
import { gpu } from '../Gpu';
import { outputFormat } from '../RenderSettings';
import { bloomShader } from '../shaders/bloom';
import BlurPass from './BlurPass';
import type { GpuPassTimestampRange } from '../GpuTiming';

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
type Composites = { module?: GPUShaderModule; bloom?: GPURenderPipeline; plain?: GPURenderPipeline };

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

  destroy() {
    this.balance?.buffer.destroy();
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

  private createPipeline(applyBloom: boolean, mode: CompositeMode, variants: Composites, balance?: BalanceBinding) {
    const module = variants.module ??= gpu.device.createShaderModule({
      label, code: bloomShader(mode, !!balance),
    });
    const layouts = [this.bindGroupLayout, this.bindGroupLayout];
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
    blurTiming?: GpuPassTimestampRange,
    timestampWrites?: GPURenderPassTimestampWrites,
  ) {
    if (hasBloomContributors) {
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
      timestampWrites,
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
    const variants = balance ? balance.composites[camera.toneMapping] : this.composites[mode];
    const key = hasBloomContributors ? 'bloom' : 'plain';
    passEncoder.setPipeline(variants[key] ??= this.createPipeline(hasBloomContributors, mode, variants, balance));
    passEncoder.setBindGroup(0, this.screenBindGroup);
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
