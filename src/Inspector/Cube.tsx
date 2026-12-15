import { observer } from 'mobx-react-lite';
import { ComponentType } from '../Renderer/Types';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { ProjectItemType } from '../Project/Types/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import OverrideApplyButton from './OverrideApplyButton';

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

  function setMaterial(materialId?: number) {
    if (base) {
      scene.setComponentProperty<number | undefined>(sceneNode, {
        componentType: ComponentType.Cube, path: ['materialId'], grouping: 'discrete', defaultValue: undefined,
        field: {
          get: () => props.materialId.get(),
          replace: (value, override) =>
            sceneObject.updateComponent(ComponentType.Cube, { materialId: value }, override),
        },
      }, materialId);
    } else if (modifier) {
      scene.finishPropertyEdits();
      sceneObject.updateComponent(ComponentType.Cube, { materialId: materialId ?? 0 }, true);
      void scene.saveOverride(sceneNode, ComponentType.Cube, props.toDescriptor(true));
    }
  }

  function setCastShadows(value: boolean) {
    if (base) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Cube,
        path: ['castShadows'],
        grouping: 'discrete',
        defaultValue: true,
        field: {
          get: () => props.castShadows.get(),
          replace: (castShadows, override) =>
            sceneObject.updateComponent(ComponentType.Cube, { castShadows }, override),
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
      <div>
        <label>Material <select value={material || ''} disabled={scene.sceneHistoryPending || (!base && !modifier)}
          onChange={e => setMaterial(e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">Default lit</option>
          {materials.map(item => <option key={item.itemId} value={item.itemId!}>{item.name}</option>)}
        </select></label>
        {props.materialId.override && <OverrideApplyButton sceneNode={sceneNode}
          componentType={ComponentType.Cube} propertyPath="materialId" />}
        {error && <small role="alert">{error}</small>}
      </div>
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
