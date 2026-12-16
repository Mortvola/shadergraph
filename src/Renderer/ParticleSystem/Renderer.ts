import PSModule from '../Properties/PSModule';
import { RenderMode, type RendererDescriptor} from './Types';
import type DrawableInterface from '../Drawables/DrawableInterface';
import Mesh from '../Drawables/Mesh';
import Billboard from '../Drawables/Billboard';
import DrawableComponent from '../Drawables/DrawableComponent';
import { removeUndefinedKeys } from '../Properties/Types';
import { PSMaterialItem, PSMeshItem, PSRenderAlignment, PSRenderMode } from '../Properties/Property';
import { observable, runInAction } from 'mobx';
import { modelManager } from '../Models/ModelManager';
import { type DrawableComponentInterface, type RenderNodeInterface } from '../Types';
import { isRenderNode } from '../Drawables/SceneNodes/RenderNode';
import { isDrawableComponent } from '../Drawables/SceneNodes/utils';

// Billboard modes share geometry. A mesh selection is identified by its model ID.
type DrawableSelection = 'billboard' | number | undefined;

type DrawableRequest = {
  selection: DrawableSelection;
  promise: Promise<DrawableInterface | undefined>;
};

class Renderer extends PSModule {
  mode: PSRenderMode;

  materialId: PSMaterialItem;

  meshId: PSMeshItem;

  private drawableRequest?: DrawableRequest;

  @observable.ref
  private accessor meshLoadFailure: { meshId: number; message: string } | undefined;

  private get drawableSelection(): DrawableSelection {
    return this.mode.get() === RenderMode.Mesh ? this.meshId.get() : 'billboard';
  }

  get meshLoadError(): string | undefined {
    const failure = this.meshLoadFailure;
    return failure?.meshId === this.drawableSelection ? failure?.message : undefined;
  }

  renderAlignment: PSRenderAlignment;

  constructor(
    descriptor?: RendererDescriptor,
    defaultDescriptor?: RendererDescriptor,
    onChange?: () => void,
  ) {
    super(descriptor?.enabled, defaultDescriptor?.enabled, onChange);

    this.materialId = new PSMaterialItem(
      descriptor?.materialId, this.notifyChange,
    )

    this.meshId = new PSMeshItem(descriptor?.meshId, this.notifyChange)

    this.mode = new PSRenderMode(
      descriptor?.mode, defaultDescriptor?.mode, this.notifyChange,
    );

    this.renderAlignment = new PSRenderAlignment(
      descriptor?.renderAlignment, defaultDescriptor?.renderAlignment,
      this.notifyChange,
    );
  }

  update(descriptor?: RendererDescriptor, override = false, reset = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.mode.applyModifications(descriptor.mode, override);
    this.renderAlignment.applyModifications(descriptor.renderAlignment, override);
    if (reset || Object.hasOwn(descriptor, 'materialId')) {
      this.materialId.replace(descriptor.materialId, override);
    }
    if (reset || Object.hasOwn(descriptor, 'meshId')) {
      this.meshId.replace(descriptor.meshId, override);
    }
  }

  private notifyChange = () => {
    this.onChange?.();
  };

  toDescriptor(overridesOnly: boolean): RendererDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      mode: this.mode.toDescriptor(overridesOnly),
      materialId: this.materialId?.toDescriptor(overridesOnly),
      meshId: this.meshId?.toDescriptor(overridesOnly),
      renderAlignment: this.renderAlignment.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }

  private getDrawableNode(node: RenderNodeInterface): DrawableComponentInterface | null {
    if (isRenderNode(node)) {
      for (const component of node.components) {
        if (isDrawableComponent(component)) {
          return component
        }
      }

      for (const child of node.nodes) {
        const result = this.getDrawableNode(child);

        if (result !== null) {
          return result;
        }
      }
    }

    return null;
  }

  private async loadMesh(meshId: number): Promise<DrawableInterface> {
    const model = await modelManager.getModel(meshId);
    const drawable = model && this.getDrawableNode(model)?.drawable;
    if (!drawable) {
      throw new Error(`Model #${meshId} has no usable mesh.`);
    }
    return drawable instanceof Mesh ? drawable.separateBatch() : drawable;
  }

  private getDrawableRequest(): DrawableRequest {
    const selection = this.drawableSelection;
    if (this.drawableRequest && this.drawableRequest.selection === selection) {
      return this.drawableRequest;
    }

    runInAction(() => { this.meshLoadFailure = undefined; });
    const request: DrawableRequest = {
      selection,
      promise: typeof selection === 'number'
        ? this.loadMesh(selection).catch((error: unknown) => {
          if (this.drawableRequest === request && this.drawableSelection === selection) {
            const detail = error instanceof Error ? ` ${error.message}` : '';
            runInAction(() => {
              this.meshLoadFailure = { meshId: selection, message: `Could not load the particle mesh.${detail}` };
            });
          }
          return undefined;
        })
        : Promise.resolve(selection === 'billboard' ? new Billboard() : undefined),
    };
    this.drawableRequest = request;
    return request;
  }

  async createDrawableComponent(): Promise<DrawableComponent | undefined> {
    while (true) {
      const request = this.getDrawableRequest();
      const drawable = await request.promise;
      const isCurrent = () => this.drawableRequest === request && this.drawableSelection === request.selection;
      if (!isCurrent()) {
        continue;
      }
      if (!drawable) {
        return undefined;
      }
      const materialId = this.materialId.get();
      try {
        const component = await DrawableComponent.create(drawable, materialId);
        if (isCurrent() && this.materialId.get() === materialId) {
          return component;
        }
      } catch (error) {
        if (isCurrent() && this.materialId.get() === materialId) {
          throw error;
        }
      }
    }
  }

  setMaterial(materialId: number, override: boolean) {
    this.materialId.set(materialId, override);
  }

  setMesh(meshId: number | undefined, override: boolean, autosave = true) {
    runInAction(() => {
      if (this.meshLoadFailure?.meshId === meshId) {
        this.drawableRequest = undefined;
        this.meshLoadFailure = undefined;
      }
      if (autosave) {
        this.meshId.set(meshId, override);
      } else {
        this.meshId.replace(meshId, override);
      }
    })
  }
}

export default Renderer;
