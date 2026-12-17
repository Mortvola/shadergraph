import React from 'react';
import { observer } from 'mobx-react-lite';
import { boxEditError, type BoxField } from '../Properties/Editing';
import { ProjectItemType } from '../Project/Types/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { meshFields } from './Fields/ComponentFields';
import { CheckboxField, ChoiceField, useFieldControl } from './Fields/Controls';
import NumberInput from './NumberInput';
import styles from './Inspector.module.scss';

type Props = { owner: MeshProps; node: SceneNode };

const BoxNumber = observer(function BoxNumber({ owner, node, name }: Props & { name: BoxField }) {
  const spec = meshFields[name];
  const { field, id, label } = useFieldControl({ owner, node, spec });
  const [error, setError] = React.useState<{ key: number; reason: string }>();
  const reject = (reason: string) => {
    field.invalidate();
    setError({ key: field.key, reason });
  };
  return <>
    <div className={styles.meshRow} key={field.key}>
      {label}
      <NumberInput id={id} value={field.value} readOnly={field.readOnly}
        disabled={name === 'bevelSegments' && owner.geometry.bevelRadius.get() === 0}
        onFocus={field.begin}
        onInvalidInput={() => reject('Enter a finite number.')}
        onChange={value => {
          if (!field.previewing && !field.begin()) return;
          if (field.preview(value)) setError(undefined);
          else reject(boxEditError(owner, name, value) ?? 'Cannot edit this value.');
        }}
        onEditCancel={field.cancel}
        onEditEnd={() => {
          field.commit();
          setError(undefined);
        }} />
    </div>
    {error?.key === field.key && <small role="alert">{error.reason}</small>}
  </>;
});

export default observer(function Mesh({ owner, node }: Props) {
  const { project } = useStores();
  const materials = project.getAllItemsOfType(ProjectItemType.Material)
    .flatMap(item => item.itemId == null ? [] : [{ label: item.name, value: item.itemId }]);
  const error = materialManager.getRenderError(owner.materialId.get());
  const geometry = owner.geometry.settings;
  const effective = owner.runtime.geometry.bevelRadius;
  const limiting = (['width', 'height', 'depth'] as const).filter(axis => geometry[axis] / 2 === effective);
  const row = { owner, node, className: styles.meshRow };
  return <div>
    <div className={styles.meshRow}><span>Shape:</span><span>Box</span></div>
    <BoxNumber owner={owner} node={node} name="width" />
    <BoxNumber owner={owner} node={node} name="height" />
    <BoxNumber owner={owner} node={node} name="depth" />
    <BoxNumber owner={owner} node={node} name="bevelRadius" />
    {!owner.geometryError && geometry.bevelRadius > effective &&
      <small role="status">Effective radius: {effective}. Limited by {limiting.join(', ')}.</small>}
    <BoxNumber owner={owner} node={node} name="bevelSegments" />
    {owner.geometryError && <small role="alert">{owner.geometryError} Showing the last valid shape.</small>}
    <ChoiceField {...row} spec={meshFields.materialId} choices={materials}
      empty={{ label: 'Default lit', value: undefined, override: 0 }} />
    {error && <small role="alert">{error}</small>}
    <CheckboxField {...row} labelFirst spec={meshFields.castShadows} />
  </div>;
});
