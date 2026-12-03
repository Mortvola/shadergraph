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

class MaterialManager implements MaterialManagerInterface {
  pendingMaterialItems: Map<number, Promise<MaterialItem | undefined>> = new Map();

  materialItems: Map<number, MaterialItem> = new Map()

  materials: Map<string | number, Map<string, Material>> = new Map()
  private readonly pendingMaterials = new Map<string, Promise<Material>>();
  private readonly saves = new SaveQueue<number>();

  getSaveError(id: number) {
    return this.saves.errors.get(id);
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

    const existing = variants.get(subKey);
    if (existing) {
      if (existing.hasMissingTextures) {
        const descriptor = typeof id === 'number' ? this.materialItems.get(id) : id;
        await existing.updateTextures(descriptor?.properties);
      }
      return existing;
    }

    const requestKey = JSON.stringify([key, subKey]);
    const pending = this.pendingMaterials.get(requestKey);
    if (pending) {
      return pending;
    }

    const create = async () => {
      const descriptor = typeof id === 'number' ? await this.getItem(id, false) : id;
      const material = await Material.create(drawableType, vertexProperties, descriptor);
      variants.set(subKey, material);

      // An inspector edit can arrive while the pipeline or its textures are loading.
      if (typeof id === 'number' && descriptor?.properties) {
        material.setPropertyValues(GPUShaderStage.FRAGMENT, descriptor.properties);
        await material.updateTextures(descriptor.properties, false);
      }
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

  async applyPropertyValues(item: MaterialItemInterface) {
    const pending = this.saveItem(item);
    const materials = this.materials.get(JSON.stringify(item.id));
    const updates = Array.from(materials?.values() ?? [], async (material) => {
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
