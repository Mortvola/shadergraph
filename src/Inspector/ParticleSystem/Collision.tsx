import React from 'react';
import NumberInput from '../NumberInput';
import type CollisionData from '../../Renderer/ParticleSystem/Collision';
import Property from '../Property';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  value: CollisionData
  sceneNode: SceneNode,
}

const Collision: React.FC<PropsType> = ({
  value,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;

  const handleBounceChange = (bounce: number) => {
    value.bounce.set(bounce, isOverride)
  }

  const handleDampenChange = (dampen: number) => {
    value.dampen.set(dampen, isOverride)
  }

  return (
    <>
      <Property
        label="Bounce"
        property={value.bounce}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="collision.bounce"
      >
        <NumberInput value={value.bounce.get()} onChange={handleBounceChange} />
      </Property>
      <Property
        label="Dampen"
        property={value.dampen}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="collision.dampen"
      >
        <NumberInput value={value.dampen.get()} onChange={handleDampenChange} />
      </Property>
    </>
  )
}

export default Collision;
