import { gpu } from '../Gpu';
import { createDecalPositionLayout } from '../Pipelines/DecalPipeline';
import RenderPass from './RenderPass';

class DecalPass extends RenderPass {
  decalBindGroup: GPUBindGroup

  constructor(positionView: GPUTextureView) {
    super();

    this.decalBindGroup = gpu.device.createBindGroup({
      label: 'Decal Pass',
      layout: createDecalPositionLayout(),
      entries: [
        {
          binding: 1,
          resource: positionView,
        },
      ],
    });
  }

  render(
    destination: GPUTextureView,
    depthView: GPUTextureView,
    commandEncoder: GPUCommandEncoder,
    frameBindGroup: GPUBindGroup,
    timestampWrites?: GPURenderPassTimestampWrites,
  ) {
    const passEncoder = commandEncoder.beginRenderPass({
      label: 'Decal Pass',
      timestampWrites,
      colorAttachments: [
        {
          view: destination,
          clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 0.0 },
          loadOp: 'clear' as GPULoadOp,
          storeOp: 'store' as GPUStoreOp,
        },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthClearValue: 1.0,
        depthLoadOp: 'load' as GPULoadOp,
        depthStoreOp: 'store' as GPUStoreOp,
      },
    });

    passEncoder.setBindGroup(0, frameBindGroup);

    passEncoder.setBindGroup(3, this.decalBindGroup);

    this.runPipelines(passEncoder)

    passEncoder.end();
  }
}

export default DecalPass;
