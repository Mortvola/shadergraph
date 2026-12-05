import { observable, runInAction } from 'mobx';
import Http from '../../Http/src';
import SaveQueue from '../../State/SaveQueue';
import type { MaterialItemInterface } from '../../State/types';
import type { DrawableType } from '../Drawables/DrawableInterface';
import MaterialItem from './MaterialItem';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import { shaderManager } from '../shaders/ShaderManager';
import type { MaterialManagerInterface, MaterialRecordDescriptor } from '../Types';
import Material from './Material';
import type { MaterialDescriptor } from './MaterialDescriptor';
import { CustomShaderPipelineError } from '../Pipelines/PipelineManager';
import type { ShaderDescriptor } from '../shaders/ShaderDescriptor';

type FailedMaterial = {
  id: MaterialDescriptor | number;
  drawableType: DrawableType;
  vertexProperties: PropertyInterface[];
  shaderId: number | undefined;
  shader: ShaderDescriptor | undefined;
  message: string;
};

class MaterialManager implements MaterialManagerInterface {
  pendingMaterialItems: Map<number, Promise<MaterialItem | undefined>> = new Map();

  materialItems: Map<number, MaterialItem> = new Map()

  materials: Map<string | number, Map<string, Material>> = new Map()
  private readonly failedMaterials = observable.map<string, FailedMaterial>(undefined, { deep: false });
  private readonly pendingMaterials = new Map<string, Promise<Material>>();
  private readonly saves = new SaveQueue<number>();

  getSaveError(id: number) {
    return this.saves.errors.get(id);
  }

  getRenderError(id: number | undefined): string | undefined {
    if (id !== undefined) {
      for (const failure of this.failedMaterials.values()) {
        if (failure.id === id) {
          return failure.message;
        }
      }
    }
  }

  async getItem(id: number, withShaderDescriptor = true): Promise<MaterialItem | undefined> {
    let materialItem = this.materialItems.get(id)

    if (!materialItem) {
      let pendingRequest = this.pendingMaterialItems.get(id);

      if (pendingRequest === undefined) {
        pendingRequest = (async () => {
          const response = await Http.get<MaterialRecordDescriptor>(`/api/materials/${id}`);

          if (response.ok) {
            const materialItemDescriptor = await response.body();

            const newMaterialItem = new MaterialItem(this, materialItemDescriptor);

            this.materialItems.set(id, newMaterialItem)

            return newMaterialItem
          }
        })()

        this.pendingMaterialItems.set(id, pendingRequest)
      }

      materialItem = await pendingRequest

      this.pendingMaterialItems.delete(id)
    }

    if (materialItem) {
      if (withShaderDescriptor) {
        const shaderRecord = await shaderManager.getShader(materialItem.shaderId);

        materialItem.shaderDescriptor = shaderRecord?.descriptor;
      }

      return materialItem;
    }
  }

  async get(
    id: MaterialDescriptor | number | undefined,
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
  ): Promise<Material> {
    const key = JSON.stringify(id);
    const subKey = JSON.stringify({ drawableType, vertexProperties });
    let variants = this.materials.get(key);
    if (!variants) {
      variants = new Map();
      this.materials.set(key, variants);
    }

    const requestKey = JSON.stringify([key, subKey]);
    const pending = this.pendingMaterials.get(requestKey);
    if (pending) {
      return pending;
    }

    const existing = variants.get(subKey);
    const failure = this.failedMaterials.get(requestKey);
    const item = typeof id === 'number' ? this.materialItems.get(id) : undefined;
    const shaderId = typeof id === 'number' ? item?.shaderId : id?.shaderId;
    const cachedShader = shaderId === undefined ? undefined : shaderManager.shaders.get(shaderId)?.descriptor;
    const shader = typeof id === 'number' ? cachedShader : id?.shaderDescriptor ?? cachedShader;
    if (existing && (!failure || (failure.shaderId === shaderId && failure.shader === shader))) {
      if (!failure && existing.hasMissingTextures) {
        const descriptor = typeof id === 'number' ? item : id;
        await existing.updateTextures(descriptor?.properties);
      }
      return existing;
    }

    const create = async () => {
      const item = typeof id === 'number' ? await this.getItem(id, false) : undefined;
      const descriptor = typeof id === 'number' ? item : id;
      const shaderId = descriptor?.shaderId;
      const shader = shaderId !== undefined && shaderId >= 0 && (item || !descriptor?.shaderDescriptor)
        ? (await shaderManager.getShader(shaderId))?.descriptor
        : descriptor?.shaderDescriptor;
      const resolved = item ? { shaderId, shaderDescriptor: shader, properties: item.properties } : descriptor;

      let material: Material;
      try {
        material = await Material.create(drawableType, vertexProperties, resolved);
      }
      catch (error) {
        if (!(error instanceof CustomShaderPipelineError) || id === undefined) {
          throw error;
        }

        material = existing ?? await Material.create(drawableType, vertexProperties);
        variants.set(subKey, material);
        const name = item ? `"${item.name}" (ID ${item.id})` : typeof id === 'number' ? String(id) : 'descriptor';
        const message = `Could not compile material ${name} for ${drawableType}. Using fallback material.`;
        runInAction(() => {
          this.failedMaterials.set(requestKey, { id, drawableType, vertexProperties, shaderId, shader, message });
        });
        console.error(message, error);
        return material;
      }

      // An inspector edit can arrive while the pipeline or its textures are loading.
      if (item) {
        material.setPropertyValues(GPUShaderStage.FRAGMENT, item.properties);
        await material.updateTextures(item.properties, false);
      }

      if (existing) {
        existing.replaceFallback(material);
        runInAction(() => { this.failedMaterials.delete(requestKey); });
        return existing;
      }

      variants.set(subKey, material);
      return material;
    };

    const request = create();
    this.pendingMaterials.set(requestKey, request);
    try {
      return await request;
    }
    finally {
      this.pendingMaterials.delete(requestKey);
    }
  }

  retryFailedShader(shaderId: number): void {
    for (const failed of this.failedMaterials.values()) {
      if (failed.shaderId === shaderId) {
        void this.get(failed.id, failed.drawableType, failed.vertexProperties).catch((error: unknown) => {
          console.error(`Could not refresh materials using shader ${shaderId}.`, error);
        });
      }
    }
  }

  async applyPropertyValues(item: MaterialItemInterface) {
    const pending = this.saveItem(item);
    const key = JSON.stringify(item.id);
    const materials = this.materials.get(key);
    const updates = Array.from(materials ?? [], async ([subKey, material]) => {
      if (this.failedMaterials.has(JSON.stringify([key, subKey]))) {
        return;
      }
      material.setPropertyValues(GPUShaderStage.FRAGMENT, item.properties);
      await material.updateTextures(item.properties);
    });
    await Promise.all([pending, ...updates]).catch((error: unknown) => {
      console.error('Could not refresh material properties.', error);
    });
  }

  saveItem(materialItem: MaterialItemInterface): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify({
      shaderId: materialItem.shaderId,
      properties: materialItem.properties,
    })) as Pick<MaterialRecordDescriptor, 'shaderId' | 'properties'>;
    const { id } = materialItem;

    return this.saves.enqueue(id, 'Unsaved material changes.', async () => {
      const response = await Http.patch(`/api/materials/${id}`, snapshot);
      if (!response.ok) {
        throw new Error(await response.errorMessage('The material save was rejected.'));
      }
    });
  }
}

export const materialManager = new MaterialManager()
