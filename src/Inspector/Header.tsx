import { TransformKeyButton, useTransformPreview } from '../AnimationEditor/AnimationDock';
import React from 'react'
import { type HeaderInterface } from '../Scene/Types/Types'
import Property from './Property'
import OverrideApplyButton from './OverrideApplyButton'
import { ComponentType, type TransformPropsInterface } from '../Renderer/Types'
import type SceneNode from '../Scene/Types/SceneNode'
import { observer } from 'mobx-react-lite'
import styles from './Inspector.module.scss'

type PropsType = {
  header: HeaderInterface
  className?: string,
  sceneNode: SceneNode,
}

const Header: React.FC<PropsType> = observer(({
  header,
  className,
  sceneNode,
}) => {
  const { scene, sceneObject } = sceneNode;
  const transform = sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
  const enabled = transform?.enabled;
  const preview = useTransformPreview()?.enabled;
  const modifier = sceneNode.getTopLevelModifierNode()?.modifierNode;
  const base = sceneObject.isTopLevel && !sceneNode.modifierNode;
  const inheritedInactive = sceneNode.parent?.active === false;

  function setEnabled(value: boolean) {
    if (!enabled || !transform || scene.sceneHistoryPending) {
      return;
    }

    if (base) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Transform,
        path: ['enabled'],
        grouping: 'discrete',
        defaultValue: true,
        field: {
          get: () => enabled.get(),
          replace: (next, override) =>
            sceneObject.updateComponent(ComponentType.Transform, { enabled: next }, override),
        },
      }, value);
    } else if (modifier) {
      scene.finishPropertyEdits();
      sceneObject.updateComponent(ComponentType.Transform, { enabled: value }, true);
      void scene.saveOverride(sceneNode, ComponentType.Transform, transform.toDescriptor(true));
    }
  }

  return (
    <div className={`${styles.nodeHeader} ${className ?? ''}`}>
      {enabled && (
        <div className={styles.nodeEnabled}
          title={inheritedInactive ? 'Inactive because a parent is disabled' : undefined}>
          <input
            type="checkbox"
            aria-label="Enabled"
            checked={preview ? !!preview.values[0] : enabled.get()}
            disabled={preview ? preview.readOnly : scene.sceneHistoryPending || (!base && !modifier)}
            onChange={e => preview ? preview.edit(0, Number(e.target.checked)) : setEnabled(e.target.checked)}
          />
          {preview && <TransformKeyButton controls={preview} />}
          {!preview && enabled.override && (
            <OverrideApplyButton sceneNode={sceneNode} componentType={ComponentType.Transform} propertyPath="enabled" />
          )}
        </div>
      )}
      <div>
        <Property
          label="Name"
          property={header.name}
          sceneNode={sceneNode}
          componentType={ComponentType.Self}
          propertyPath="name"
        >
          {header.name.get()}
        </Property>
      </div>
    </div>
  );
});

export default Header
