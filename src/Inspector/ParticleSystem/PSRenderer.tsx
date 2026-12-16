import { materialManager } from '../../Renderer/Materials/MaterialManager';
import React from 'react';
import { observer } from 'mobx-react-lite';
import type Renderer from '../../Renderer/ParticleSystem/Renderer';
import PSRenderModeTypeSelector from './PSRenderModeTypeSelector';
import { RenderAlignment, RenderMode, type RendererDescriptor } from '../../Renderer/ParticleSystem/Types';
import { useStores } from '../../State/store';
import Property from '../Property';
import { ProjectItemType } from '../../Project/Types/types';
import PSRenderAlignmentSelector from './PSRenderAlignmentSelector copy';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  value: Renderer,
  sceneNode: SceneNode,
}

const PSRenderer: React.FC<PropsType> = observer(({
  value,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const trackRenderer = !isOverride && !sceneNode.modifierNode;
  const rendererLocked = trackRenderer && sceneNode.scene.sceneHistoryPending;

  const store = useStores();

  const setRendererField = <T extends string | number | undefined>(
    property: keyof RendererDescriptor,
    field: { get(): T; replace(next: T, override: boolean): void; set(next: T, override: boolean): void },
    defaultValue: T,
    next: T,
  ) => {
    if (trackRenderer) {
      sceneNode.scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem, path: ['renderer', property],
        grouping: 'discrete', field, defaultValue,
      }, next);
    } else {
      field.set(next, isOverride);
    }
  };

  const setMaterial = (id: number) => {
    if (value.materialId.get() === id && value.materialLoadError) return value.retryAssets();
    setRendererField('materialId', value.materialId, undefined, id);
  };

  const setMesh = (id: number) => {
    if (value.meshId.get() === id) {
      // Dropping the selected mesh again can retry a failed load.
      value.setMesh(id, isOverride);
      return;
    }
    setRendererField('meshId', {
      get: () => value.meshId.get(),
      replace: (next, override) => value.setMesh(next, override, false),
      set: (next, override) => value.setMesh(next, override),
    }, undefined, id);
  };

  const assetDropHandlers = (type: ProjectItemType.Material | ProjectItemType.Model) => {
    const getDraggedAssetId = (transfer: DataTransfer) => {
      if (rendererLocked) {
        return null;
      }
      const item = store.draggingItem;
      if (item?.type === type && transfer.types.includes('application/project-item')) {
        return item.itemId;
      }
      return null;
    };

    return {
      onDragOver: (event: React.DragEvent<HTMLElement>) => {
        event.stopPropagation();
        if (getDraggedAssetId(event.dataTransfer) !== null) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }
        else {
          event.dataTransfer.dropEffect = 'none';
        }
      },
      onDrop: (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();

        const id = getDraggedAssetId(event.dataTransfer);
        if (id !== null) {
          if (type === ProjectItemType.Material) {
            setMaterial(id);
          }
          else {
            setMesh(id);
          }
        }
      },
    };
  };

  const materialDrop = assetDropHandlers(ProjectItemType.Material);
  const meshDrop = assetDropHandlers(ProjectItemType.Model);

  const getMeshName = () => {
    const meshId = value.meshId.get()
    if (meshId !== undefined) {
      const item = store.project.getItemByItemId(meshId, ProjectItemType.Model)

      if (item) {
        return item.name
      }

      return meshId
    }

    return 'not assigned'
  }

  const materialId = value.materialId.get();
  const materialError = value.materialLoadError ?? materialManager.getRenderError(materialId);
  const materials = new Map<number, string>();
  for (const item of store.project.getAllItemsOfType(ProjectItemType.Material)) {
    if (item.itemId !== null && !materials.has(item.itemId)) {
      materials.set(item.itemId, item.name);
    }
  }

  const handleMaterialChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    const id = Number(event.currentTarget.value);
    if (materials.has(id)) {
      setMaterial(id);
    }
  };

  return (
    <>
      <Property
        label="Render Mode"
        property={value.mode}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="renderer.mode"
      >
        <PSRenderModeTypeSelector
          value={value.mode.get()}
          onChange={(mode) => setRendererField('mode', value.mode, RenderMode.Billboard, mode)}
          disabled={rendererLocked}
        />
      </Property>
      {
        value.mode.get() === RenderMode.Mesh
          ? (
            <Property
              label="Mesh"
              property={value.meshId}
              {...meshDrop}
              sceneNode={sceneNode}
              componentType={ComponentType.ParticleSystem}
              propertyPath="renderer.meshId"
            >
              <div {...meshDrop}>{getMeshName()}</div>
              {value.meshLoadError && <div role="alert">{value.meshLoadError}</div>}
            </Property>
          )
          : null
      }
      <Property
        label="Material"
        property={value.materialId}
        {...materialDrop}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="renderer.materialId"
      >
        <div {...materialDrop} style={{ justifySelf: 'stretch' }}>
          <select aria-label="Material" value={materialId ?? ''} onChange={handleMaterialChange}
            disabled={rendererLocked}>
            <option value="" disabled>not assigned</option>
            {materialId !== undefined && !materials.has(materialId) && (
              <option value={materialId}>{`Material #${materialId}`}</option>
            )}
            {Array.from(materials, ([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          {materialError && <div role="alert">{materialError}</div>}
        </div>
      </Property>
      <Property
        label="Render Alignment"
        property={value.renderAlignment}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="renderer.renderAlignment"
      >
        <PSRenderAlignmentSelector
          value={value.renderAlignment.get()}
          onChange={alignment => setRendererField(
            'renderAlignment', value.renderAlignment, RenderAlignment.View, alignment,
          )}
          disabled={rendererLocked}
        />
      </Property>
    </>
  )
})

export default PSRenderer;
