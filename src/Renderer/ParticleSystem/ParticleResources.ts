import type { RenderNodeInterface } from '../Types';
import type DrawableInterface from '../Drawables/DrawableInterface';
import Billboard from '../Drawables/Billboard';
import Mesh from '../Drawables/Mesh';
import DrawableComponent from '../Drawables/DrawableComponent';
import { isRenderNode } from '../Drawables/SceneNodes/RenderNode';
import { isDrawableComponent } from '../Drawables/SceneNodes/utils';
import { modelManager } from '../Models/ModelManager';
import type ParticleRuntime from './ParticleRuntime';
import type { ParticleAssets } from './ParticleRuntime';

function firstDrawable(node: RenderNodeInterface): DrawableInterface | undefined {
  if (!isRenderNode(node)) return;
  for (const component of node.components) {
    if (isDrawableComponent(component)) return component.drawable;
  }
  for (const child of node.nodes) {
    const drawable = firstDrawable(child);
    if (drawable) return drawable;
  }
}

async function loadMesh(id: number) {
  const model = await modelManager.getModel(id);
  const drawable = model && firstDrawable(model);
  if (!drawable) throw new Error(`Model #${id} has no usable mesh.`);
  return drawable instanceof Mesh ? drawable.separateBatch() : drawable;
}

function ownsBatch(drawable?: DrawableInterface): drawable is Mesh | Billboard {
  return drawable instanceof Mesh || drawable instanceof Billboard;
}

export type ParticleBatch = {
  assets: ParticleAssets;
  drawable: DrawableInterface;
  create: () => DrawableComponent;
};

// Resource completion only publishes a batch. Scene nodes are updated together
// on the next presentation pass, never from an asynchronous callback.
export default class ParticleResources {
  active?: ParticleBatch;
  private requested?: ParticleAssets;
  private pending?: Promise<void>;
  private generation = 0;
  private presentedDrawable?: Mesh | Billboard;

  // A replacement may finish loading before the old particle nodes are updated.
  presented(batch: ParticleBatch) {
    if (this.presentedDrawable !== batch.drawable) this.presentedDrawable?.dispose();
    this.presentedDrawable = ownsBatch(batch.drawable) ? batch.drawable : undefined;
  }

  dispose() {
    this.cancel();
    this.presentedDrawable?.dispose();
    if (ownsBatch(this.active?.drawable) && this.active.drawable !== this.presentedDrawable) {
      this.active.drawable.dispose();
    }
    this.presentedDrawable = undefined;
    this.active = undefined;
    this.requested = undefined;
  }

  constructor(private readonly runtime: ParticleRuntime) {}

  cancel() {
    if (!this.pending) return;
    this.generation++;
    this.pending = undefined;
    this.requested = undefined;
  }

  // Wait for initial setup only. Keep presenting the previous batch during swaps.
  prepare() {
    const assets = this.runtime.assets;
    if (assets !== this.requested) {
      this.requested = assets;
      this.pending = this.load(assets, ++this.generation);
    }
    return this.active ? undefined : this.pending;
  }

  private async load(assets: ParticleAssets, generation: number) {
    const current = () => generation === this.generation && this.runtime.assets === assets;
    const selection = assets.geometry;
    let kind: 'mesh' | 'material' = 'mesh';
    let candidate: Mesh | Billboard | undefined;
    try {
      if (selection === undefined) return;
      const drawable = this.active?.assets.geometry === selection
        ? this.active.drawable
        : selection === 'billboard' ? new Billboard() : await loadMesh(selection);
      if (ownsBatch(drawable) && drawable !== this.active?.drawable) candidate = drawable;
      if (!current()) return;
      kind = 'material';
      const create = await DrawableComponent.prepareBatch(drawable, assets.materialId);
      if (current()) {
        const previous = this.active?.drawable;
        this.active = { assets, drawable, create };
        candidate = undefined;
        if (ownsBatch(previous) && previous !== drawable && previous !== this.presentedDrawable) {
          previous.dispose();
        }
      }
    } catch (error) {
      if (current()) {
        const detail = error instanceof Error ? ' ' + error.message : '';
        this.runtime.reportFailure({ kind, message: `Could not load the particle ${kind}.${detail}` });
      }
    } finally {
      candidate?.dispose();
      if (generation === this.generation) this.pending = undefined;
    }
  }
}
