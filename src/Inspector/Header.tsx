import { TransformKeyButton, useTransformPreview } from '../AnimationEditor/AnimationDock';
import React from 'react'
import { type HeaderInterface } from '../Scene/Types/Types'
import Property from './Property'
import { CheckboxField } from './Fields/Controls';
import { enabledField } from './Fields/ComponentFields';
import type TransformProps from '../Renderer/Properties/TransformProps';
import { ComponentType } from '../Renderer/Types'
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
  const transform = sceneNode.sceneObject.components[ComponentType.Transform] as TransformProps | undefined;
  const preview = useTransformPreview()?.enabled;
  const title = sceneNode.parent?.active === false ? 'Inactive because a parent is disabled' : undefined;

  return (
    <div className={`${styles.nodeHeader} ${className ?? ''}`}>
      {transform && (preview ? (
        <div className={styles.nodeEnabled} title={title}>
          <input type="checkbox" aria-label="Enabled" checked={!!preview.values[0]} disabled={preview.readOnly}
            onChange={e => preview.edit(0, Number(e.target.checked))} />
          <TransformKeyButton controls={preview} />
        </div>
      ) : (
        <CheckboxField node={sceneNode} owner={transform} spec={enabledField} className={styles.nodeEnabled}
          ariaLabel="Enabled" title={title} />
      ))}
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
