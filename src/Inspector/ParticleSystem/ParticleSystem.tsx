import React from 'react';
import { CheckboxField, EnumField, NumberField } from '../Fields/Controls';
import { particleFields as fields, particleModules as modules } from '../Fields/ParticleFields';
import styles from './ParticleSystem.module.scss';
import componentStyles from '../Component.module.scss'
import { observer } from 'mobx-react-lite';
import { ScalarField } from './PSValueInput';
import PSColorInput from './PSColorInput';
import PSModule from './PSModule';
import PSRenderer from './PSRenderer';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import Property from '../Property';
import PSValue3DInput from './PSValue3DInput';
import PSEmissions from './PSEmissions';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  particleSystemProps: ParticleSystemProps,
  sceneNode: SceneNode,
}

const ParticleSystem: React.FC<PropsType> = observer(({
  particleSystemProps,
  sceneNode,
}) => {
  const target = { node: sceneNode, owner: particleSystemProps };
  const row = { ...target, className: styles.field };

  return (
    <div className={styles.particle}>
      <div className={componentStyles.properties}>
        <NumberField {...row} spec={fields.duration} />
        <NumberField {...row} spec={fields.startDelay} />
        <CheckboxField {...row} spec={fields.loop} labelFirst />
        <NumberField {...row} spec={fields.maxPoints} />
        <ScalarField {...target} spec={fields.lifetime} />
        <ScalarField {...target} spec={fields.startSpeed} />
        <Property
          label="Start Size"
          property={particleSystemProps.startSize}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startSize"
        >
          <PSValue3DInput value={particleSystemProps.startSize} historyPath={['startSize']} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Rotation"
          property={particleSystemProps.startRotation}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startRotation"
        >
          <PSValue3DInput value={particleSystemProps.startRotation}
            historyPath={['startRotation']}
            sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Color"
          property={particleSystemProps.startColor}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startColor"
        >
          <PSColorInput value={particleSystemProps.startColor} historyPath={['startColor']} sceneNode={sceneNode} />
        </Property>
        <EnumField {...row} spec={fields.space} />
        <ScalarField {...target} spec={fields.gravityModifier} />
      </div>
      <PSModule {...target} spec={modules.emissions}>
        <NumberField {...row} spec={fields.rate} />
        <PSEmissions emissions={particleSystemProps.emissions} sceneNode={sceneNode} />
      </PSModule>
      <PSModule {...target} spec={modules.shape}>
        <EnumField {...row} spec={fields.shape} />
        <NumberField {...row} spec={fields.coneAngle} />
        <NumberField {...row} spec={fields.coneRadius} />
        <NumberField {...row} spec={fields.sphereRadius} />
        <NumberField {...row} spec={fields.hemisphereRadius} />
      </PSModule>
      <PSModule {...target} spec={modules.lifetimeSize}>
        <Property
          label="Size"
          property={particleSystemProps.lifetimeSize.size}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeSize.size"
        >
          <PSValue3DInput value={particleSystemProps.lifetimeSize.size}
            historyPath={['lifetimeSize', 'size']}
            sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule {...target} spec={modules.lifetimeRotation}>
        <Property
          label="Angular Velocity"
          property={particleSystemProps.lifetimeRotation.angularVelocity}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeRotation.angularVelocity"
        >
          <PSValue3DInput value={particleSystemProps.lifetimeRotation.angularVelocity}
            historyPath={['lifetimeRotation', 'angularVelocity']}
            sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule {...target} spec={modules.lifetimeColor}>
        <Property
          label="Color"
          property={particleSystemProps.lifetimeColor.color}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeColor.color"
        >
          <PSColorInput value={particleSystemProps.lifetimeColor.color}
            historyPath={['lifetimeColor', 'color']}
            sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule {...target} spec={modules.lifetimeVelocity}>
        <ScalarField {...target} spec={fields.speedModifier} />
      </PSModule>
      <PSModule {...target} spec={modules.collision}>
        <NumberField {...row} spec={fields.bounce} />
        <NumberField {...row} spec={fields.dampen} />
      </PSModule>
      <PSModule {...target} spec={modules.renderer}>
        <PSRenderer value={particleSystemProps.renderer} sceneNode={sceneNode} />
      </PSModule>
    </div>
  )
})

export default ParticleSystem;
