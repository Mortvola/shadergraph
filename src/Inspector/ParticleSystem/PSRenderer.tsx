import React from 'react';
import { observer } from 'mobx-react-lite';
import { ProjectItemType } from '../../Project/Types/types';
import { materialManager } from '../../Renderer/Materials/MaterialManager';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type SceneNode from '../../Scene/Types/SceneNode';
import { useStores } from '../../State/store';
import { EnumField, useFieldControl } from '../Fields/Controls';
import { particleFields as fields } from '../Fields/ParticleFields';
import styles from './ParticleSystem.module.scss';

type Target = {
  node: SceneNode;
  owner: ParticleSystemProps;
};

const AssetField = observer(function AssetField({ type, ...target }: Target & {
  type: ProjectItemType.Model | ProjectItemType.Material;
}) {
  const store = useStores();
  const mesh = type === ProjectItemType.Model;
  const spec = mesh ? fields.meshId : fields.materialId;
  const { field, label, id } = useFieldControl({ ...target, spec });
  if (!field.visible) return null;

  const { renderer } = target.owner;
  const current = field.value;
  const loadError = mesh ? renderer.meshLoadError : renderer.materialLoadError;
  const compileError = mesh ? undefined : materialManager.getRenderError(current);
  const error = loadError ?? compileError;
  const choices = new Map<number, string>();
  for (const item of store.project.getAllItemsOfType(type)) {
    if (item.itemId !== null && !choices.has(item.itemId)) choices.set(item.itemId, item.name);
  }

  function retry() {
    if (field.readOnly) return;
    if (loadError) renderer.retryAssets();
    else if (compileError && current !== undefined) materialManager.retryFailedMaterial(current);
  }

  function assign(next: number) {
    if (field.readOnly || !choices.has(next)) return;
    if (next === current) retry();
    else field.set(next);
  }

  function droppedId(transfer: DataTransfer) {
    const item = store.draggingItem;
    if (field.readOnly || !transfer.types.includes('application/project-item') || item?.type !== type
      || item.itemId === null || !choices.has(item.itemId)) return;
    return item.itemId;
  }

  // The label and selector share a drop target, including inherited fields.
  return <div className={styles.field}
    onDragOver={event => {
      event.stopPropagation();
      const accepted = droppedId(event.dataTransfer) !== undefined;
      if (accepted) event.preventDefault();
      event.dataTransfer.dropEffect = accepted ? 'copy' : 'none';
    }}
    onDrop={event => {
      event.stopPropagation();
      event.preventDefault();
      const next = droppedId(event.dataTransfer);
      if (next !== undefined) assign(next);
    }}>
    {label}
    <div className={styles.asset}>
      <select id={id} aria-label={spec.label} value={current ?? ''} disabled={field.readOnly}
        onChange={event => assign(Number(event.currentTarget.value))}>
        <option value="" disabled>not assigned</option>
        {current !== undefined && !choices.has(current) &&
          <option value={current} disabled>Missing {spec.label} #{current}</option>}
        {Array.from(choices, ([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
      {error && <div role="alert">
        {error}{' '}
        <button type="button" aria-label={'Retry ' + spec.label} disabled={field.readOnly} onClick={retry}>
          Retry
        </button>
      </div>}
    </div>
  </div>;
});

export default function PSRenderer(target: Target) {
  return <>
    <EnumField {...target} spec={fields.renderMode} className={styles.field} />
    <AssetField {...target} type={ProjectItemType.Model} />
    <AssetField {...target} type={ProjectItemType.Material} />
    <EnumField {...target} spec={fields.renderAlignment} className={styles.field} />
  </>;
}
