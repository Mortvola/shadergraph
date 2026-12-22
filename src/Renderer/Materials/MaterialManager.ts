import type MaterialRuntime from './MaterialRuntime';
import { materialValues, type Slot } from '../../Animation/Material';
import { observable, runInAction } from 'mobx';
import Http from '../../Http/src';
import SaveQueue from '../../State/SaveQueue';
import type { MaterialItemInterface } from '../../State/types';
import type { DrawableType } from '../Drawables/DrawableInterface';
import MaterialItem from './MaterialItem';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import { standardPbr } from '../shaders/descriptors/StandardPbr';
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

  materialItems = observable.map<number, MaterialItem>(undefined, { deep: false });
  private readonly variants = new Map<number, Map<string, {
    drawableType: DrawableType, props: PropertyInterface[],
  }>>();
  private readonly requestedFields = new Set<number>();

  // Only explicit handle lookups subscribe. Asset edits are rare and must
  // refresh cached handles even when no player is observing this material.
  private readonly placements = new Map<number, Set<WeakRef<MaterialRuntime>>>();

  resolveParameters(id: number | undefined, runtime: MaterialRuntime) {
    if (!id || !this.animatedValues(runtime.slot, id, runtime)) return;
    let group = this.placements.get(id);
    if (!group) this.placements.set(id, group = new Set());
    const ref = new WeakRef(runtime);
    group.add(ref);
    runtime.unsubscribe = () => {
      group.delete(ref);
      if (!group.size) this.placements.delete(id);
    };
  }

  private refreshParameters(id: number) {
    const group = this.placements.get(id);
    if (!group) return;
    for (const ref of group) {
      const runtime = ref.deref();
      if (!runtime) group.delete(ref);
      else if (!this.animatedValues(runtime.slot, id, runtime)) runtime.clear();
    }
    if (!group.size) this.placements.delete(id);
  }

  animatedValues(slot: Slot, id?: number, runtime?: MaterialRuntime) {
    if (!id) return;
    const item = this.materialItems.get(id);
    if (!item || (!item.shaderDescriptor && item.shaderId >= 0)) {
      // This read can run for every rendered frame while the asset is missing.
      if (!this.requestedFields.has(id)) {
        this.requestedFields.add(id);
        void this.getItem(id).catch(error => console.error('Could not load animated material.', error));
      }
      return;
    }
    this.requestedFields.delete(id);
    if (slot === 'ParticleSystem' && item.shaderId === standardPbr.id) return;
    if (item.shaderDescriptor) {
      return materialValues(slot, item.shaderId, item.shaderDescriptor, item.properties, runtime);
    }
  }

  refreshMaterial(id: number) {
    this.requestedFields.delete(id);
    this.refreshParameters(id);
    for (const { drawableType, props } of this.variants.get(id)?.values() ?? []) {
      void this.get(id, drawableType, props, true).catch(error => console.error('Could not refresh material.', error));
    }
  }

  refreshShader(shaderId: number) {
    const shader = shaderManager.shaders.get(shaderId)?.descriptor;
    if (!shader) return;
    for (const item of this.materialItems.values()) {
      if (item.shaderId !== shaderId) continue;
      item.syncShader(shader);
      this.refreshMaterial(item.id);
    }
    this.retryFailedShader(shaderId);
  }

  materials: Map<string | number, Map<string, Material>> = new Map()
  private readonly failedMaterials = observable.map<string, FailedMaterial>(undefined, { deep: false });
  private readonly pendingMaterials = new Map<string, { request: Promise<Material>, invalidate(): void }>();
  // Only authored material work participates. Live script and animation
  // uniforms never touch this map or subscribe to the probe.
  private readonly captureChanges = observable.map<number, { revision: number; pending: number; editing: boolean }>(
    undefined, { deep: false },
  );

  captureState(id: number) { return this.captureChanges.get(id); }

  private changeCapture(id: number, pending: number, commit = false, editing?: boolean) {
    const previous = this.captureChanges.get(id);
    runInAction(() => this.captureChanges.set(id, {
      revision: (previous?.revision ?? 0) + Number(commit),
      pending: (previous?.pending ?? 0) + pending,
      editing: editing ?? previous?.editing ?? false,
    }));
  }

  private readonly saves = new SaveQueue<number>();

  async waitForAssetCleanup() {
    await this.saves.pending;
    for (const state of this.captureChanges.values()) {
      if (state.pending || state.editing) throw new Error('Finish material edits before cleanup.');
    }
    if (this.saves.errors.size) throw new Error('Resolve unsaved material changes before cleanup.');
  }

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

            runInAction(() => this.materialItems.set(id, newMaterialItem));

            return newMaterialItem
          }
        })()

        this.pendingMaterialItems.set(id, pendingRequest)
      }

      try {
        materialItem = await pendingRequest;
      } finally {
        this.pendingMaterialItems.delete(id);
      }
    }

    if (materialItem) {
      if (withShaderDescriptor && materialItem.shaderId >= 0) {
        const shaderId = materialItem.shaderId;
        const loaded = await shaderManager.getShader(shaderId);
        const shaderRecord = shaderManager.shaders.get(shaderId) ?? loaded;
        if (shaderRecord && materialItem.shaderId === shaderId) materialItem.syncShader(shaderRecord.descriptor);
      }

      return materialItem;
    }
  }

  async get(
    id: MaterialDescriptor | number | undefined,
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    refresh = false,
  ): Promise<Material> {
    const key = JSON.stringify(id);
    const subKey = JSON.stringify({ drawableType, vertexProperties });
    if (typeof id === 'number') {
      const variants = this.variants.get(id) ?? new Map();
      variants.set(subKey, { drawableType, props: vertexProperties });
      this.variants.set(id, variants);
    }
    let variants = this.materials.get(key);
    if (!variants) {
      variants = new Map();
      this.materials.set(key, variants);
    }

    const requestKey = JSON.stringify([key, subKey]);
    const pending = this.pendingMaterials.get(requestKey);
    if (pending) {
      if (refresh) pending.invalidate();
      return pending.request;
    }

    const existing = variants.get(subKey);
    const failure = this.failedMaterials.get(requestKey);
    const item = typeof id === 'number' ? this.materialItems.get(id) : undefined;
    const shaderId = typeof id === 'number' ? item?.shaderId : id?.shaderId;
    const cachedShader = shaderId === undefined ? undefined : shaderManager.shaders.get(shaderId)?.descriptor;
    const shader = typeof id === 'number' ? cachedShader : id?.shaderDescriptor ?? cachedShader;
    if (!refresh && existing && (!failure || (failure.shaderId === shaderId && failure.shader === shader))) {
      if (!failure && existing.hasMissingTextures) {
        const descriptor = typeof id === 'number' ? item : id;
        await existing.updateTextures(descriptor?.properties);
      }
      return existing;
    }

    // Collapse edits that arrive during a load. Never publish an obsolete
    // shader layout or its error, even to the first caller awaiting the batch.
    let stale = false;
    const create = async () => {
      const item = typeof id === 'number' ? await this.getItem(id, false) : undefined;
      const descriptor = typeof id === 'number' ? item : id;
      const shaderId = descriptor?.shaderId;
      const shader = shaderId !== undefined && shaderId >= 0 && (item || !descriptor?.shaderDescriptor)
        ? (await shaderManager.getShader(shaderId))?.descriptor
        : descriptor?.shaderDescriptor;
      if (stale) return;
      if (item && shader && item.shaderId === shaderId) item.syncShader(shader);
      const resolved = item ? { shaderId, shaderDescriptor: shader, properties: item.properties } : descriptor;

      let material: Material;
      try {
        material = await Material.create(drawableType, vertexProperties, resolved);
        if (stale) return;
      }
      catch (error) {
        if (!(error instanceof CustomShaderPipelineError) || id === undefined) {
          throw error;
        }

        material = existing ?? await Material.create(drawableType, vertexProperties);
        if (stale) return;
        variants.set(subKey, material);
        const name = item ? `"${item.name}" (ID ${item.id})` : typeof id === 'number' ? String(id) : 'descriptor';
        const message = `Could not compile material ${name} for ${drawableType}. Using fallback material.`;
        runInAction(() => {
          this.failedMaterials.set(requestKey, { id, drawableType, vertexProperties, shaderId, shader, message });
        });
        console.error(message, error);
        return material;
      }

      // A placement can join the previous layout while textures or tangents load.
      // Recheck both before publishing and pick up any concurrent inspector edits.
      for (;;) {
        if (item) {
          await material.updateTextures(item.properties, false);
          if (stale) return;
        }
        if (!existing || !material.pipeline.settings.tangents) break;
        const pending = existing.pendingTangents();
        if (!pending.length) break;
        await Promise.all(pending);
        if (stale) return;
      }
      if (item) material.setPropertyValues(GPUShaderStage.FRAGMENT, item.properties);

      if (existing) {
        existing.replaceFallback(material);
        runInAction(() => { this.failedMaterials.delete(requestKey); });
        return existing;
      }

      variants.set(subKey, material);
      return material;
    };

    const load = async () => {
      try {
        for (;;) {
          stale = false;
          try {
            const result = await create();
            if (!stale && result) return result;
          } catch (error) {
            if (!stale) throw error;
          }
        }
      } finally {
        this.pendingMaterials.delete(requestKey);
        if (replacement !== undefined) this.changeCapture(replacement, -1, true);
      }
    };
    const replacement = existing && typeof id === 'number' ? id : undefined;
    if (replacement !== undefined) this.changeCapture(replacement, 1);
    const request = load();
    this.pendingMaterials.set(requestKey, { request, invalidate: () => { stale = true; } });
    return request;
  }

  // A compiled fallback is cached as a successful load. Explicit retry must
  // bypass that cache even when the shader descriptor has not changed.
  retryFailedMaterial(id: number): void {
    for (const failed of this.failedMaterials.values()) {
      if (failed.id !== id) continue;
      void this.get(id, failed.drawableType, failed.vertexProperties, true).catch((error: unknown) => {
        console.error(`Could not retry material ${id}.`, error);
      });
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
    await Promise.all([this.saveItem(item), this.previewPropertyValues(item, false)]);
  }

  async previewPropertyValues(item: MaterialItemInterface, editing = true) {
    this.changeCapture(item.id, 1, false, editing);
    this.refreshParameters(item.id);
    const key = JSON.stringify(item.id);
    const materials = this.materials.get(key);
    const updates = Array.from(materials ?? [], async ([subKey, material]) => {
      if (this.failedMaterials.has(JSON.stringify([key, subKey]))) {
        return;
      }
      material.setPropertyValues(GPUShaderStage.FRAGMENT, item.properties);
      await material.updateTextures(item.properties);
    });
    await Promise.all(updates).catch((error: unknown) => {
      console.error('Could not refresh material properties.', error);
    }).finally(() => this.changeCapture(item.id, -1));
  }

  saveItem(materialItem: MaterialItemInterface): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify({
      shaderId: materialItem.shaderId,
      properties: materialItem.properties,
    })) as Pick<MaterialRecordDescriptor, 'shaderId' | 'properties'>;
    const { id } = materialItem;

    this.changeCapture(id, 1, false, false);
    return this.saves.enqueue(id, 'Unsaved material changes.', async () => {
      const response = await Http.patch(`/api/materials/${id}`, snapshot);
      if (!response.ok) {
        throw new Error(await response.errorMessage('The material save was rejected.'));
      }
    }).finally(() => this.changeCapture(id, -1, true));
  }
}

export const materialManager = new MaterialManager()
