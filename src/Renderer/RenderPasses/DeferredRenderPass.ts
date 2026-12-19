import RenderPass from './RenderPass';
import Mesh from '../Drawables/Mesh';
import type DrawableInterface from '../Drawables/DrawableInterface';
import type { DrawableComponentInterface, MaterialInterface } from '../Types';

export type ShadowInstanceRange = { firstInstance: number; count: number };

class DeferredRenderPass extends RenderPass {
  private shadowCasters = new Map<Mesh, ShadowInstanceRange[]>();

  override discardPending() {
    super.discardPending();
    this.shadowCasters.clear();
  }

  override addDrawable(
    component: DrawableComponentInterface, drawable: DrawableInterface, material: MaterialInterface,
  ) {
    super.addDrawable(component, drawable, material);
    const { instanceIndex, castShadows } = component;
    if (!castShadows || !(drawable instanceof Mesh) || instanceIndex >= drawable.numInstances) {
      return;
    }
    const ranges = this.shadowCasters.get(drawable);
    const last = ranges?.at(-1);
    if (last && last.firstInstance + last.count === instanceIndex) {
      last.count++;
    } else {
      const range = { firstInstance: instanceIndex, count: 1 };
      if (ranges) {
        ranges.push(range);
      } else {
        this.shadowCasters.set(drawable, [range]);
      }
    }
  }

  // Inspect unique pipelines before submission clears the batch list. Uniform
  // edits never change which layouts a shader can write.
  get needsCoatDecoder() {
    for (const entry of this.pipelines) {
      if (entry.pipeline.settings.coat) return true;
    }
    return false;
  }

  getShadowCasters(): ReadonlyMap<Mesh, readonly ShadowInstanceRange[]> {
    return this.shadowCasters;
  }

  getDescriptor(
    albedoView: GPUTextureView,
    positionView: GPUTextureView,
    normalView: GPUTextureView,
    depthView: GPUTextureView,
  ): GPURenderPassDescriptor {
    const colorAttachments: GPURenderPassColorAttachment[] = [
      {
        view: albedoView,
        clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        loadOp: 'clear' as GPULoadOp,
        storeOp: 'store' as GPUStoreOp,
      },
      {
        view: positionView,
        clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        loadOp: 'clear' as GPULoadOp,
        storeOp: 'store' as GPUStoreOp,
      },
      {
        view: normalView,
        clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        loadOp: 'clear' as GPULoadOp,
        storeOp: 'store' as GPUStoreOp,
      },
    ]

    const descriptor: GPURenderPassDescriptor = {
      label: 'deferred render pass',
      colorAttachments,
      depthStencilAttachment: {
        view: depthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear' as GPULoadOp,
        depthStoreOp: 'store' as GPUStoreOp,
      },
    };

    return descriptor;
  }

  render(
    albedoView: GPUTextureView,
    positionView: GPUTextureView,
    normalView: GPUTextureView,
    depthView: GPUTextureView | null,
    commandEncoder: GPUCommandEncoder,
    frameBindGroup: GPUBindGroup,
    timestampWrites?: GPURenderPassTimestampWrites,
  ) {
    const descriptor = this.getDescriptor(albedoView, positionView, normalView, depthView!);
    descriptor.timestampWrites = timestampWrites;
    const passEncoder = commandEncoder.beginRenderPass(descriptor);

    passEncoder.setBindGroup(0, frameBindGroup);

    this.runPipelines(passEncoder)
    this.shadowCasters = new Map();

    passEncoder.end();
  }
}

export default DeferredRenderPass;
