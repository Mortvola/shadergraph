import { observer } from 'mobx-react-lite';
import { ComponentType } from '../Renderer/Types';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type SceneNode from '../Scene/Types/SceneNode';
import OverrideApplyButton from './OverrideApplyButton';

type Props = {
  props: CubeProps;
  sceneNode: SceneNode;
};

export default observer(function Cube({ props, sceneNode }: Props) {
  const { scene, sceneObject } = sceneNode;
  const base = sceneObject.isTopLevel && !sceneNode.modifierNode;
  const modifier = sceneNode.getTopLevelModifierNode()?.modifierNode;

  function setCastShadows(value: boolean) {
    if (base) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Cube,
        path: ['castShadows'],
        grouping: 'discrete',
        defaultValue: true,
        field: {
          get: () => props.castShadows.get(),
          replace: (castShadows, override) => sceneObject.updateComponent(ComponentType.Cube, { castShadows }, override),
        },
      }, value);
    } else if (modifier) {
      scene.finishPropertyEdits();
      sceneObject.updateComponent(ComponentType.Cube, { castShadows: value }, true);
      void scene.saveOverride(sceneNode, ComponentType.Cube, props.toDescriptor(true));
    }
  }

  return (
    <div>
      <label>
        <input
          type="checkbox"
          checked={props.castShadows.get()}
          disabled={scene.sceneHistoryPending || (!base && !modifier)}
          onChange={(event) => setCastShadows(event.target.checked)}
        />{' '}
        Cast Shadows
      </label>
      {props.castShadows.override && (
        <OverrideApplyButton sceneNode={sceneNode} componentType={ComponentType.Cube} propertyPath="castShadows" />
      )}
    </div>
  );
});
