import React from 'react';
import { observer } from 'mobx-react-lite';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { ProjectItemType } from '../Project/Types/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import { cubeFields } from './Fields/ComponentFields';
import { CheckboxField, ChoiceField } from './Fields/Controls';

type Props = {
  props: CubeProps;
  sceneNode: SceneNode;
};

export default observer(function Cube({ props, sceneNode }: Props) {
  const { project } = useStores();
  const materials = project.getAllItemsOfType(ProjectItemType.Material)
    .flatMap(item => item.itemId == null ? [] : [{ label: item.name, value: item.itemId }]);
  const error = materialManager.getRenderError(props.materialId.get());
  return (
    <div>
      <ChoiceField node={sceneNode} owner={props} spec={cubeFields.materialId} choices={materials}
        empty={{ label: 'Default lit', value: undefined, override: 0 }} />
      {error && <small role="alert">{error}</small>}
      <CheckboxField node={sceneNode} owner={props} spec={cubeFields.castShadows} />
    </div>
  );
});
