import Mesh, { reflected } from '../Drawables/Mesh';
import type DrawableInterface from '../Drawables/DrawableInterface';
import { gpu } from '../Gpu';
import type { DrawableComponentInterface, MaterialInterface, PipelineInterface, RenderPassInterface } from '../Types';

type PipelineEntry = {
  pipeline: PipelineInterface,
  materials: Map<MaterialInterface, DrawableInterface[]>,
}

function drawInstances(pass: GPURenderPassEncoder, drawable: DrawableInterface, pipeline: PipelineInterface) {
  const mirrored = pipeline.mirroredPipeline;
  const { tangents } = pipeline.settings;
  if (!mirrored) return drawable.render(pass, 0, drawable.numInstances, tangents);

  // Managed opaque batches already classified each transform during packing.
  if (drawable instanceof Mesh && drawable.firstMirrored !== undefined) {
    const split = drawable.windingSplit;
    let reversed = drawable.firstMirrored;
    if (reversed) pass.setPipeline(mirrored);
    drawable.render(pass, 0, split || drawable.numInstances, tangents);
    if (split) {
      reversed = !reversed;
      pass.setPipeline(reversed ? mirrored : pipeline.pipeline);
      drawable.render(pass, split, drawable.numInstances - split, tangents);
    }
    if (reversed) pass.setPipeline(pipeline.pipeline);
    return;
  }

  // Ordered and unmanaged instances retain their contiguous winding runs.
  let start = 0;
  let reversed = reflected(drawable.modelMatrices, 0);
  if (reversed) pass.setPipeline(mirrored);
  for (let i = 1; i < drawable.numInstances; i++) {
    const next = reflected(drawable.modelMatrices, i);
    if (next === reversed) continue;
    drawable.render(pass, start, i - start, tangents);
    start = i;
    reversed = next;
    pass.setPipeline(reversed ? mirrored : pipeline.pipeline);
  }
  drawable.render(pass, start, drawable.numInstances - start, tangents);
  if (reversed) pass.setPipeline(pipeline.pipeline);
}

class RenderPass implements RenderPassInterface {
  pipelines: PipelineEntry[] = [];

  addDrawable(component: DrawableComponentInterface, batch: DrawableInterface, material: MaterialInterface) {
    // Register each batch once. Traversal fills the remaining slots before submission.
    if (component.instanceIndex !== 0) return;
    const { pipeline } = material;
    let entry = this.pipelines.find(p => p.pipeline === pipeline);
    if (!entry) {
      entry = { pipeline, materials: new Map() };
      this.pipelines.push(entry);
    }
    const batches = entry.materials.get(material);
    if (batches) batches.push(batch);
    else entry.materials.set(material, [batch]);
  }

  // Debug views can skip a pass. A failed frame can also leave partial batches.
  discardPending() {
    if (!this.pipelines.length) return;
    for (const entry of this.pipelines) {
      for (const batches of entry.materials.values()) {
        for (const batch of batches) batch.numInstances = 0;
      }
    }
    this.pipelines.length = 0;
  }

  runPipelines(passEncoder: GPURenderPassEncoder) {
    let hasBloomContributors = false;
    for (const pipelineEntry of this.pipelines) {
      passEncoder.setPipeline(pipelineEntry.pipeline.pipeline);

      for (const [material, drawables] of pipelineEntry.materials) {
        material.setBindGroups(passEncoder)

        for (const drawable of drawables) {
          if (drawable.numInstances > 0) {
            gpu.device.queue.writeBuffer(
              drawable.modelMatrixBuffer, 0, drawable.modelMatrices, 0, drawable.numInstances * 16,
            );

            gpu.device.queue.writeBuffer(
              drawable.inverseModelMatrixBuffer, 0, drawable.inverseModelMatrices, 0, drawable.numInstances * 16,
            );

            gpu.device.queue.writeBuffer(
              drawable.instanceColorBuffer, 0, drawable.instanceInfo.arrayBuffer, 0, drawable.numInstances * 8 * 4,
            );

            passEncoder.setBindGroup(1, drawable.bindGroup);

            drawInstances(passEncoder, drawable, pipelineEntry.pipeline);
            hasBloomContributors ||= pipelineEntry.pipeline.writesBloom;

            drawable.numInstances = 0;
          }
        }
      }
    }

    this.pipelines.length = 0;
    return hasBloomContributors;
  }
}

export default RenderPass;
