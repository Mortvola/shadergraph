import React from 'react';
import { observer } from 'mobx-react-lite';
import { ComponentType } from '../Renderer/Types';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { ProjectItemType } from '../Project/Types/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import { cubeTarget } from '../Properties/Editing';
import Property from './Property';

type Props = {
  props: CubeProps;
  sceneNode: SceneNode;
};

export default observer(function Cube({ props, sceneNode }: Props) {
  const { project } = useStores();
  const materials = project.getAllItemsOfType(ProjectItemType.Material);
  const material = props.materialId.get();
  const error = materialManager.getRenderError(material);
  const { scene, sceneObject } = sceneNode;
  const base = sceneObject.isTopLevel && !sceneNode.modifierNode;
  const modifier = sceneNode.getTopLevelModifierNode()?.modifierNode;

  const prefix = React.useId();
  const disabled = scene.sceneHistoryPending || (!base && !modifier);
  const label = (key: 'materialId' | 'castShadows', text: string) => (
    <Property label={text} htmlFor={prefix + key} property={props[key]} sceneNode={sceneNode}
      componentType={ComponentType.Cube} propertyPath={key} />
  );

  function setMaterial(value: string) {
    const id = value ? Number(value) : base ? undefined : 0;
    scene.setComponentProperty(sceneNode, { ...cubeTarget(props, 'materialId'), grouping: 'discrete' }, id);
  }

  function setCastShadows(value: boolean) {
    scene.setComponentProperty(sceneNode, { ...cubeTarget(props, 'castShadows'), grouping: 'discrete' }, value);
  }

  return (
    <div>
      <div>
        {label('materialId', 'Material')}{' '}
        <select id={prefix + 'materialId'} value={material || ''} disabled={disabled}
          onChange={e => setMaterial(e.target.value)}>
          <option value="">Default lit</option>
          {materials.map(item => <option key={item.itemId} value={item.itemId!}>{item.name}</option>)}
        </select>
        {error && <small role="alert">{error}</small>}
      </div>
      <div>
        <input id={prefix + 'castShadows'} type="checkbox" checked={props.castShadows.get()} disabled={disabled}
          onChange={event => setCastShadows(event.target.checked)} />{' '}
        {label('castShadows', 'Cast Shadows')}
      </div>
    </div>
  );
});
