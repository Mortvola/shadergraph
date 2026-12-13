import React from 'react';
import { Dropdown } from 'react-bootstrap';
import type SceneNode from '../Scene/Types/SceneNode';
import { type ComponentType } from '../Renderer/Types';

type PropsType = {
  sceneNode: SceneNode,
  componentType: ComponentType,
  propertyPath?: string,
}

const OverrideApplyButton: React.FC<PropsType> = ({
  sceneNode,
  componentType,
  propertyPath,
}) => {
  const targets = () => {
    const targets = sceneNode.scene.getApplyTargets(sceneNode, componentType, propertyPath)

    return targets.map((target) => (
      <Dropdown.Item key={target.label} onClick={target.action}>
        {target.label}
      </Dropdown.Item>
    ))
  }

  return (
    <Dropdown>
      <Dropdown.Toggle>
        Apply
      </Dropdown.Toggle>

      <Dropdown.Menu>
        { targets() }
      </Dropdown.Menu>
    </Dropdown>
  )
}

export default OverrideApplyButton;
