import PSModule from '../Properties/PSModule';
import { RenderMode, type RendererDescriptor} from './Types';
import { materialManager } from '../Materials/MaterialManager';
import type DrawableInterface from '../Drawables/DrawableInterface';
import Billboard from '../Drawables/Billboard';
import DrawableComponent from '../Drawables/DrawableComponent';
import { removeUndefinedKeys } from '../Properties/Types';
import { PSMaterialItem, PSMeshItem, PSRenderAlignment, PSRenderMode } from '../Properties/Property';
import type MaterialItem from '../Materials/MaterialItem';
import { observable, runInAction } from 'mobx';
import { DrawableType } from '../Drawables/DrawableInterface';
import { modelManager } from '../Models/ModelManager';
import { type DrawableComponentInterface, type RenderNodeInterface } from '../Types';
import { isRenderNode } from '../Drawables/SceneNodes/RenderNode';
import { isDrawableComponent } from '../Drawables/SceneNodes/utils';

class Renderer extends PSModule {
  mode: PSRenderMode;

  materialId: PSMaterialItem;

  @observable
  accessor material: MaterialItem | undefined = undefined;

  meshId: PSMeshItem;

  drawable?: DrawableInterface;

  renderAlignment: PSRenderAlignment;

  constructor(
    descriptor?: RendererDescriptor,
    defaultDescriptor?: RendererDescriptor,
    onChange?: () => void,
  ) {
    super(descriptor?.enabled, defaultDescriptor?.enabled, onChange);

    this.materialId = new PSMaterialItem(
      descriptor?.materialId, this.onMaterialChange,
    )

    this.meshId = new PSMeshItem(descriptor?.meshId, onChange)

    this.mode = new PSRenderMode(
      descriptor?.mode, defaultDescriptor?.mode, this.onMaterialChange,
    );

    this.renderAlignment = new PSRenderAlignment(
      descriptor?.renderAlignment, defaultDescriptor?.renderAlignment,
      this.onMaterialChange,
    );
  }

  update(descriptor?: RendererDescriptor, override = false, reset = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.mode.applyModifications(descriptor.mode, override);
    this.renderAlignment.applyModifications(descriptor.renderAlignment, override);
    if (reset || descriptor.materialId !== undefined) {
      if (this.materialId.get() !== descriptor.materialId) {
        runInAction(() => { this.material = undefined });
      }
      this.materialId.replace(descriptor.materialId, override);
    }
    if (reset || descriptor.meshId !== undefined) {
      if (this.meshId.get() !== descriptor.meshId) {
        this.drawable = undefined;
      }
      this.meshId.replace(descriptor.meshId, override);
    }
  }

  onMaterialChange = () => {
    if (this.onChange) {
      this.createDrawable();
      this.onChange();
    }
  }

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

  protected setOnChange(onChange: () => void) {
    super.setOnChange(onChange)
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

  private async createDrawable() {
    const neededType = () => {
      switch (this.mode.get()) {
        case RenderMode.Billboard:
        case RenderMode.HorizontalBillboard:
        case RenderMode.VerticalBillboard:
        case RenderMode.StretchedBillboard:
          return DrawableType.Billboard

        case RenderMode.Mesh:
          return DrawableType.Mesh;
      }
    }

    if (!this.drawable || this.drawable.type !== neededType()) {
      switch (neededType()) {
        case DrawableType.Billboard:
          this.drawable = new Billboard()
          break;

        case DrawableType.Mesh: {
          const meshId = this.meshId.get()
          if (meshId) {
            const model = await modelManager.getModel(meshId)

            if (model) {
              this.drawable = this.getDrawableNode(model)?.drawable
            }
          }
        }
      }
    }

    // switch (this.mode.get()) {
    //   case RenderMode.Billboard:
    //     if (!this.drawable || this.drawable.type !== DrawableType.Billboard) {
    //       this.drawable = new Billboard()
    //     }

    //     break;

    //   case RenderMode.HorizontalBillboard:
    //     if (!this.drawable || this.drawable.type !== DrawableType.HorizontalBillboard) {
    //       this.drawable = new HorizontalBillboard()
    //     }

    //     break;
    // }
  }

  async createDrawableComponent(): Promise<DrawableComponent> {
    return runInAction(async () => {
      if (this.drawable === undefined) {
        await this.createDrawable()
      }

      const materialId = this.materialId?.get();

      if (materialId !== undefined && this.material === undefined) {
        this.material = await materialManager.getItem(materialId)
      }

      return DrawableComponent.create(this.drawable!, this.material);
    })
  }

  setMaterial(materialId: number, override: boolean) {
    runInAction(() => {
      this.materialId.set(materialId, override)

      // If the current material doesn't match the new material id then remove it.
      if (this.material !== undefined && this.material.id !== materialId) {
        this.material = undefined;
      }
    })
  }

  setMesh(meshId: number, override: boolean) {
    runInAction(() => {
      this.meshId.set(meshId, override)
    })
  }

  // async getMaterialName(): Promise<string | undefined> {
  //   const materialId = this.materialId?.get();

  //   if (materialId !== undefined && this.material === undefined) {
  //     this.material = await materialManager.getItem(materialId)
  //   }

  //   return this.material?.name
  // }
}

export default Renderer;
