import type ParticleSystem from '../../ParticleSystem/ParticleSystem';
import type { RenderNodeInterface, RendererInterface, SceneGraphInterface} from '../../Types';
import { ComponentType } from '../../Types';
import type Component from '../Component';
import type Light from '../Light';
import type RangeCircle from '../RangeCircle';
import RenderNode, { isRenderNode } from './RenderNode';
import Drawable from '../Drawable';
import Mesh, { reflected } from '../Mesh';
import type DrawableComponent from '../DrawableComponent';

class SceneGraph implements SceneGraphInterface {
  rootRenderNode = new RenderNode()

  lights: Set<Light> = new Set();

  rangeCircles: Set<RangeCircle> = new Set();

  particleSystems: Set<ParticleSystem> = new Set();

  constructor() {
    this.rootRenderNode.sceneGraph = this;
  }

  addNode(node: RenderNodeInterface) {
    this.rootRenderNode.addNode(node);
  }

  nodeAdded(node: RenderNodeInterface) {
    const stack = [node];
    for (let i = 0; i < stack.length; i++) {
      const n = stack[i];

      n.sceneGraph = this;

      for (const child of n.nodes) stack.push(child);

      for (const component of n.components) {
        this.componentAdded(component)
      }
    }
  }

  componentAdded(component: Component) {
    if (component.type === ComponentType.Light) {
      this.lights.add(component as Light)
    }
    else if (component.type === ComponentType.RangeCircle) {
      this.rangeCircles.add(component as RangeCircle)
    }
    else if (component.type === ComponentType.ParticleSystem) {
      this.particleSystems.add(component as ParticleSystem)
    }
  }

  componentRemoved(component: Component, keepBatches = false) {
    if (component.type === ComponentType.Light) {
      this.lights.delete(component as Light)
    }
    else if (component.type === ComponentType.RangeCircle) {
      this.rangeCircles.delete(component as RangeCircle)
    }
    else if (component.type === ComponentType.ParticleSystem) {
      const particleSystem = component as ParticleSystem;
      // A cached scene can return. Cancel pending work and remove particle
      // nodes, leaving the loaded batch with its owner until final release.
      if (keepBatches) particleSystem.resetSimulation();
      else particleSystem.detachEmitter();
      this.particleSystems.delete(particleSystem)
    }
  }

  removeNode(node: RenderNodeInterface, keepBatches = false) {
    this.rootRenderNode.removeNode(node, keepBatches);
  }

  nodeRemoved(node: RenderNodeInterface, keepBatches = false) {
    const stack = [node];
    for (let i = 0; i < stack.length; i++) {
      const n = stack[i];

      n.sceneGraph = null;

      if (isRenderNode(n)) {
        for (const child of n.nodes) stack.push(child);

        // Removing an emitter may detach components during this walk.
        for (const component of Array.from(n.components)) {
          this.componentRemoved(component, keepBatches)
        }
      }
    }
  }

  updateTransforms() {
    this.rootRenderNode.updateTransforms();
  }

  private readonly traversal: (RenderNodeInterface | undefined)[] = [];
  private readonly mixedBatches: (Mesh | undefined)[] = [];
  private mixedCount = 0;
  private readonly overflowOwners = new Set<Drawable>();

  finishInstances() {
    for (const owner of this.overflowOwners) owner.finishOverflow();
  }

  clearOverflow() {
    for (const owner of this.overflowOwners) owner.clearOverflow();
  }

  addInstanceInfo(renderer: RendererInterface, exclude?: RenderNodeInterface, outline?: RenderNodeInterface | null,
    capture = false) {
    try {
      return this.collectInstances(renderer, exclude, outline, capture);
    } catch (error) {
      this.traversal.fill(undefined);
      throw error;
    } finally {
      for (let i = 0; i < this.mixedCount; i++) {
        this.mixedBatches[i]!.clearPending();
        this.mixedBatches[i] = undefined;
      }
      this.mixedCount = 0;
    }
  }

  private collectInstances(
    renderer: RendererInterface, exclude?: RenderNodeInterface, outline?: RenderNodeInterface | null, capture = false,
  ) {
    let selected: DrawableComponent | undefined;
    let selectedBatch: Mesh | undefined;
    const stack = this.traversal;
    let count = 1;
    stack[0] = this.rootRenderNode;
    for (let i = 0; i < count; i++) {
      const node = stack[i]!;
      stack[i] = undefined;
      // Children enter the queue only through enabled ancestors.
      if (node === exclude || !node.enabled) {
        continue;
      }

      for (const component of node.components) {
        const c = component as DrawableComponent;

        if (c.type === ComponentType.Drawable && c.enabled !== false) {
          if (capture && c.emitter) continue;
          const material = c.material;
          if (capture && !material.decal && material.pipeline.settings.transparent) continue;
          const pass = material.decal && renderer.decalPass ? renderer.decalPass
            : material.pipeline.settings.transparent && renderer.transparentPass ? renderer.transparentPass
              : material.pipeline.settings.lit && renderer.deferredRenderPass ? renderer.deferredRenderPass
                : renderer.unlitRenderPass;
          if (!pass) continue;

          let batch = c.batchFor(material);
          if (batch instanceof Drawable && batch.full) {
            batch = batch.overflowBatch(this.overflowOwners);
          }
          if (batch instanceof Mesh) {
            if (node === outline && !selected) {
              selected = c;
              selectedBatch = batch;
            }
            if (!batch.numInstances) {
              batch.beginInstances(c, material, node.transform);
            } else if (batch.firstMirrored !== undefined && reflected(node.transform) !== batch.firstMirrored) {
              if (batch.deferInstance(c, pass, material)) this.mixedBatches[this.mixedCount++] = batch;
              continue;
            }
          }
          c.instanceIndex = batch.numInstances;
          batch.addInstanceInfo(node.transform, node.inverseTransform, c.color);
          pass.addDrawable(c, batch, material);
        }
      }

      for (let j = 0; j < node.nodes.length; j++) stack[count++] = node.nodes[j];
    }
    for (let i = 0; i < this.mixedCount; i++) this.mixedBatches[i]!.flushInstances();
    return selected && selectedBatch ? { drawable: selectedBatch, instanceIndex: selected.instanceIndex } : undefined;
  }

  getRangeCircles(): RangeCircle[] {
    return [...this.rangeCircles].filter((circle) => circle.renderNode?.active);
  }

  getLights(): Light[] {
    return [...this.lights].filter((light) => light.enabled && light.renderNode?.active);
  }
}

export default SceneGraph;
