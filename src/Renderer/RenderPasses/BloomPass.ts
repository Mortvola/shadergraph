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

type Composites = { bloom?: GPURenderPipeline; plain?: GPURenderPipeline };

class BloomPass {
  private readonly legacy: Composites = {};
  private readonly linear: Composites = {};
  private readonly shaderModule: GPUShaderModule;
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
    this.shaderModule = gpu.device.createShaderModule({
      label,
      code: bloomShader,
    })

    this.legacy.bloom = this.createPipeline(true, false);
  }

  private createPipeline(applyBloom: boolean, linearHDR: boolean) {
    const pipelineDescriptor: GPURenderPipelineDescriptor = {
      label,
      vertex: {
        module: this.shaderModule,
        entryPoint: 'vs',
      },
      fragment: {
        module: this.shaderModule,
        entryPoint: 'fs',
        constants: { applyBloom: Number(applyBloom), linearHDR: Number(linearHDR) },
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
        bindGroupLayouts: [
          this.bindGroupLayout,
          this.bindGroupLayout,
        ],
      }),
    };

    return gpu.device.createRenderPipeline(pipelineDescriptor);
  }

  render(
    view: GPUTextureView,
    commandEncoder: GPUCommandEncoder,
    hasBloomContributors: boolean,
    blurTiming?: GpuPassTimestampRange,
    timestampWrites?: GPURenderPassTimestampWrites,
    linearHDR = false,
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

    const variants = linearHDR ? this.linear : this.legacy;
    const key = hasBloomContributors ? 'bloom' : 'plain';
    passEncoder.setPipeline(variants[key] ??= this.createPipeline(hasBloomContributors, linearHDR));
    passEncoder.setBindGroup(0, this.screenBindGroup);
    passEncoder.setBindGroup(1, this.bloomBindGroup);
    passEncoder.draw(3, 1);

    passEncoder.end();
  }
}

export default BloomPass;
