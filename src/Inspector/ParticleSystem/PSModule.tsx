import { observer } from 'mobx-react-lite';
import React from 'react';
import Checkbox from '../../ShaderEditor/Controls/Checkbox';
import styles from './PSModule.module.scss';
import componentStyles from '../Component.module.scss';
import type PSModuleData from '../../Renderer/Properties/PSModule';
import Property from '../Property';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  module: PSModuleData,
  title: string,
  propertyPath: string,
  children?: React.ReactNode,
  sceneNode: SceneNode,
}

const PSModule: React.FC<PropsType> = observer(({
  module,
  title,
  propertyPath,
  children,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;

  const [open, setOpen] = React.useState<boolean>(false);

  const handleOpenClick = () => {
    setOpen((prev) => !prev)
  }

  const handleEnableChange = (value: boolean) => {
    module.enabled.set(value, isOverride)
  }

  return (
    <div className={styles.layout}>
      <div onClick={handleOpenClick}>
        <Checkbox
          label={
            <Property
              label={title}
              property={module.enabled}
              sceneNode={sceneNode}
              componentType={ComponentType.ParticleSystem}
              propertyPath={`${propertyPath}.enabled`}
            />
          }
          value={module.enabled.get()}
          onChange={handleEnableChange}
        />
      </div>
      {
        open
          ? (
            <div className={componentStyles.properties}>
              {children}
            </div>
          )
          : null
      }
    </div>
  )
})

export default PSModule;
